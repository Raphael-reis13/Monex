import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbBudgetCategory,
  DbCreditCard,
  DbTransaction,
  adicionarMeses,
  calcularLimiteDisponivelCartao,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  montarDataDiaNoMes,
  normalizarMoeda,
} from '@/lib/monex-helpers'
import {
  baixarAudioTelegramBase64,
  encontrarPorNomeAproximado,
  enviarMensagemTelegram,
  escaparHtmlTelegram,
  extrairCodigoVinculo,
  interpretarMensagemComGemini,
  normalizarTextoBusca,
  obterDataHojeBRT,
  verificarSecretTelegram,
} from '@/lib/telegram-bot'
import type { SupabaseClient } from '@supabase/supabase-js'

const MENSAGEM_AJUDA = `👋 <b>Monex no Telegram</b>

Mande gastos, receitas ou transferências em <b>texto ou áudio</b>:
• <i>"Gastei 35,90 no Uber no crédito C6"</i>
• <i>"Comprei fone de 300 em 3x no C6"</i>
• <i>"Paguei 120 de supermercado no Pix Nubank"</i>
• <i>"Recebi 500 de freela no C6"</i>
• <i>"Transferi 200 do Nubank para o C6"</i>

<b>Comandos rápidos:</b>
• /saldo — mostra o saldo real das suas contas
• /desfazer — apaga o último lançamento feito por aqui
• /ajuda — exibe este guia novamente`

interface TelegramUpdate {
  update_id?: number
  message?: {
    message_id?: number
    text?: string
    voice?: {
      file_id: string
      duration?: number
      mime_type?: string
    }
    audio?: {
      file_id: string
      duration?: number
      mime_type?: string
    }
    chat?: {
      id: number
      type?: string
      username?: string
      first_name?: string
    }
    from?: {
      id: number
      username?: string
      first_name?: string
    }
  }
}

async function garantirFaturaIdAdmin(
  admin: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  year: number,
  month1To12: number
): Promise<string> {
  const datas = getDatasFatura(year, month1To12, card.closing_day, card.due_day)
  const { data: inv, error } = await admin
    .from('card_invoices')
    .upsert(
      {
        user_id: userId,
        card_id: card.id,
        reference_year: year,
        reference_month: month1To12,
        closing_date: datas.fechamentoIso,
        due_date: datas.vencimentoIso,
        status: 'aberta',
      },
      { onConflict: 'card_id,reference_year,reference_month' }
    )
    .select('id')
    .single()

  if (error || !inv) {
    throw new Error('Não foi possível localizar/criar a fatura: ' + (error?.message || ''))
  }
  return inv.id as string
}

async function montarResumoSaldos(admin: SupabaseClient, userId: string): Promise<string> {
  const [resContas, resTx] = await Promise.all([
    admin
      .from('accounts')
      .select('*')
      .eq('user_id', userId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true }),
    fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    }),
  ])

  const contas = (resContas.data as DbAccount[]) ?? []
  const txs = (resTx.data as DbTransaction[]) ?? []

  if (contas.length === 0) {
    return 'Você ainda não tem contas bancárias cadastradas no Monex.'
  }

  let total = 0
  const linhas = contas.map((c) => {
    const saldo = calcularSaldoRealConta(c, txs)
    if (c.include_in_total) total += saldo
    return `• <b>${escaparHtmlTelegram(c.name)}</b>: ${formatarMoedaBR(saldo)}`
  })

  return `💰 <b>Saldo real atual</b>\n\n${linhas.join('\n')}\n\n<b>Total geral:</b> ${formatarMoedaBR(
    normalizarMoeda(total)
  )}`
}

async function desfazerUltimoLancamentoTelegram(
  admin: SupabaseClient,
  userId: string
): Promise<string> {
  const { data: ultimas, error } = await admin
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .eq('notes', 'via_telegram')
    .order('created_at', { ascending: false })
    .limit(1)

  if (error || !ultimas || ultimas.length === 0) {
    return 'Não encontrei nenhum lançamento recente feito pelo Telegram para desfazer.'
  }

  const alvo = ultimas[0] as DbTransaction

  if (alvo.installment_group_id) {
    await admin
      .from('transactions')
      .delete()
      .eq('user_id', userId)
      .eq('installment_group_id', alvo.installment_group_id)

    return `↩️ Compra parcelada removida: <b>${escaparHtmlTelegram(alvo.description)}</b> (${alvo.installment_total}x).`
  }

  await admin.from('transactions').delete().eq('user_id', userId).eq('id', alvo.id)
  return `↩️ Lançamento removido: <b>${escaparHtmlTelegram(alvo.description)}</b> (${formatarMoedaBR(
    Number(alvo.amount)
  )}).`
}

/**
 * GET /api/webhooks/telegram
 * Endpoint de verificação rápida de saúde (healthcheck) do webhook.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'monex-telegram-webhook',
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.GEMINI_API_KEY),
  })
}

/**
 * POST /api/webhooks/telegram
 * Recebe updates oficiais da Telegram Bot API, valida o header secreto
 * `X-Telegram-Bot-Api-Secret-Token`, identifica o usuário vinculado, interpreta com Gemini
 * e registra no Supabase.
 */
export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (expectedSecret) {
    const headerSecret = request.headers.get('x-telegram-bot-api-secret-token')
    if (!verificarSecretTelegram(headerSecret, expectedSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  let update: TelegramUpdate
  try {
    update = (await request.json()) as TelegramUpdate
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const msg = update.message
  if (!msg || !msg.chat?.id) {
    return NextResponse.json({ ok: true, ignored: true })
  }

  const chatId = String(msg.chat.id)
  const username = msg.from?.username || msg.chat.username || null
  const admin = getSupabaseAdmin()

  if (!admin) {
    console.error('[Monex Telegram] SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.')
    return NextResponse.json({ ok: true, status: 'server_misconfigured' })
  }

  const textoBruto = msg.text?.trim() || ''
  const audioFileId = msg.voice?.file_id || msg.audio?.file_id || null

  if (!textoBruto && !audioFileId) {
    await enviarMensagemTelegram({
      chatId,
      text: 'Envie uma mensagem de <b>texto</b> ou <b>áudio</b>! Exemplo: <i>"Gastei 35,90 no Uber no crédito C6"</i>.',
    })
    return NextResponse.json({ ok: true })
  }

  const texto = textoBruto

  try {
    // 1. Fluxo de vínculo seguro: usuário enviou MONEX-XXXXXX (ou /start MONEX-XXXXXX)
    const codigoVinculo = texto ? extrairCodigoVinculo(texto) : null
    if (codigoVinculo) {
      const { data: perfilCodigo } = await admin
        .from('profiles')
        .select('id, full_name, telegram_link_expires_at')
        .eq('telegram_link_code', codigoVinculo)
        .maybeSingle()

      if (!perfilCodigo) {
        await enviarMensagemTelegram({
          chatId,
          text: '❌ Código não encontrado. Abra o Monex → <b>Perfil</b> → <b>Automação Telegram</b> e gere um novo código.',
        })
        return NextResponse.json({ ok: true })
      }

      if (
        perfilCodigo.telegram_link_expires_at &&
        new Date(perfilCodigo.telegram_link_expires_at).getTime() < Date.now()
      ) {
        await enviarMensagemTelegram({
          chatId,
          text: '⏰ Esse código expirou. Gere um novo código no Monex em <b>Perfil → Automação Telegram</b>.',
        })
        return NextResponse.json({ ok: true })
      }

      const { error: errLink } = await admin
        .from('profiles')
        .update({
          telegram_chat_id: chatId,
          telegram_username: username ? `@${username}` : null,
          telegram_verified_at: new Date().toISOString(),
          telegram_link_code: null,
          telegram_link_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', perfilCodigo.id)

      if (errLink) {
        await enviarMensagemTelegram({
          chatId,
          text: '⚠️ Este Telegram já está vinculado a outra conta Monex. Desvincule lá primeiro.',
        })
        return NextResponse.json({ ok: true })
      }

      const primeiroNome = perfilCodigo.full_name
        ? `, ${escaparHtmlTelegram(perfilCodigo.full_name.split(' ')[0])}`
        : ''
      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Telegram vinculado com sucesso${primeiroNome}!</b>\n\nAgora é só mandar seus gastos aqui em texto livre. Exemplo:\n• <i>"Gastei 35,90 no Uber no crédito C6"</i>\n• <i>"Paguei 80 de mercado no Pix Nubank"</i>\n\nDigite /ajuda a qualquer momento para ver os comandos.`,
      })
      return NextResponse.json({ ok: true })
    }

    // 2. Identifica usuário verificado pelo chat_id
    const { data: perfil } = await admin
      .from('profiles')
      .select('id, full_name')
      .eq('telegram_chat_id', chatId)
      .not('telegram_verified_at', 'is', null)
      .maybeSingle()

    if (!perfil) {
      await enviarMensagemTelegram({
        chatId,
        text: '🔒 Seu Telegram ainda não está vinculado ao Monex.\n\n<b>Como ativar em 10 segundos:</b>\n1. Abra o Monex e clique no seu <b>Perfil</b>.\n2. Em <b>Automação Telegram</b>, clique em <b>Gerar código de vínculo</b>.\n3. Envie o código <code>MONEX-XXXXXX</code> aqui nesta conversa.',
      })
      return NextResponse.json({ ok: true })
    }

    const userId = perfil.id as string
    const textoNorm = normalizarTextoBusca(texto.replace(/^\//, ''))

    // 3. Comandos rápidos em texto (instantâneos e sem gastar cota de IA)
    if (texto) {
      if (['start', 'ajuda', 'help', 'menu', 'oi', 'ola', 'comandos'].includes(textoNorm)) {
        await enviarMensagemTelegram({ chatId, text: MENSAGEM_AJUDA })
        return NextResponse.json({ ok: true })
      }

      if (['saldo', 'saldos', 'meu saldo', 'quanto tenho'].includes(textoNorm)) {
        const resumo = await montarResumoSaldos(admin, userId)
        await enviarMensagemTelegram({ chatId, text: resumo })
        return NextResponse.json({ ok: true })
      }

      if (['desfazer', 'cancelar ultimo', 'apagar ultimo'].includes(textoNorm)) {
        const msgDesf = await desfazerUltimoLancamentoTelegram(admin, userId)
        await enviarMensagemTelegram({ chatId, text: msgDesf })
        return NextResponse.json({ ok: true })
      }
    }

    // Se veio áudio/voz, baixa do Telegram em base64 para enviar direto ao Gemini multimodal
    let audioPayload: { base64: string; mimeType: string } | null = null
    if (!texto && audioFileId) {
      audioPayload = await baixarAudioTelegramBase64({ fileId: audioFileId })
      if (!audioPayload) {
        await enviarMensagemTelegram({
          chatId,
          text: '⚠️ Não consegui baixar o seu áudio do Telegram. Tente gravar novamente ou enviar em texto.',
        })
        return NextResponse.json({ ok: true })
      }
    }

    // 4. Carrega contexto real do usuário (contas, cartões, categorias) para o Gemini
    const [resContas, resCartoes, resCats] = await Promise.all([
      admin
        .from('accounts')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      admin
        .from('credit_cards')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      admin
        .from('budget_categories')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false),
    ])

    const contas = (resContas.data as DbAccount[]) ?? []
    const cartoes = (resCartoes.data as DbCreditCard[]) ?? []
    const categorias = (resCats.data as DbBudgetCategory[]) ?? []
    const mapaCatsPorId: Record<string, string> = {}
    categorias.forEach((c) => {
      mapaCatsPorId[c.id] = c.name
    })

    const hojeIso = obterDataHojeBRT()

    const intent = await interpretarMensagemComGemini(
      texto,
      {
        hojeIso,
        contas: contas.map((c) => ({ id: c.id, name: c.name, account_type: c.account_type })),
        cartoes: cartoes.map((c) => ({ id: c.id, name: c.name })),
        categorias: categorias
          .filter((c) => c.system_key !== 'cards_total')
          .map((c) => ({
            id: c.id,
            name: c.name,
            section: c.section,
            parent_name: c.parent_id ? mapaCatsPorId[c.parent_id] ?? null : null,
          })),
      },
      audioPayload
    )

    if (intent.action === 'help') {
      await enviarMensagemTelegram({ chatId, text: MENSAGEM_AJUDA })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'balance_summary') {
      const resumo = await montarResumoSaldos(admin, userId)
      await enviarMensagemTelegram({ chatId, text: resumo })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'undo_last') {
      const msgDesf = await desfazerUltimoLancamentoTelegram(admin, userId)
      await enviarMensagemTelegram({ chatId, text: msgDesf })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'clarify' || !intent.amount || intent.amount <= 0) {
      await enviarMensagemTelegram({
        chatId,
        text: escaparHtmlTelegram(
          intent.reply_message ||
            'Não consegui identificar o valor ou os detalhes. Tente: "Gastei 40 no mercado no Pix C6".'
        ),
      })
      return NextResponse.json({ ok: true })
    }

    // 5. Executa a gravação no Supabase usando exatamente as regras do Monex
    const valorTotal = normalizarMoeda(Number(intent.amount))
    const descricao = (intent.description || 'Lançamento via Telegram').trim()
    const dataIso =
      intent.date && /^\d{4}-\d{2}-\d{2}$/.test(intent.date) ? intent.date : hojeIso
    const kind = intent.kind || 'despesa'
    const paymentMethod = intent.payment_method || (intent.card_name ? 'credito' : 'pix')
    const alreadyPaid = intent.already_paid ?? dataIso <= hojeIso

    // 5A. Compra no Cartão de Crédito (à vista ou parcelada)
    if (kind === 'despesa' && paymentMethod === 'credito') {
      const cartao =
        encontrarPorNomeAproximado(cartoes, intent.card_name) ||
        (cartoes.length === 1 ? cartoes[0] : null)

      if (!cartao) {
        const opcoes = cartoes.map((c) => escaparHtmlTelegram(c.name)).join(', ') || 'nenhum cadastrado'
        await enviarMensagemTelegram({
          chatId,
          text: `💳 Qual cartão você usou? Seus cartões ativos: <b>${opcoes}</b>.\nEx.: <i>"Gastei ${valorTotal
            .toFixed(2)
            .replace('.', ',')} em ${escaparHtmlTelegram(descricao)} no crédito ${escaparHtmlTelegram(
            cartoes[0]?.name || 'C6'
          )}"</i>.`,
        })
        return NextResponse.json({ ok: true })
      }

      const numParcelas = Math.min(48, Math.max(1, Math.round(Number(intent.installments) || 1)))
      const periodoBase = calcularPeriodoFatura(dataIso, cartao.closing_day)
      const groupId = numParcelas > 1 ? crypto.randomUUID() : null
      const valorParcelaBase = normalizarMoeda(valorTotal / numParcelas)
      const diaCompra = Number(dataIso.split('-')[2]) || 1

      for (let i = 0; i < numParcelas; i++) {
        const periodo = adicionarMeses(periodoBase.year, periodoBase.month, i)
        const invoiceId = await garantirFaturaIdAdmin(
          admin,
          userId,
          cartao,
          periodo.year,
          periodo.month
        )
        const valorParcela =
          i === numParcelas - 1
            ? normalizarMoeda(valorTotal - valorParcelaBase * (numParcelas - 1))
            : valorParcelaBase
        const dataParcela =
          i === 0 ? dataIso : montarDataDiaNoMes(periodo.year, periodo.month, diaCompra)

        const { error: errIns } = await admin.from('transactions').insert({
          user_id: userId,
          kind: 'despesa',
          description: descricao,
          amount: valorParcela,
          date: dataParcela,
          paid_date: null,
          status: 'a_vencer',
          payment_method: 'credito',
          card_id: cartao.id,
          invoice_id: invoiceId,
          category_id: null,
          installment_group_id: groupId,
          installment_number: numParcelas > 1 ? i + 1 : null,
          installment_total: numParcelas > 1 ? numParcelas : null,
          third_party_amount: 0,
          third_party_name: null,
          show_in_planning: false,
          notes: 'via_telegram',
        })
        if (errIns) throw errIns
      }

      const resTxs = await fetchAllTransactions(admin, {
        inFilter: { column: 'user_id', values: [userId] },
      })
      const limiteDisponivel = calcularLimiteDisponivelCartao(
        cartao,
        (resTxs.data as DbTransaction[]) ?? [],
        hojeIso
      )

      const parcLabel =
        numParcelas > 1
          ? ` (${numParcelas}x de ${formatarMoedaBR(valorParcelaBase)})`
          : ' (à vista)'

      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Compra no crédito lançada!</b>\n\n• <b>${escaparHtmlTelegram(
          descricao
        )}</b>: ${formatarMoedaBR(valorTotal)}${parcLabel}\n• Cartão: <b>${escaparHtmlTelegram(
          cartao.name
        )}</b> (Fatura ${String(periodoBase.month).padStart(2, '0')}/${
          periodoBase.year
        })\n• Data: ${formatarDataCurtaBR(
          dataIso
        )}\n• Limite disponível: <b>${formatarMoedaBR(
          limiteDisponivel
        )}</b>\n\n<i>Errou algo? Envie /desfazer.</i>`,
      })
      return NextResponse.json({ ok: true })
    }

    // 5B. Transferência entre contas
    if (kind === 'transferencia') {
      const origem = encontrarPorNomeAproximado(contas, intent.account_name)
      const destino = encontrarPorNomeAproximado(contas, intent.destination_account_name)

      if (!origem || !destino || origem.id === destino.id) {
        const opcoes = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ')
        await enviarMensagemTelegram({
          chatId,
          text: `🔄 Preciso saber a conta de origem e a de destino.\nSuas contas: <b>${opcoes}</b>.\nEx.: <i>"Transferi 200 do Nubank para o C6"</i>.`,
        })
        return NextResponse.json({ ok: true })
      }

      const { error: errTr } = await admin.from('transactions').insert({
        user_id: userId,
        kind: 'transferencia',
        description: descricao,
        amount: valorTotal,
        date: dataIso,
        paid_date: alreadyPaid ? dataIso : null,
        status: alreadyPaid ? 'concluida' : 'pendente',
        payment_method: 'transferencia',
        account_id: origem.id,
        destination_account_id: destino.id,
        show_in_planning: !alreadyPaid,
        notes: 'via_telegram',
      })
      if (errTr) throw errTr

      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Transferência registrada!</b>\n\n• <b>${formatarMoedaBR(
          valorTotal
        )}</b> de <b>${escaparHtmlTelegram(origem.name)}</b> → <b>${escaparHtmlTelegram(
          destino.name
        )}</b>\n• Status: ${alreadyPaid ? 'Concluída' : 'Pendente'} (${formatarDataCurtaBR(
          dataIso
        )})\n\n<i>Envie /desfazer se precisar remover.</i>`,
      })
      return NextResponse.json({ ok: true })
    }

    // 5C. Despesa em conta (Pix/Débito/Boleto/Dinheiro) ou Receita
    const conta =
      encontrarPorNomeAproximado(contas, intent.account_name) ||
      (paymentMethod === 'dinheiro'
        ? contas.find((c) => c.account_type === 'especie') ?? null
        : null) ||
      (contas.length === 1 ? contas[0] : null)

    if (!conta) {
      const opcoes = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ') || 'nenhuma cadastrada'
      await enviarMensagemTelegram({
        chatId,
        text: `🏦 Em qual conta foi essa movimentação?\nSuas contas: <b>${opcoes}</b>.\nEx.: <i>"Paguei ${valorTotal
          .toFixed(2)
          .replace('.', ',')} de ${escaparHtmlTelegram(descricao)} no Pix ${escaparHtmlTelegram(
          contas[0]?.name || 'C6'
        )}"</i>.`,
      })
      return NextResponse.json({ ok: true })
    }

    const secaoCat = kind === 'receita' ? 'receita' : 'despesa'
    const catsDaSecao = categorias.filter(
      (c) => c.section === secaoCat && c.system_key !== 'cards_total'
    )
    const categoriaEncontrada =
      encontrarPorNomeAproximado(catsDaSecao, intent.category_name) ||
      catsDaSecao.find(
        (c) => c.system_key === (kind === 'receita' ? 'misc_income' : 'misc_expense')
      ) ||
      null

    const statusTx =
      kind === 'receita'
        ? alreadyPaid
          ? 'recebido'
          : 'a_receber'
        : alreadyPaid
          ? 'pago'
          : 'a_vencer'

    const { error: errTx } = await admin.from('transactions').insert({
      user_id: userId,
      kind,
      description: descricao,
      amount: valorTotal,
      date: dataIso,
      paid_date: alreadyPaid ? dataIso : null,
      status: statusTx,
      payment_method: paymentMethod,
      account_id: conta.id,
      category_id: categoriaEncontrada?.id ?? null,
      show_in_planning: !alreadyPaid,
      notes: 'via_telegram',
    })
    if (errTx) throw errTx

    const resTxPos = await fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    })
    const novoSaldo = calcularSaldoRealConta(conta, (resTxPos.data as DbTransaction[]) ?? [])

    const icone = kind === 'receita' ? '📈' : '💸'
    const titulo = kind === 'receita' ? 'Receita registrada!' : 'Despesa registrada!'
    const catTexto = categoriaEncontrada
      ? `\n• Categoria: <b>${escaparHtmlTelegram(categoriaEncontrada.name)}</b>`
      : ''

    await enviarMensagemTelegram({
      chatId,
      text: `✅ <b>${titulo}</b>\n\n${icone} <b>${escaparHtmlTelegram(
        descricao
      )}</b>: ${formatarMoedaBR(valorTotal)}\n• Conta: <b>${escaparHtmlTelegram(
        conta.name
      )}</b> (${paymentMethod.toUpperCase()})${catTexto}\n• Data: ${formatarDataCurtaBR(
        dataIso
      )} (${alreadyPaid ? (kind === 'receita' ? 'Recebido' : 'Pago') : 'Pendente'})\n• Saldo atual ${escaparHtmlTelegram(
        conta.name
      )}: <b>${formatarMoedaBR(novoSaldo)}</b>\n\n<i>Errou algo? Envie /desfazer.</i>`,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[Monex Telegram] Erro inesperado no processamento:', err)
    await enviarMensagemTelegram({
      chatId,
      text: '⚠️ Ocorreu um erro interno ao processar sua mensagem. Tente novamente em instantes.',
    })
    return NextResponse.json({ ok: true })
  }
}
