export type AccountType = 'corrente' | 'poupanca' | 'especie' | 'investimento' | 'outro'

export type PreferredCurrency = 'BRL' | 'USD' | 'EUR' | 'GBP'

export interface DbProfile {
  id: string
  full_name: string | null
  phone: string | null
  birth_date: string | null
  address: string | null
  city: string | null
  state: string | null
  preferred_currency: PreferredCurrency
  telegram_chat_id?: string | null
  telegram_username?: string | null
  telegram_verified_at?: string | null
  telegram_link_code?: string | null
  telegram_link_expires_at?: string | null
  updated_at: string
  created_at: string
}

export type TelegramLinkRole = 'admin' | 'member'

export interface DbTelegramLink {
  id: string
  user_id: string
  label: string
  role: TelegramLinkRole
  telegram_chat_id: string | null
  telegram_username: string | null
  verified_at: string | null
  link_code: string | null
  link_expires_at: string | null
  created_at: string
  updated_at: string
}

export interface DbAccount {
  id: string
  user_id: string
  name: string
  account_type: AccountType
  description: string | null
  initial_balance: number
  include_in_total: boolean
  is_archived: boolean
  created_at: string
}

export interface DbCreditCard {
  id: string
  user_id: string
  linked_account_id: string
  name: string
  credit_limit: number
  closing_day: number
  due_day: number
  is_archived: boolean
  created_at: string
}

export interface DbCardInvoice {
  id: string
  user_id: string
  card_id: string
  reference_year: number
  reference_month: number // 1..12
  closing_date: string
  due_date: string
  status: 'aberta' | 'fechada' | 'paga' | 'parcial'
  paid_amount: number
  paid_at: string | null
  paid_from_account_id: string | null
  created_at: string
}

export interface DbBudgetCategory {
  id: string
  user_id: string
  parent_id: string | null
  section: 'receita' | 'despesa'
  name: string
  system_key: string | null
  sort_order: number
  is_archived: boolean
  created_at: string
}

export interface DbReserve {
  id: string
  user_id: string
  name: string
  target_amount: number | null
  linked_account_id: string | null
  is_archived: boolean
  created_at: string
}

export interface DbRecurringRule {
  id: string
  user_id: string
  description: string
  direction: 'despesa' | 'receita'
  default_amount: number
  day_of_month: number
  category_id: string | null
  account_id: string | null
  is_fixed: boolean
  total_occurrences: number | null
  start_date: string
  end_date: string | null
  is_active: boolean
  created_at: string
}

export type TransactionKind =
  | 'despesa'
  | 'receita'
  | 'transferencia'
  | 'pagamento_fatura'
  | 'ajuste_saldo'
  | 'aporte_reserva'
  | 'resgate_reserva'
  | 'transferencia_reserva'
  | 'rendimento_reserva'
  | 'investimento'
  | 'reembolso_terceiro'
  | 'credito_fatura'

export type TransactionStatus =
  | 'pago'
  | 'recebido'
  | 'pendente'
  | 'a_vencer'
  | 'a_receber'
  | 'atrasado'
  | 'concluida'

export interface DbTransaction {
  id: string
  user_id: string
  kind: TransactionKind
  description: string
  amount: number
  date: string
  paid_date: string | null
  status: TransactionStatus
  payment_method: string | null
  account_id: string | null
  destination_account_id: string | null
  card_id: string | null
  invoice_id: string | null
  category_id: string | null
  reserve_id: string | null
  destination_reserve_id: string | null
  recurring_rule_id: string | null
  installment_group_id: string | null
  installment_number: number | null
  installment_total: number | null
  third_party_amount: number
  third_party_name: string | null
  provision_amount?: number
  provision_source_type?: 'reserva' | 'conta' | null
  provision_source_name?: string | null
  related_transaction_id: string | null
  show_in_planning: boolean
  notes: string | null
  created_at: string
}

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  corrente: 'Conta corrente',
  poupanca: 'Poupança',
  especie: 'Espécie',
  investimento: 'Investimentos',
  outro: 'Outro',
}

export function isStatusEfetivado(status: TransactionStatus): boolean {
  return status === 'pago' || status === 'recebido' || status === 'concluida'
}

/**
 * Calcula o impacto (+ ou -) de uma transação em uma conta específica.
 * Compras no crédito (payment_method === 'credito') não alteram saldo de conta bancária
 * diretamente — apenas o pagamento_fatura altera a conta bancária.
 */
export function getImpactoTransacaoNaConta(tx: DbTransaction, accountId: string): number {
  const valor = Number(tx.amount) || 0

  if (tx.payment_method === 'credito' && tx.kind === 'despesa') {
    return 0
  }

  switch (tx.kind) {
    case 'receita':
    case 'reembolso_terceiro':
    case 'resgate_reserva':
      return tx.account_id === accountId ? valor : 0

    case 'despesa':
    case 'pagamento_fatura':
    case 'aporte_reserva':
    case 'investimento':
      return tx.account_id === accountId ? -valor : 0

    case 'ajuste_saldo':
      if (tx.account_id !== accountId) return 0
      return tx.status === 'recebido' || tx.notes === 'credito' ? valor : -valor

    case 'transferencia': {
      let delta = 0
      if (tx.account_id === accountId) delta -= valor
      if (tx.destination_account_id === accountId) delta += valor
      return delta
    }

    case 'transferencia_reserva':
    case 'rendimento_reserva':
    case 'credito_fatura':
      return 0
  }
}

/**
 * Arredonda valores monetários para 2 casas decimais e elimina ruído de ponto
 * flutuante IEEE 754 (ex.: -0 ou -1.42e-14 que fariam exibir "-R$ 0,00" em vermelho).
 */
export function normalizarMoeda(valor: number): number {
  if (!Number.isFinite(valor)) return 0
  const arredondado = Number(valor.toFixed(2))
  return Object.is(arredondado, -0) || Math.abs(arredondado) < 0.005 ? 0 : arredondado
}

export function calcularSaldoRealConta(
  account: DbAccount,
  transactions: DbTransaction[]
): number {
  const base = Number(account.initial_balance) || 0
  const bruto = transactions.reduce((acc, tx) => {
    if (!isStatusEfetivado(tx.status)) return acc
    return acc + getImpactoTransacaoNaConta(tx, account.id)
  }, base)
  return normalizarMoeda(bruto)
}

export function calcularSaldoProjetadoConta(
  account: DbAccount,
  transactions: DbTransaction[]
): number {
  const base = Number(account.initial_balance) || 0
  const bruto = transactions.reduce((acc, tx) => {
    return acc + getImpactoTransacaoNaConta(tx, account.id)
  }, base)
  return normalizarMoeda(bruto)
}

/**
 * Calcula o impacto (+ ou -) de uma transação em uma Reserva específica.
 * Somente transações efetivadas (isStatusEfetivado) entram no saldo real da reserva.
 */
export function getImpactoTransacaoNaReserva(tx: DbTransaction, reserveId: string): number {
  const valor = Number(tx.amount) || 0
  switch (tx.kind) {
    case 'aporte_reserva':
    case 'rendimento_reserva':
      return tx.reserve_id === reserveId ? valor : 0
    case 'resgate_reserva':
      return tx.reserve_id === reserveId ? -valor : 0
    case 'transferencia_reserva': {
      let delta = 0
      if (tx.reserve_id === reserveId) delta -= valor
      if (tx.destination_reserve_id === reserveId) delta += valor
      return delta
    }
    default:
      return 0
  }
}

export function calcularSaldoReserva(
  reserveId: string,
  transactions: DbTransaction[]
): number {
  const bruto = transactions.reduce((acc, tx) => {
    if (!isStatusEfetivado(tx.status)) return acc
    return acc + getImpactoTransacaoNaReserva(tx, reserveId)
  }, 0)
  return normalizarMoeda(bruto)
}

export function formatarMoedaBR(valor: number): string {
  const limpo = normalizarMoeda(valor)
  return limpo.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

export function parseValorBR(texto: string): number {
  const limpo = texto
    .replace(/R\$/gi, '')
    .replace(/\s/g, '')
    .replace(/\./g, '')
    .replace(',', '.')
  const num = parseFloat(limpo)
  return isNaN(num) ? 0 : num
}

export function formatarDataCurtaBR(isoDate: string): string {
  if (!isoDate) return '—'
  const partes = isoDate.split('-')
  if (partes.length < 3) return isoDate
  return `${partes[2]}/${partes[1]}`
}

export function getHojeISO(): string {
  const d = new Date()
  const ano = d.getFullYear()
  const mes = String(d.getMonth() + 1).padStart(2, '0')
  const dia = String(d.getDate()).padStart(2, '0')
  return `${ano}-${mes}-${dia}`
}

/**
 * Regra de ciclo de fatura:
 * - A fatura do mês de referência M fecha no dia `closingDay` do mês M+1 e vence no dia `dueDay` de M+1.
 *   Exemplo (C6 fecha dia 04, vence dia 10):
 *     • Fatura de Novembro: compras de 04/11 a 03/12 -> fecha 04/12, vence 10/12.
 *     • Compra em 25/11 (dia >= 4) -> fatura de Novembro.
 *     • Compra em 02/12 (dia < 4)  -> fatura de Novembro (ainda não fechou em 04/12).
 *     • Compra em 05/12 (dia >= 4) -> fatura de Dezembro (fecha 04/01, vence 10/01).
 */
export function calcularPeriodoFatura(
  isoDate: string,
  closingDay: number
): { year: number; month: number } {
  const [ano, mes, dia] = isoDate.split('-').map(Number)
  if (dia >= closingDay) {
    return { year: ano, month: mes }
  }
  if (mes === 1) {
    return { year: ano - 1, month: 12 }
  }
  return { year: ano, month: mes - 1 }
}

export function montarDataDiaNoMes(year: number, month1To12: number, day: number): string {
  const ultimoDia = new Date(year, month1To12, 0).getDate()
  const diaSeguro = Math.min(Math.max(1, day), ultimoDia)
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(diaSeguro).padStart(2, '0')}`
}

export function adicionarMeses(
  year: number,
  month1To12: number,
  deltaMeses: number
): { year: number; month: number } {
  const d = new Date(year, month1To12 - 1 + deltaMeses, 1)
  return { year: d.getFullYear(), month: d.getMonth() + 1 }
}

export function getDatasFatura(
  referenceYear: number,
  referenceMonth1To12: number,
  closingDay: number,
  dueDay: number
): {
  aberturaIso: string
  fechamentoIso: string
  vencimentoIso: string
  fechamentoLabel: string
  vencimentoLabel: string
} {
  const prox = adicionarMeses(referenceYear, referenceMonth1To12, 1)
  const aberturaIso = montarDataDiaNoMes(referenceYear, referenceMonth1To12, closingDay)
  const fechamentoIso = montarDataDiaNoMes(prox.year, prox.month, closingDay)
  const vencimentoIso = montarDataDiaNoMes(prox.year, prox.month, dueDay)
  return {
    aberturaIso,
    fechamentoIso,
    vencimentoIso,
    fechamentoLabel: formatarDataCurtaBR(fechamentoIso),
    vencimentoLabel: formatarDataCurtaBR(vencimentoIso),
  }
}

export function getUltimoDiaMesISO(year: number, month1To12: number): string {
  const ultimoDia = new Date(year, month1To12, 0).getDate()
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`
}

/**
 * Fórmula oficial do Orçamento Mensal do Monex:
 * Saldo do mês = Receitas - Despesas - Aportes em reservas - Investimentos + Resgates de reservas
 */
export function calcularSaldoMesOrcamento(params: {
  receitas: number
  despesas: number
  aportesReservas: number
  investimentos: number
  resgatesReservas: number
}): number {
  return (
    params.receitas -
    params.despesas -
    params.aportesReservas -
    params.investimentos +
    params.resgatesReservas
  )
}

/**
 * Identifica resgates de reserva gerados especificamente para cobrir compras
 * já abatidas na fatura do cartão (`Coberto por provisões`).
 * Eles movimentam o saldo real da reserva e da conta normalmente, mas NÃO somam
 * na linha "Resgates de reservas" do Orçamento Mensal para evitar contagem dupla.
 */
export function isResgateCoberturaFatura(tx: DbTransaction): boolean {
  return (
    tx.kind === 'resgate_reserva' &&
    (tx.notes === 'cobertura_fatura' || Boolean(tx.related_transaction_id))
  )
}

/**
 * Resumo financeiro consolidado de uma fatura de cartão (Fonte Única de Verdade em `transactions`).
 * - Adiantamentos (antes do fechamento ou `notes === 'adiantamento'`) abatem `faturaAtual`.
 * - Estornos/cashbacks (`credito_fatura`) abatem `faturaAtual`.
 * - Parte de terceiros (`third_party_amount`) e provisões (`provision_amount`) abatem `suaParteEstimada`.
 * - Pagamentos após o fechamento abatem `saldoAPagar` sem apagar o valor gasto da fatura.
 */
export function calcularResumoFaturaCiclo(params: {
  card: DbCreditCard
  year: number
  month1To12: number
  transactions: DbTransaction[]
  invoices: DbCardInvoice[]
}) {
  const { card, year, month1To12, transactions, invoices } = params
  const invMap: Record<string, DbCardInvoice> = {}
  invoices.forEach((f) => {
    invMap[f.id] = f
  })

  const faturaDb = invoices.find(
    (f) => f.card_id === card.id && f.reference_year === year && f.reference_month === month1To12
  )
  const datasCalc = getDatasFatura(year, month1To12, card.closing_day, card.due_day)
  const fechamentoIso = faturaDb?.closing_date || datasCalc.fechamentoIso

  let compras = 0
  let estornos = 0
  let terceiros = 0
  let provisoes = 0
  let adiantamentos = 0
  let pagamentos = 0

  transactions.forEach((tx) => {
    if (tx.card_id !== card.id) return

    if (tx.kind === 'despesa' || tx.kind === 'credito_fatura') {
      const periodo =
        tx.invoice_id && invMap[tx.invoice_id]
          ? {
              year: invMap[tx.invoice_id].reference_year,
              month: invMap[tx.invoice_id].reference_month,
            }
          : calcularPeriodoFatura(tx.date, card.closing_day)

      if (periodo.year !== year || periodo.month !== month1To12) return

      if (tx.kind === 'despesa') {
        compras += Number(tx.amount) || 0
        terceiros += Number(tx.third_party_amount) || 0
        provisoes += Number(tx.provision_amount) || 0
      } else {
        estornos += Number(tx.amount) || 0
      }
    } else if (tx.kind === 'pagamento_fatura') {
      const pertence =
        (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) ||
        (tx.invoice_id &&
          invMap[tx.invoice_id] &&
          invMap[tx.invoice_id].reference_year === year &&
          invMap[tx.invoice_id].reference_month === month1To12)
      if (!pertence) return

      const val = Number(tx.amount) || 0
      if (tx.notes === 'adiantamento' || tx.date < fechamentoIso) {
        adiantamentos += val
      } else {
        pagamentos += val
      }
    }
  })

  const faturaAtual = Math.max(0, Number((compras - estornos - adiantamentos).toFixed(2)))
  const suaParteEstimada = Math.max(
    0,
    Number((faturaAtual - terceiros - provisoes).toFixed(2))
  )
  const saldoAPagar = Math.max(0, Number((faturaAtual - pagamentos).toFixed(2)))

  return {
    compras: Number(compras.toFixed(2)),
    estornos: Number(estornos.toFixed(2)),
    adiantamentos: Number(adiantamentos.toFixed(2)),
    pagamentos: Number(pagamentos.toFixed(2)),
    terceiros: Number(terceiros.toFixed(2)),
    provisoes: Number(provisoes.toFixed(2)),
    faturaAtual,
    suaParteEstimada,
    saldoAPagar,
  }
}

/**
 * Calcula o limite disponível atual de um cartão de crédito:
 * - Compras à vista e parceladas (`!tx.recurring_rule_id`): TODAS as parcelas (inclusive futuras)
 *   comprometem o limite imediatamente, assim como no cartão real.
 * - Assinaturas / recorrências (`Boolean(tx.recurring_rule_id)`): somente cobranças já ocorridas
 *   (`tx.date <= hojeIso`) comprometem o limite hoje; meses futuros projetados NÃO comem limite.
 * - Estornos (`credito_fatura`) e pagamentos/adiantamentos (`pagamento_fatura`) liberam limite.
 */
export function calcularLimiteDisponivelCartao(
  card: DbCreditCard,
  transactions: DbTransaction[],
  hojeIso?: string
): number {
  let comprometido = 0

  transactions.forEach((tx) => {
    if (tx.card_id !== card.id) return

    if (tx.kind === 'despesa') {
      // Assinaturas/recorrências futuras são apenas previsão e não comprometem o limite hoje
      if (tx.recurring_rule_id && hojeIso && tx.date > hojeIso) {
        return
      }
      comprometido += Number(tx.amount) || 0
    } else if (tx.kind === 'credito_fatura' || tx.kind === 'pagamento_fatura') {
      comprometido -= Number(tx.amount) || 0
    }
  })

  return Math.max(0, Number((Number(card.credit_limit) - Math.max(0, comprometido)).toFixed(2)))
}

/**
 * Identifica parcelas vindas de meses anteriores (2/N, 3/N...) de compras parceladas no cartão.
 * Assinaturas recorrentes (`recurring_rule_id`) e a 1ª parcela (1/N) ficam na data real delas.
 */
export function isParcelaAnteriorCartao(tx: DbTransaction): boolean {
  return (
    tx.payment_method === 'credito' &&
    tx.kind === 'despesa' &&
    !tx.recurring_rule_id &&
    Number(tx.installment_total || 0) > 1 &&
    Number(tx.installment_number || 0) > 1
  )
}

/**
 * Ordena compras de fatura / visão Cartões igual ao extrato do banco:
 * - Ordem crescente (`asc`, padrão): parcelas vindas de meses anteriores (2/N, 3/N...)
 *   ficam agrupadas no início da lista, seguidas pelas compras do mês em ordem crescente
 *   (dia 1, dia 2, dia 3...).
 * - Ordem decrescente (`desc`, invertida): compras mais recentes primeiro e parcelas no final.
 */
export function ordenarTransacoesFatura(
  txs: DbTransaction[],
  ordem: 'asc' | 'desc' = 'asc'
): DbTransaction[] {
  const parcelasAnteriores = txs
    .filter((tx) => isParcelaAnteriorCartao(tx))
    .sort((a, b) => {
      const cmpDesc = a.description.localeCompare(b.description, 'pt-BR')
      if (cmpDesc !== 0) return cmpDesc
      return (a.date || '').localeCompare(b.date || '')
    })

  const normais = txs
    .filter((tx) => !isParcelaAnteriorCartao(tx))
    .sort((a, b) => {
      const cmpDate = (a.date || '').localeCompare(b.date || '')
      if (cmpDate !== 0) return ordem === 'asc' ? cmpDate : -cmpDate
      const cmpCreated = (a.created_at || '').localeCompare(b.created_at || '')
      return ordem === 'asc' ? cmpCreated : -cmpCreated
    })

  return ordem === 'asc'
    ? [...parcelasAnteriores, ...normais]
    : [...normais, ...parcelasAnteriores]
}

/**
 * Seleciona as últimas X compras no cartão de crédito de hoje (`hojeIso`) para trás:
 * - Ignora lançamentos futuros (`date > hojeIso`, como assinaturas recorrentes de amanhã ou parcelas futuras).
 * - Considera parcelas 2/N+ posicionadas na data de abertura da fatura do ciclo (`aberturaIso`),
 *   assim elas só aparecem quando não houver compras mais recentes preenchendo o limite X.
 * - Suporta um cartão específico (`cardId`) ou todos os cartões juntos (`cardId = null`, modo geral).
 */
export function selecionarUltimasComprasCartao(params: {
  transactions: DbTransaction[]
  cards: DbCreditCard[]
  invoices?: DbCardInvoice[]
  hojeIso: string
  cardId?: string | null
  limit?: number
}): Array<{ tx: DbTransaction; dataEfetiva: string; ehParcelaAnterior: boolean }> {
  const { transactions, cards, invoices = [], hojeIso, cardId = null, limit = 10 } = params
  const limiteSeguro = Math.min(30, Math.max(1, Math.round(limit || 10)))

  const mapaCartoes: Record<string, DbCreditCard> = {}
  cards.forEach((c) => {
    mapaCartoes[c.id] = c
  })

  const mapaFaturas: Record<string, DbCardInvoice> = {}
  invoices.forEach((f) => {
    mapaFaturas[f.id] = f
  })

  const candidatas: Array<{
    tx: DbTransaction
    dataEfetiva: string
    ehParcelaAnterior: boolean
  }> = []

  for (const tx of transactions) {
    if (tx.kind !== 'despesa' || tx.payment_method !== 'credito' || !tx.card_id) continue
    if (cardId && tx.card_id !== cardId) continue

    const card = mapaCartoes[tx.card_id]
    if (!card) continue

    const ehParcelaAnterior = isParcelaAnteriorCartao(tx)
    let dataEfetiva = tx.date

    if (ehParcelaAnterior) {
      const inv = tx.invoice_id ? mapaFaturas[tx.invoice_id] : undefined
      const per = inv
        ? { year: inv.reference_year, month: inv.reference_month }
        : calcularPeriodoFatura(tx.date, card.closing_day)
      dataEfetiva = getDatasFatura(per.year, per.month, card.closing_day, card.due_day).aberturaIso
    }

    if (dataEfetiva > hojeIso) continue

    candidatas.push({ tx, dataEfetiva, ehParcelaAnterior })
  }

  candidatas.sort((a, b) => {
    const cmpData = b.dataEfetiva.localeCompare(a.dataEfetiva)
    if (cmpData !== 0) return cmpData
    if (a.ehParcelaAnterior !== b.ehParcelaAnterior) {
      return a.ehParcelaAnterior ? 1 : -1
    }
    return (b.tx.created_at || '').localeCompare(a.tx.created_at || '')
  })

  return candidatas.slice(0, limiteSeguro)
}

/**
 * Seleciona as últimas X receitas/recebimentos efetivados até hoje (`hojeIso`),
 * de hoje para trás (ignorando valores futuros ou ainda "a receber").
 * Opcionalmente filtra por uma conta específica (`accountId`).
 */
export function selecionarUltimasReceitas(params: {
  transactions: DbTransaction[]
  hojeIso: string
  accountId?: string | null
  limit?: number
}): DbTransaction[] {
  const { transactions, hojeIso, accountId = null, limit = 10 } = params
  const limiteSeguro = Math.min(30, Math.max(1, Math.round(limit || 10)))

  const candidatas = transactions.filter((tx) => {
    if (!isStatusEfetivado(tx.status)) return false
    const ehReceita =
      tx.kind === 'receita' ||
      tx.kind === 'reembolso_terceiro' ||
      tx.kind === 'rendimento_reserva' ||
      (tx.kind === 'ajuste_saldo' && tx.status === 'recebido')
    if (!ehReceita) return false
    if (accountId && tx.account_id !== accountId) return false
    const dataRef = tx.paid_date || tx.date
    return dataRef <= hojeIso
  })

  candidatas.sort((a, b) => {
    const da = a.paid_date || a.date || ''
    const db = b.paid_date || b.date || ''
    const cmpData = db.localeCompare(da)
    if (cmpData !== 0) return cmpData
    return (b.created_at || '').localeCompare(a.created_at || '')
  })

  return candidatas.slice(0, limiteSeguro)
}






