import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbCardInvoice,
  DbCreditCard,
  DbRecurringRule,
  DbTransaction,
  adicionarMeses,
  calcularPeriodoFatura,
  getDatasFatura,
  montarDataDiaNoMes,
} from '@/lib/monex-helpers'

let syncEmAndamento: Promise<number> | null = null

/**
 * Mantém a janela deslizante de 24 meses à frente (mês atual + 23 meses futuros)
 * para TODAS as recorrências contínuas ativas (`is_active = true`, `total_occurrences IS NULL`,
 * `end_date IS NULL`) — tanto de conta bancária quanto assinaturas no cartão de crédito.
 *
 * Assim, toda vez que vira o mês no calendário, o sistema projeta automaticamente
 * mais 1 mês à frente até o usuário cancelar ("Este e os próximos").
 */
export async function sincronizarRecorrenciasContinuas(userId: string): Promise<number> {
  if (!supabase || typeof window === 'undefined') return 0

  const agora = new Date()
  const anoAtual = agora.getFullYear()
  const mesAtual = agora.getMonth() + 1 // 1..12
  const cacheKey = `monex_rolling24_${userId}_${anoAtual}-${String(mesAtual).padStart(2, '0')}`

  try {
    if (window.sessionStorage.getItem(cacheKey) === 'done') {
      return 0
    }
  } catch {
    // sessionStorage pode estar indisponível em contextos restritos
  }

  if (syncEmAndamento) return syncEmAndamento

  syncEmAndamento = (async () => {
    try {
      const { data: rulesData, error: errRules } = await supabase!
        .from('recurring_rules')
        .select('*')
        .eq('is_active', true)
        .is('total_occurrences', null)
        .is('end_date', null)

      if (errRules || !rulesData || rulesData.length === 0) {
        try {
          window.sessionStorage.setItem(cacheKey, 'done')
        } catch {}
        return 0
      }

      const rules = rulesData as DbRecurringRule[]
      const ruleIds = rules.map((r) => r.id)

      const [resTxs, resCards, resInvoices] = await Promise.all([
        fetchAllTransactions(supabase!, {
          inFilter: { column: 'recurring_rule_id', values: ruleIds },
          orderBy: [{ column: 'date', ascending: false }],
        }),
        supabase!.from('credit_cards').select('*').eq('is_archived', false),
        supabase!.from('card_invoices').select('*'),
      ])

      if (resTxs.error) return 0

      const allRuleTxs = (resTxs.data as DbTransaction[]) ?? []
      const cards = (resCards.data as DbCreditCard[]) ?? []
      const invoices = (resInvoices.data as DbCardInvoice[]) ?? []

      const cardMap: Record<string, DbCreditCard> = {}
      cards.forEach((c) => {
        cardMap[c.id] = c
      })

      const invoiceMap: Record<string, DbCardInvoice> = {}
      invoices.forEach((inv) => {
        invoiceMap[inv.id] = inv
      })

      // Horizonte alvo: 24 meses contando o mês atual (mês atual + 23 meses à frente)
      const alvo = adicionarMeses(anoAtual, mesAtual, 23)
      const alvoNum = alvo.year * 12 + alvo.month

      let totalCriados = 0

      for (const rule of rules) {
        const txsDaRegra = allRuleTxs.filter((tx) => tx.recurring_rule_id === rule.id)
        const primaria = txsDaRegra.find((tx) => tx.kind !== 'reembolso_terceiro')
        if (!primaria) continue

        const temReembolso = txsDaRegra.some((tx) => tx.kind === 'reembolso_terceiro')
        const ehCartao = primaria.payment_method === 'credito' && Boolean(primaria.card_id)
        const card = ehCartao && primaria.card_id ? cardMap[primaria.card_id] : null
        if (ehCartao && !card) continue // Cartão foi arquivado/removido

        // Descobre o último mês (year, month) já gerado para esta recorrência
        let ultimoAno = anoAtual
        let ultimoMes = mesAtual
        if (ehCartao && card) {
          if (primaria.invoice_id && invoiceMap[primaria.invoice_id]) {
            ultimoAno = invoiceMap[primaria.invoice_id].reference_year
            ultimoMes = invoiceMap[primaria.invoice_id].reference_month
          } else {
            const p = calcularPeriodoFatura(primaria.date, card.closing_day)
            ultimoAno = p.year
            ultimoMes = p.month
          }
        } else {
          const [y, m] = primaria.date.split('-').map(Number)
          ultimoAno = y
          ultimoMes = m
        }

        let cursor = { year: ultimoAno, month: ultimoMes }
        if (cursor.year * 12 + cursor.month >= alvoNum) continue

        // Gera apenas os meses faltantes até completar a janela de 24 meses
        const novosEmConta: Record<string, unknown>[] = []

        while (cursor.year * 12 + cursor.month < alvoNum) {
          cursor = adicionarMeses(cursor.year, cursor.month, 1)
          const dataOcorrencia = montarDataDiaNoMes(
            cursor.year,
            cursor.month,
            rule.day_of_month || 1
          )

          if (ehCartao && card) {
            const datasFat = getDatasFatura(
              cursor.year,
              cursor.month,
              card.closing_day,
              card.due_day
            )
            const { data: invData } = await supabase!
              .from('card_invoices')
              .upsert(
                {
                  user_id: userId,
                  card_id: card.id,
                  reference_year: cursor.year,
                  reference_month: cursor.month,
                  closing_date: datasFat.fechamentoIso,
                  due_date: datasFat.vencimentoIso,
                  status: 'aberta',
                },
                { onConflict: 'card_id,reference_year,reference_month' }
              )
              .select('id')
              .single()

            const invoiceId = invData?.id ?? null

            const { data: txCriada } = await supabase!
              .from('transactions')
              .insert({
                user_id: userId,
                kind: 'despesa',
                description: primaria.description,
                amount: Number(primaria.amount),
                date: dataOcorrencia,
                paid_date: null,
                status: 'a_vencer',
                payment_method: 'credito',
                card_id: card.id,
                invoice_id: invoiceId,
                category_id: null,
                recurring_rule_id: rule.id,
                third_party_amount: Number(primaria.third_party_amount || 0),
                third_party_name: primaria.third_party_name,
                provision_amount: Number(primaria.provision_amount || 0),
                provision_source_type: primaria.provision_source_type ?? null,
                provision_source_name: primaria.provision_source_name ?? null,
                show_in_planning: false,
                notes: primaria.notes,
              })
              .select('id')
              .single()

            totalCriados += 1

            if (temReembolso && Number(primaria.third_party_amount || 0) > 0) {
              await supabase!.from('transactions').insert({
                user_id: userId,
                kind: 'reembolso_terceiro',
                description: `Reembolso ${primaria.third_party_name || 'terceiro'} • ${primaria.description}`,
                amount: Number(primaria.third_party_amount),
                date: datasFat.vencimentoIso,
                paid_date: null,
                status: 'a_receber',
                payment_method: 'pix',
                account_id: card.linked_account_id,
                card_id: card.id,
                invoice_id: invoiceId,
                recurring_rule_id: rule.id,
                third_party_name: primaria.third_party_name,
                related_transaction_id: txCriada?.id || null,
                show_in_planning: true,
                notes: 'Reembolso de assinatura compartilhada no cartão',
              })
            }
          } else {
            const ehEntrada =
              primaria.kind === 'receita' || primaria.kind === 'resgate_reserva'
            novosEmConta.push({
              user_id: userId,
              kind: primaria.kind,
              description: primaria.description,
              amount: Number(primaria.amount),
              date: dataOcorrencia,
              paid_date: null,
              status: ehEntrada ? 'a_receber' : 'a_vencer',
              payment_method: primaria.payment_method,
              account_id: primaria.account_id,
              category_id: primaria.category_id,
              reserve_id: primaria.reserve_id,
              recurring_rule_id: rule.id,
              show_in_planning: true,
              notes: primaria.notes,
            })
          }
        }

        if (novosEmConta.length > 0) {
          const { error: errBatch } = await supabase!.from('transactions').insert(novosEmConta)
          if (!errBatch) {
            totalCriados += novosEmConta.length
          }
        }
      }

      try {
        window.sessionStorage.setItem(cacheKey, 'done')
      } catch {}

      return totalCriados
    } finally {
      syncEmAndamento = null
    }
  })()

  return syncEmAndamento
}
