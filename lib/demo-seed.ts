import {
  DbAccount,
  DbBudgetCategory,
  DbCardInvoice,
  DbCreditCard,
  DbProfile,
  DbRecurringRule,
  DbReserve,
  DbTransaction,
  adicionarMeses,
  getDatasFatura,
  montarDataDiaNoMes,
} from './monex-helpers'

export const DEMO_USER_ID = '00000000-0000-4000-8000-00000000de00'
export const DEMO_USER_EMAIL = 'demo@monex.app'

export interface DemoDatabase {
  profiles: DbProfile[]
  accounts: DbAccount[]
  credit_cards: DbCreditCard[]
  card_invoices: DbCardInvoice[]
  budget_categories: DbBudgetCategory[]
  reserves: DbReserve[]
  recurring_rules: DbRecurringRule[]
  transactions: DbTransaction[]
  monthly_budget_estimates: Array<{
    id: string
    user_id: string
    category_id: string
    reference_year: number
    reference_month: number
    estimated_amount: number
    created_at: string
  }>
}

function isoDate(year: number, month: number, day: number): string {
  return montarDataDiaNoMes(year, month, day)
}

/**
 * Gera um conjunto completo e matematicamente coerente de finanças pessoais
 * no padrão brasileiro comum, sempre ancorado no mês/ano atual do visitante.
 */
export function gerarBancoDemoInicial(referencia = new Date()): DemoDatabase {
  const anoAtual = referencia.getFullYear()
  const mesAtual = referencia.getMonth() + 1 // 1..12
  const createdBase = new Date(anoAtual, mesAtual - 6, 1, 10, 0, 0).toISOString()

  let seq = 1
  const nextId = (prefix: string) => `${prefix}-demo-${String(seq++).padStart(4, '0')}`

  // 1. Perfil demonstrativo
  const profiles: DbProfile[] = [
    {
      id: DEMO_USER_ID,
      full_name: 'Lucas Almeida',
      phone: '(11) 98765-4321',
      birth_date: '1994-06-15',
      address: 'Av. Paulista, 1200 — Apto 84',
      city: 'São Paulo',
      state: 'SP',
      preferred_currency: 'BRL',
      created_at: createdBase,
      updated_at: createdBase,
    },
  ]

  // 2. Contas bancárias
  const accNubankId = 'acc-demo-nubank'
  const accItauId = 'acc-demo-itau'
  const accCarteiraId = 'acc-demo-carteira'

  const accounts: DbAccount[] = [
    {
      id: accNubankId,
      user_id: DEMO_USER_ID,
      name: 'Nubank',
      account_type: 'corrente',
      description: 'Conta principal do dia a dia',
      initial_balance: 2400,
      include_in_total: true,
      is_archived: false,
      created_at: createdBase,
    },
    {
      id: accItauId,
      user_id: DEMO_USER_ID,
      name: 'Itaú',
      account_type: 'corrente',
      description: 'Salário e contas fixas',
      initial_balance: 1850,
      include_in_total: true,
      is_archived: false,
      created_at: createdBase,
    },
    {
      id: accCarteiraId,
      user_id: DEMO_USER_ID,
      name: 'Dinheiro / Carteira',
      account_type: 'especie',
      description: 'Carteira física',
      initial_balance: 260,
      include_in_total: true,
      is_archived: false,
      created_at: createdBase,
    },
  ]

  // 3. Cartões de crédito
  const cardNubankId = 'card-demo-nubank'
  const cardItauId = 'card-demo-itau'

  const credit_cards: DbCreditCard[] = [
    {
      id: cardNubankId,
      user_id: DEMO_USER_ID,
      linked_account_id: accNubankId,
      name: 'Nubank Ultravioleta',
      credit_limit: 8000,
      closing_day: 5,
      due_day: 12,
      is_archived: false,
      created_at: createdBase,
    },
    {
      id: cardItauId,
      user_id: DEMO_USER_ID,
      linked_account_id: accItauId,
      name: 'Itaú Click',
      credit_limit: 4500,
      closing_day: 18,
      due_day: 25,
      is_archived: false,
      created_at: createdBase,
    },
  ]

  // 4. Categorias brasileiras hierárquicas
  const catSalarios = 'cat-demo-salarios'
  const catSalarioPrincipal = 'cat-demo-salario-principal'
  const catExtras = 'cat-demo-extras'

  const catMoradia = 'cat-demo-moradia'
  const catAluguel = 'cat-demo-aluguel'
  const catCondominio = 'cat-demo-condominio'
  const catLuz = 'cat-demo-luz'
  const catGas = 'cat-demo-gas'
  const catInternet = 'cat-demo-internet'

  const catAlimentacao = 'cat-demo-alimentacao'
  const catSupermercado = 'cat-demo-supermercado'
  const catDelivery = 'cat-demo-delivery'

  const catTransporte = 'cat-demo-transporte'
  const catFinanciamentoCarro = 'cat-demo-carro'
  const catCombustivel = 'cat-demo-combustivel'

  const catEducacao = 'cat-demo-educacao'
  const catEscolaFilhos = 'cat-demo-escola'

  const catSaude = 'cat-demo-saude'
  const catPlanoSaude = 'cat-demo-plano'
  const catFarmacia = 'cat-demo-farmacia'

  const catLazer = 'cat-demo-lazer'
  const catStreaming = 'cat-demo-streaming'
  const catCelular = 'cat-demo-celular'

  const catCartoesTotal = 'cat-demo-cards-total'
  const catDiversos = 'cat-demo-diversos'

  const makeCat = (
    id: string,
    section: 'receita' | 'despesa',
    name: string,
    sort_order: number,
    parent_id: string | null = null,
    system_key: string | null = null
  ): DbBudgetCategory => ({
    id,
    user_id: DEMO_USER_ID,
    parent_id,
    section,
    name,
    system_key,
    sort_order,
    is_archived: false,
    created_at: createdBase,
  })

  const budget_categories: DbBudgetCategory[] = [
    makeCat(catSalarios, 'receita', 'Salários', 10),
    makeCat(catSalarioPrincipal, 'receita', 'Salário principal', 11, catSalarios),
    makeCat(catExtras, 'receita', 'Extras / Freelance', 20, null, 'misc_income'),

    makeCat(catMoradia, 'despesa', 'Moradia', 10),
    makeCat(catAluguel, 'despesa', 'Aluguel', 11, catMoradia),
    makeCat(catCondominio, 'despesa', 'Condomínio', 12, catMoradia),
    makeCat(catLuz, 'despesa', 'Energia elétrica', 13, catMoradia),
    makeCat(catGas, 'despesa', 'Gás', 14, catMoradia),
    makeCat(catInternet, 'despesa', 'Internet fibra', 15, catMoradia),

    makeCat(catAlimentacao, 'despesa', 'Alimentação', 20),
    makeCat(catSupermercado, 'despesa', 'Supermercado', 21, catAlimentacao),
    makeCat(catDelivery, 'despesa', 'Restaurantes / Delivery', 22, catAlimentacao),

    makeCat(catTransporte, 'despesa', 'Transporte', 30),
    makeCat(catFinanciamentoCarro, 'despesa', 'Financiamento do carro', 31, catTransporte),
    makeCat(catCombustivel, 'despesa', 'Combustível', 32, catTransporte),

    makeCat(catEducacao, 'despesa', 'Educação', 40),
    makeCat(catEscolaFilhos, 'despesa', 'Escola dos filhos', 41, catEducacao),

    makeCat(catSaude, 'despesa', 'Saúde', 50),
    makeCat(catPlanoSaude, 'despesa', 'Plano de saúde', 51, catSaude),
    makeCat(catFarmacia, 'despesa', 'Farmácia', 52, catSaude),

    makeCat(catLazer, 'despesa', 'Assinaturas & Lazer', 60),
    makeCat(catStreaming, 'despesa', 'Streaming / Apps', 61, catLazer),
    makeCat(catCelular, 'despesa', 'Celular', 62, catLazer),

    makeCat(catCartoesTotal, 'despesa', 'Cartões — total de faturas', 70, null, 'cards_total'),
    makeCat(catDiversos, 'despesa', 'Diversos', 80, null, 'misc_expense'),
  ]

  // 5. Reservas & Metas
  const resEmergenciaId = 'res-demo-emergencia'
  const resViagemId = 'res-demo-viagem'
  const resIpvaId = 'res-demo-ipva'

  const reserves: DbReserve[] = [
    {
      id: resEmergenciaId,
      user_id: DEMO_USER_ID,
      name: 'Reserva de Emergência',
      target_amount: 20000,
      linked_account_id: accNubankId,
      is_archived: false,
      created_at: createdBase,
    },
    {
      id: resViagemId,
      user_id: DEMO_USER_ID,
      name: 'Viagem em Família',
      target_amount: 8000,
      linked_account_id: accNubankId,
      is_archived: false,
      created_at: createdBase,
    },
    {
      id: resIpvaId,
      user_id: DEMO_USER_ID,
      name: 'IPVA & Seguro Anual',
      target_amount: 3600,
      linked_account_id: accItauId,
      is_archived: false,
      created_at: createdBase,
    },
  ]

  // 6. Regras de recorrência (fixas)
  const ruleSalarioId = 'rule-demo-salario'
  const ruleAluguelId = 'rule-demo-aluguel'
  const ruleEscolaId = 'rule-demo-escola'
  const ruleCarroId = 'rule-demo-carro'

  const start6m = adicionarMeses(anoAtual, mesAtual, -5)
  const startIso = isoDate(start6m.year, start6m.month, 1)

  const recurring_rules: DbRecurringRule[] = [
    {
      id: ruleSalarioId,
      user_id: DEMO_USER_ID,
      description: 'Salário mensal',
      direction: 'receita',
      default_amount: 7200,
      day_of_month: 5,
      category_id: catSalarioPrincipal,
      account_id: accItauId,
      is_fixed: true,
      total_occurrences: 12,
      start_date: startIso,
      end_date: null,
      is_active: true,
      created_at: createdBase,
    },
    {
      id: ruleAluguelId,
      user_id: DEMO_USER_ID,
      description: 'Aluguel do apartamento',
      direction: 'despesa',
      default_amount: 1850,
      day_of_month: 10,
      category_id: catAluguel,
      account_id: accItauId,
      is_fixed: true,
      total_occurrences: 12,
      start_date: startIso,
      end_date: null,
      is_active: true,
      created_at: createdBase,
    },
    {
      id: ruleEscolaId,
      user_id: DEMO_USER_ID,
      description: 'Mensalidade escola',
      direction: 'despesa',
      default_amount: 820,
      day_of_month: 15,
      category_id: catEscolaFilhos,
      account_id: accItauId,
      is_fixed: true,
      total_occurrences: 12,
      start_date: startIso,
      end_date: null,
      is_active: true,
      created_at: createdBase,
    },
    {
      id: ruleCarroId,
      user_id: DEMO_USER_ID,
      description: 'Parcela financiamento carro',
      direction: 'despesa',
      default_amount: 980,
      day_of_month: 20,
      category_id: catFinanciamentoCarro,
      account_id: accNubankId,
      is_fixed: true,
      total_occurrences: 12,
      start_date: startIso,
      end_date: null,
      is_active: true,
      created_at: createdBase,
    },
  ]

  // 7. Faturas de cartões (mês anterior, mês atual e próximos 2 meses)
  const card_invoices: DbCardInvoice[] = []
  const invoiceByKey: Record<string, DbCardInvoice> = {}

  const ensureInvoice = (
    card: DbCreditCard,
    refYear: number,
    refMonth: number,
    status: 'aberta' | 'fechada' | 'paga' | 'parcial' = 'aberta',
    paidAmount = 0,
    paidAt: string | null = null
  ): DbCardInvoice => {
    const key = `${card.id}_${refYear}_${refMonth}`
    if (invoiceByKey[key]) return invoiceByKey[key]
    const datas = getDatasFatura(refYear, refMonth, card.closing_day, card.due_day)
    const inv: DbCardInvoice = {
      id: nextId('inv'),
      user_id: DEMO_USER_ID,
      card_id: card.id,
      reference_year: refYear,
      reference_month: refMonth,
      closing_date: datas.fechamentoIso,
      due_date: datas.vencimentoIso,
      status,
      paid_amount: paidAmount,
      paid_at: paidAt,
      paid_from_account_id: paidAt ? card.linked_account_id : null,
      created_at: createdBase,
    }
    card_invoices.push(inv)
    invoiceByKey[key] = inv
    return inv
  }

  // 8. Transações (histórico 5 meses anteriores + mês atual + próximos 2 meses)
  const transactions: DbTransaction[] = []

  const addTx = (partial: Partial<DbTransaction> & Pick<DbTransaction, 'kind' | 'description' | 'amount' | 'date' | 'status'>) => {
    const tx: DbTransaction = {
      id: nextId('tx'),
      user_id: DEMO_USER_ID,
      kind: partial.kind,
      description: partial.description,
      amount: partial.amount,
      date: partial.date,
      paid_date: partial.paid_date ?? null,
      status: partial.status,
      payment_method: partial.payment_method ?? 'pix',
      account_id: partial.account_id ?? null,
      destination_account_id: partial.destination_account_id ?? null,
      card_id: partial.card_id ?? null,
      invoice_id: partial.invoice_id ?? null,
      category_id: partial.category_id ?? null,
      reserve_id: partial.reserve_id ?? null,
      destination_reserve_id: partial.destination_reserve_id ?? null,
      recurring_rule_id: partial.recurring_rule_id ?? null,
      installment_group_id: partial.installment_group_id ?? null,
      installment_number: partial.installment_number ?? null,
      installment_total: partial.installment_total ?? null,
      third_party_amount: partial.third_party_amount ?? 0,
      third_party_name: partial.third_party_name ?? null,
      provision_amount: partial.provision_amount ?? 0,
      provision_source_type: partial.provision_source_type ?? null,
      provision_source_name: partial.provision_source_name ?? null,
      related_transaction_id: partial.related_transaction_id ?? null,
      show_in_planning: partial.show_in_planning ?? false,
      notes: partial.notes ?? null,
      created_at: `${partial.date}T12:00:00.000Z`,
    }
    transactions.push(tx)
    return tx
  }

  // Saldos acumulados anteriormente nas reservas (antes de começar o controle no app)
  const seisMesesAtras = adicionarMeses(anoAtual, mesAtual, -6)
  addTx({
    kind: 'aporte_reserva',
    description: 'Saldo acumulado anterior • Reserva de Emergência',
    amount: 6500,
    date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    paid_date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    status: 'concluida',
    payment_method: 'transferencia',
    account_id: null,
    reserve_id: resEmergenciaId,
  })
  addTx({
    kind: 'aporte_reserva',
    description: 'Saldo acumulado anterior • Viagem em Família',
    amount: 1800,
    date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    paid_date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    status: 'concluida',
    payment_method: 'transferencia',
    account_id: null,
    reserve_id: resViagemId,
  })
  addTx({
    kind: 'aporte_reserva',
    description: 'Saldo acumulado anterior • IPVA & Seguro Anual',
    amount: 800,
    date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    paid_date: isoDate(seisMesesAtras.year, seisMesesAtras.month, 15),
    status: 'concluida',
    payment_method: 'transferencia',
    account_id: null,
    reserve_id: resIpvaId,
  })

  // Histórico dos 5 meses anteriores (para o gráfico de 6 meses + reservas acumuladas)
  for (let offset = -5; offset <= -1; offset++) {
    const p = adicionarMeses(anoAtual, mesAtual, offset)
    const variacao = (offset + 6) * 45

    addTx({
      kind: 'receita',
      description: 'Salário mensal',
      amount: 7200,
      date: isoDate(p.year, p.month, 5),
      paid_date: isoDate(p.year, p.month, 5),
      status: 'recebido',
      payment_method: 'transferencia',
      account_id: accItauId,
      category_id: catSalarioPrincipal,
      recurring_rule_id: ruleSalarioId,
    })

    // Transferência mensal do Itaú (conta salário) para o Nubank (conta do dia a dia)
    addTx({
      kind: 'transferencia',
      description: 'Transferência Itaú → Nubank',
      amount: 3400,
      date: isoDate(p.year, p.month, 6),
      paid_date: isoDate(p.year, p.month, 6),
      status: 'concluida',
      payment_method: 'pix',
      account_id: accItauId,
      destination_account_id: accNubankId,
    })

    if (offset === -3 || offset === -1) {
      addTx({
        kind: 'receita',
        description: 'Projeto freelance',
        amount: offset === -1 ? 950 : 680,
        date: isoDate(p.year, p.month, 18),
        paid_date: isoDate(p.year, p.month, 18),
        status: 'recebido',
        payment_method: 'pix',
        account_id: accNubankId,
        category_id: catExtras,
      })
    }

    addTx({
      kind: 'despesa',
      description: 'Aluguel do apartamento',
      amount: 1850,
      date: isoDate(p.year, p.month, 10),
      paid_date: isoDate(p.year, p.month, 10),
      status: 'pago',
      payment_method: 'boleto',
      account_id: accItauId,
      category_id: catAluguel,
      recurring_rule_id: ruleAluguelId,
    })
    addTx({
      kind: 'despesa',
      description: 'Condomínio',
      amount: 480,
      date: isoDate(p.year, p.month, 10),
      paid_date: isoDate(p.year, p.month, 10),
      status: 'pago',
      payment_method: 'boleto',
      account_id: accItauId,
      category_id: catCondominio,
    })
    addTx({
      kind: 'despesa',
      description: 'Energia elétrica',
      amount: 215 + (variacao % 40),
      date: isoDate(p.year, p.month, 14),
      paid_date: isoDate(p.year, p.month, 14),
      status: 'pago',
      payment_method: 'debito',
      account_id: accItauId,
      category_id: catLuz,
    })
    addTx({
      kind: 'despesa',
      description: 'Conta de gás',
      amount: 112,
      date: isoDate(p.year, p.month, 12),
      paid_date: isoDate(p.year, p.month, 12),
      status: 'pago',
      payment_method: 'pix',
      account_id: accNubankId,
      category_id: catGas,
    })
    addTx({
      kind: 'despesa',
      description: 'Internet fibra',
      amount: 119.9,
      date: isoDate(p.year, p.month, 16),
      paid_date: isoDate(p.year, p.month, 16),
      status: 'pago',
      payment_method: 'debito',
      account_id: accNubankId,
      category_id: catInternet,
    })
    addTx({
      kind: 'despesa',
      description: 'Supermercado do mês',
      amount: 920 + variacao,
      date: isoDate(p.year, p.month, 11),
      paid_date: isoDate(p.year, p.month, 11),
      status: 'pago',
      payment_method: 'debito',
      account_id: accNubankId,
      category_id: catSupermercado,
    })
    addTx({
      kind: 'despesa',
      description: 'Mensalidade escola',
      amount: 820,
      date: isoDate(p.year, p.month, 15),
      paid_date: isoDate(p.year, p.month, 15),
      status: 'pago',
      payment_method: 'boleto',
      account_id: accItauId,
      category_id: catEscolaFilhos,
      recurring_rule_id: ruleEscolaId,
    })
    addTx({
      kind: 'despesa',
      description: 'Parcela financiamento carro',
      amount: 980,
      date: isoDate(p.year, p.month, 20),
      paid_date: isoDate(p.year, p.month, 20),
      status: 'pago',
      payment_method: 'boleto',
      account_id: accNubankId,
      category_id: catFinanciamentoCarro,
      recurring_rule_id: ruleCarroId,
    })
    addTx({
      kind: 'despesa',
      description: 'Combustível posto',
      amount: 340,
      date: isoDate(p.year, p.month, 22),
      paid_date: isoDate(p.year, p.month, 22),
      status: 'pago',
      payment_method: 'debito',
      account_id: accNubankId,
      category_id: catCombustivel,
    })

    // Aportes mensais nas reservas
    addTx({
      kind: 'aporte_reserva',
      description: 'Aporte mensal • Reserva de Emergência',
      amount: 500,
      date: isoDate(p.year, p.month, 7),
      paid_date: isoDate(p.year, p.month, 7),
      status: 'concluida',
      payment_method: 'transferencia',
      account_id: accNubankId,
      reserve_id: resEmergenciaId,
    })
    addTx({
      kind: 'aporte_reserva',
      description: 'Aporte • Viagem em Família',
      amount: 250,
      date: isoDate(p.year, p.month, 7),
      paid_date: isoDate(p.year, p.month, 7),
      status: 'concluida',
      payment_method: 'transferencia',
      account_id: accNubankId,
      reserve_id: resViagemId,
    })
    addTx({
      kind: 'aporte_reserva',
      description: 'Provisão • IPVA & Seguro Anual',
      amount: 200,
      date: isoDate(p.year, p.month, 8),
      paid_date: isoDate(p.year, p.month, 8),
      status: 'concluida',
      payment_method: 'transferencia',
      account_id: accItauId,
      reserve_id: resIpvaId,
    })
  }

  // Rendimento recente na Reserva de Emergência
  addTx({
    kind: 'rendimento_reserva',
    description: 'Rendimento CDI mensal',
    amount: 92.4,
    date: isoDate(anoAtual, mesAtual, 1),
    paid_date: isoDate(anoAtual, mesAtual, 1),
    status: 'concluida',
    payment_method: 'transferencia',
    reserve_id: resEmergenciaId,
  })

  // === MÊS ATUAL: receitas, despesas pagas e compromissos a vencer ===
  addTx({
    kind: 'receita',
    description: 'Salário mensal',
    amount: 7200,
    date: isoDate(anoAtual, mesAtual, 5),
    paid_date: isoDate(anoAtual, mesAtual, 5),
    status: 'recebido',
    payment_method: 'transferencia',
    account_id: accItauId,
    category_id: catSalarioPrincipal,
    recurring_rule_id: ruleSalarioId,
  })
  addTx({
    kind: 'transferencia',
    description: 'Transferência Itaú → Nubank',
    amount: 3200,
    date: isoDate(anoAtual, mesAtual, 6),
    paid_date: isoDate(anoAtual, mesAtual, 6),
    status: 'concluida',
    payment_method: 'pix',
    account_id: accItauId,
    destination_account_id: accNubankId,
  })
  addTx({
    kind: 'receita',
    description: 'Consultoria / Freelance',
    amount: 850,
    date: isoDate(anoAtual, mesAtual, 24),
    status: 'a_receber',
    payment_method: 'pix',
    account_id: accNubankId,
    category_id: catExtras,
    show_in_planning: true,
  })

  // Pagas do mês atual
  addTx({
    kind: 'despesa',
    description: 'Aluguel do apartamento',
    amount: 1850,
    date: isoDate(anoAtual, mesAtual, 10),
    paid_date: isoDate(anoAtual, mesAtual, 10),
    status: 'pago',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catAluguel,
    recurring_rule_id: ruleAluguelId,
  })
  addTx({
    kind: 'despesa',
    description: 'Condomínio',
    amount: 480,
    date: isoDate(anoAtual, mesAtual, 10),
    paid_date: isoDate(anoAtual, mesAtual, 10),
    status: 'pago',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catCondominio,
  })
  addTx({
    kind: 'despesa',
    description: 'Supermercado Assaí',
    amount: 985.4,
    date: isoDate(anoAtual, mesAtual, 8),
    paid_date: isoDate(anoAtual, mesAtual, 8),
    status: 'pago',
    payment_method: 'debito',
    account_id: accNubankId,
    category_id: catSupermercado,
  })
  addTx({
    kind: 'despesa',
    description: 'Conta de gás encanado',
    amount: 118.5,
    date: isoDate(anoAtual, mesAtual, 9),
    paid_date: isoDate(anoAtual, mesAtual, 9),
    status: 'pago',
    payment_method: 'pix',
    account_id: accNubankId,
    category_id: catGas,
  })
  addTx({
    kind: 'despesa',
    description: 'Combustível',
    amount: 280,
    date: isoDate(anoAtual, mesAtual, 11),
    paid_date: isoDate(anoAtual, mesAtual, 11),
    status: 'pago',
    payment_method: 'debito',
    account_id: accNubankId,
    category_id: catCombustivel,
  })
  addTx({
    kind: 'despesa',
    description: 'Padaria e café',
    amount: 48.9,
    date: isoDate(anoAtual, mesAtual, 6),
    paid_date: isoDate(anoAtual, mesAtual, 6),
    status: 'pago',
    payment_method: 'dinheiro',
    account_id: accCarteiraId,
    category_id: catDelivery,
  })
  addTx({
    kind: 'aporte_reserva',
    description: 'Aporte mensal • Reserva de Emergência',
    amount: 500,
    date: isoDate(anoAtual, mesAtual, 7),
    paid_date: isoDate(anoAtual, mesAtual, 7),
    status: 'concluida',
    payment_method: 'transferencia',
    account_id: accNubankId,
    reserve_id: resEmergenciaId,
  })

  // A vencer no mês atual (aparecem em Planejamento, Movimentações e pontinho amarelo no Orçamento!)
  addTx({
    kind: 'despesa',
    description: 'Mensalidade escola',
    amount: 820,
    date: isoDate(anoAtual, mesAtual, 15),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catEscolaFilhos,
    recurring_rule_id: ruleEscolaId,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Energia elétrica (Enel)',
    amount: 234.8,
    date: isoDate(anoAtual, mesAtual, 18),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catLuz,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Internet fibra 500Mb',
    amount: 119.9,
    date: isoDate(anoAtual, mesAtual, 19),
    status: 'a_vencer',
    payment_method: 'debito',
    account_id: accNubankId,
    category_id: catInternet,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Parcela financiamento carro',
    amount: 980,
    date: isoDate(anoAtual, mesAtual, 20),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accNubankId,
    category_id: catFinanciamentoCarro,
    recurring_rule_id: ruleCarroId,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Plano de saúde familiar',
    amount: 540,
    date: isoDate(anoAtual, mesAtual, 25),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catPlanoSaude,
    show_in_planning: true,
  })

  // === CARTÕES DE CRÉDITO: fatura do ciclo anterior (vence neste mês!) + fatura aberta atual ===
  const mesAnterior = adicionarMeses(anoAtual, mesAtual, -1)
  const proxMes = adicionarMeses(anoAtual, mesAtual, 1)

  const invNubankAnterior = ensureInvoice(credit_cards[0], mesAnterior.year, mesAnterior.month, 'fechada')
  const invNubankAtual = ensureInvoice(credit_cards[0], anoAtual, mesAtual, 'aberta')
  const invNubankProx = ensureInvoice(credit_cards[0], proxMes.year, proxMes.month, 'aberta')

  const invItauAnterior = ensureInvoice(credit_cards[1], mesAnterior.year, mesAnterior.month, 'fechada')
  const invItauAtual = ensureInvoice(credit_cards[1], anoAtual, mesAtual, 'aberta')

  // Compras na fatura Nubank que vence NESTE mês (ciclo do mês anterior)
  addTx({
    kind: 'despesa',
    description: 'Streaming + Música (Combo)',
    amount: 89.9,
    date: isoDate(mesAnterior.year, mesAnterior.month, 12),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardNubankId,
    invoice_id: invNubankAnterior.id,
  })
  addTx({
    kind: 'despesa',
    description: 'Farmácia Drogasil',
    amount: 142.5,
    date: isoDate(mesAnterior.year, mesAnterior.month, 19),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardNubankId,
    invoice_id: invNubankAnterior.id,
  })
  // Compra compartilhada com terceiro (gera reembolso a receber no vencimento da fatura!)
  const compraCompartilhada = addTx({
    kind: 'despesa',
    description: 'Jantar aniversário em grupo',
    amount: 360,
    date: isoDate(mesAnterior.year, mesAnterior.month, 23),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardNubankId,
    invoice_id: invNubankAnterior.id,
    third_party_amount: 180,
    third_party_name: 'Carlos',
  })
  addTx({
    kind: 'reembolso_terceiro',
    description: 'Reembolso Carlos • Jantar aniversário em grupo',
    amount: 180,
    date: invNubankAnterior.due_date,
    status: 'a_receber',
    payment_method: 'pix',
    account_id: accNubankId,
    card_id: cardNubankId,
    invoice_id: invNubankAnterior.id,
    third_party_name: 'Carlos',
    related_transaction_id: compraCompartilhada.id,
    show_in_planning: true,
  })

  // Compra parcelada em 3x no Nubank (1/3 na anterior, 2/3 na atual, 3/3 na próxima)
  const instGroupId = 'inst-demo-eletro'
  const parcelas = [
    { inv: invNubankAnterior, num: 1, ym: mesAnterior },
    { inv: invNubankAtual, num: 2, ym: { year: anoAtual, month: mesAtual } },
    { inv: invNubankProx, num: 3, ym: proxMes },
  ]
  parcelas.forEach((p) => {
    addTx({
      kind: 'despesa',
      description: 'Air Fryer Philco',
      amount: 199.9,
      date: isoDate(p.ym.year, p.ym.month, 14),
      status: 'a_vencer',
      payment_method: 'credito',
      card_id: cardNubankId,
      invoice_id: p.inv.id,
      installment_group_id: instGroupId,
      installment_number: p.num,
      installment_total: 3,
    })
  })

  // Compras na fatura aberta atual do Nubank
  addTx({
    kind: 'despesa',
    description: 'iFood / Delivery fim de semana',
    amount: 134.8,
    date: isoDate(anoAtual, mesAtual, 9),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardNubankId,
    invoice_id: invNubankAtual.id,
  })
  addTx({
    kind: 'despesa',
    description: 'Plano celular família',
    amount: 99.9,
    date: isoDate(anoAtual, mesAtual, 10),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardNubankId,
    invoice_id: invNubankAtual.id,
  })

  // Compras no Itaú Click (fatura anterior + atual)
  addTx({
    kind: 'despesa',
    description: 'Material escolar / livraria',
    amount: 245,
    date: isoDate(mesAnterior.year, mesAnterior.month, 20),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardItauId,
    invoice_id: invItauAnterior.id,
  })
  addTx({
    kind: 'despesa',
    description: 'Uber / Mobilidade',
    amount: 86.4,
    date: isoDate(anoAtual, mesAtual, 12),
    status: 'a_vencer',
    payment_method: 'credito',
    card_id: cardItauId,
    invoice_id: invItauAtual.id,
  })

  // Próximo mês (projeções futuras no Orçamento e Planejamento)
  addTx({
    kind: 'receita',
    description: 'Salário mensal',
    amount: 7200,
    date: isoDate(proxMes.year, proxMes.month, 5),
    status: 'a_receber',
    payment_method: 'transferencia',
    account_id: accItauId,
    category_id: catSalarioPrincipal,
    recurring_rule_id: ruleSalarioId,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Aluguel do apartamento',
    amount: 1850,
    date: isoDate(proxMes.year, proxMes.month, 10),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catAluguel,
    recurring_rule_id: ruleAluguelId,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Mensalidade escola',
    amount: 820,
    date: isoDate(proxMes.year, proxMes.month, 15),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accItauId,
    category_id: catEscolaFilhos,
    recurring_rule_id: ruleEscolaId,
    show_in_planning: true,
  })
  addTx({
    kind: 'despesa',
    description: 'Parcela financiamento carro',
    amount: 980,
    date: isoDate(proxMes.year, proxMes.month, 20),
    status: 'a_vencer',
    payment_method: 'boleto',
    account_id: accNubankId,
    category_id: catFinanciamentoCarro,
    recurring_rule_id: ruleCarroId,
    show_in_planning: true,
  })

  return {
    profiles,
    accounts,
    credit_cards,
    card_invoices,
    budget_categories,
    reserves,
    recurring_rules,
    transactions,
    monthly_budget_estimates: [],
  }
}
