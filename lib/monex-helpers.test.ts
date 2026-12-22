import { describe, expect, it } from 'vitest'
import {
  DbAccount,
  DbCardInvoice,
  DbCreditCard,
  DbTransaction,
  adicionarMeses,
  calcularLimiteDisponivelCartao,
  calcularPeriodoFatura,
  calcularResumoFaturaCiclo,
  calcularSaldoMesOrcamento,
  calcularSaldoProjetadoConta,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getUltimoDiaMesISO,
  isParcelaAnteriorCartao,
  isResgateCoberturaFatura,
  montarDataDiaNoMes,
  normalizarMoeda,
  ordenarTransacoesFatura,
  parseValorBR,
  selecionarUltimasComprasCartao,
  selecionarUltimasReceitas,
} from './monex-helpers'

function criarConta(overrides: Partial<DbAccount> = {}): DbAccount {
  return {
    id: 'acc-c6',
    user_id: 'user-1',
    name: 'C6',
    account_type: 'corrente',
    description: null,
    initial_balance: 1000,
    include_in_total: true,
    is_archived: false,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function criarCartao(overrides: Partial<DbCreditCard> = {}): DbCreditCard {
  return {
    id: 'card-c6',
    user_id: 'user-1',
    linked_account_id: 'acc-c6',
    name: 'C6',
    credit_limit: 1000,
    closing_day: 4,
    due_day: 10,
    is_archived: false,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function criarTx(overrides: Partial<DbTransaction> = {}): DbTransaction {
  return {
    id: 'tx-1',
    user_id: 'user-1',
    kind: 'despesa',
    description: 'Teste',
    amount: 0,
    date: '2026-12-02',
    paid_date: null,
    status: 'pago',
    payment_method: 'pix',
    account_id: 'acc-c6',
    destination_account_id: null,
    card_id: null,
    invoice_id: null,
    category_id: null,
    reserve_id: null,
    destination_reserve_id: null,
    recurring_rule_id: null,
    installment_group_id: null,
    installment_number: null,
    installment_total: null,
    third_party_amount: 0,
    third_party_name: null,
    related_transaction_id: null,
    show_in_planning: false,
    notes: null,
    created_at: '2026-12-02T10:00:00Z',
    ...overrides,
  }
}

describe('Monex — Regras de Contas (Saldo Real vs. Projetado)', () => {
  it('mantém saldo inicial quando não há movimentações', () => {
    const conta = criarConta({ initial_balance: 1000 })
    expect(calcularSaldoRealConta(conta, [])).toBe(1000)
    expect(calcularSaldoProjetadoConta(conta, [])).toBe(1000)
  })

  it('despesa pendente (a_vencer) altera apenas o Saldo Projetado, nunca o Saldo Real', () => {
    const conta = criarConta({ initial_balance: 1000 })
    const txs = [
      criarTx({ kind: 'despesa', amount: 1200, status: 'a_vencer', payment_method: 'pix' }),
    ]
    expect(calcularSaldoRealConta(conta, txs)).toBe(1000)
    expect(calcularSaldoProjetadoConta(conta, txs)).toBe(-200)
  })

  it('compra no crédito NÃO altera o saldo da conta bancária (apenas pagamento_fatura altera)', () => {
    const conta = criarConta({ initial_balance: 1000 })
    const txs = [
      criarTx({
        id: 'tx-cred',
        kind: 'despesa',
        amount: 394.9,
        status: 'a_vencer',
        payment_method: 'credito',
        account_id: null,
        card_id: 'card-c6',
      }),
      criarTx({
        id: 'tx-adv',
        kind: 'pagamento_fatura',
        amount: 4.9,
        status: 'pago',
        payment_method: 'transferencia',
        account_id: 'acc-c6',
        card_id: 'card-c6',
        notes: 'adiantamento',
      }),
    ]
    expect(calcularSaldoRealConta(conta, txs)).toBeCloseTo(995.1, 2)
  })

  it('estornar movimentação (pago -> pendente) devolve o dinheiro ao Saldo Real', () => {
    const conta = criarConta({ initial_balance: 500 })
    const txPaga = criarTx({ kind: 'despesa', amount: 25, status: 'pago' })
    expect(calcularSaldoRealConta(conta, [txPaga])).toBe(475)

    const txEstornada = { ...txPaga, status: 'pendente' as const }
    expect(calcularSaldoRealConta(conta, [txEstornada])).toBe(500)
  })

  it('transferência entre contas debita origem e credita destino preservando soma total', () => {
    const c6 = criarConta({ id: 'acc-c6', initial_balance: 1000 })
    const nu = criarConta({ id: 'acc-nu', name: 'Nubank', initial_balance: 500 })
    const txs = [
      criarTx({
        kind: 'transferencia',
        amount: 250,
        status: 'concluida',
        account_id: 'acc-c6',
        destination_account_id: 'acc-nu',
      }),
    ]
    expect(calcularSaldoRealConta(c6, txs)).toBe(750)
    expect(calcularSaldoRealConta(nu, txs)).toBe(750)
  })

  it('reembolso de terceiro recebido entra no Saldo Real da conta', () => {
    const c6 = criarConta({ initial_balance: 995.1 })
    const txs = [
      criarTx({
        kind: 'reembolso_terceiro',
        amount: 25,
        status: 'recebido',
        account_id: 'acc-c6',
      }),
    ]
    expect(calcularSaldoRealConta(c6, txs)).toBeCloseTo(1020.1, 2)
  })

  it('aporte debita conta, resgate credita conta e rendimento NÃO altera conta bancária', () => {
    const nu = criarConta({ id: 'acc-nu', initial_balance: 500 })
    const txs = [
      criarTx({
        id: 't1',
        kind: 'aporte_reserva',
        amount: 300,
        status: 'concluida',
        account_id: 'acc-nu',
        reserve_id: 'res-1',
      }),
      criarTx({
        id: 't2',
        kind: 'resgate_reserva',
        amount: 100,
        status: 'concluida',
        account_id: 'acc-nu',
        reserve_id: 'res-1',
      }),
      criarTx({
        id: 't3',
        kind: 'rendimento_reserva',
        amount: 20,
        status: 'concluida',
        account_id: null,
        reserve_id: 'res-1',
      }),
    ]
    expect(calcularSaldoRealConta(nu, txs)).toBe(300)
    expect(calcularSaldoReserva('res-1', txs)).toBe(220)
  })
})

describe('Monex — Ciclo de Fatura de Cartões (Fechamento e Vencimento)', () => {
  it('compra em 02/12 com fechamento dia 04 cai na fatura de Novembro (fecha 04/12, vence 10/12)', () => {
    expect(calcularPeriodoFatura('2026-12-02', 4)).toEqual({ year: 2026, month: 11 })
    const datas = getDatasFatura(2026, 11, 4, 10)
    expect(datas.aberturaIso).toBe('2026-11-04')
    expect(datas.fechamentoIso).toBe('2026-12-04')
    expect(datas.vencimentoIso).toBe('2026-12-10')
    expect(datas.fechamentoLabel).toBe('04/12')
    expect(datas.vencimentoLabel).toBe('10/12')
  })

  it('compra no próprio dia do fechamento (04/12) já entra na fatura de Dezembro (virada de ano)', () => {
    expect(calcularPeriodoFatura('2026-12-04', 4)).toEqual({ year: 2026, month: 12 })
    const datas = getDatasFatura(2026, 12, 4, 10)
    expect(datas.fechamentoIso).toBe('2027-01-04')
    expect(datas.vencimentoIso).toBe('2027-01-10')
  })

  it('compra em 02/01 com fechamento dia 04 volta para fatura de Dezembro do ano anterior', () => {
    expect(calcularPeriodoFatura('2027-01-02', 4)).toEqual({ year: 2026, month: 12 })
  })

  it('ajusta dias inexistentes (ex.: dia 31 em fevereiro) com segurança', () => {
    expect(montarDataDiaNoMes(2026, 2, 31)).toBe('2026-02-28')
    expect(getUltimoDiaMesISO(2026, 2)).toBe('2026-02-28')
    expect(adicionarMeses(2026, 12, 1)).toEqual({ year: 2027, month: 1 })
    expect(adicionarMeses(2026, 1, -1)).toEqual({ year: 2025, month: 12 })
  })
})

describe('Monex — Resumo de Fatura (Terceiros + Adiantamentos + Estornos + Pagamento)', () => {
  it('calcula exatamente o cenário real: compra 394,90 + terceiro 25,00 + adiantamento 4,90', () => {
    const card = criarCartao({ id: 'card-c6', closing_day: 4, due_day: 10 })
    const invoices: DbCardInvoice[] = [
      {
        id: 'inv-nov',
        user_id: 'user-1',
        card_id: 'card-c6',
        reference_year: 2026,
        reference_month: 11,
        closing_date: '2026-12-04',
        due_date: '2026-12-10',
        status: 'aberta',
        paid_amount: 0,
        paid_at: null,
        paid_from_account_id: null,
        created_at: '2026-12-02T00:00:00Z',
      },
    ]
    const txs: DbTransaction[] = [
      criarTx({
        id: 'tx-1',
        kind: 'despesa',
        amount: 394.9,
        date: '2026-12-02',
        status: 'a_vencer',
        payment_method: 'credito',
        account_id: null,
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        third_party_amount: 25,
        third_party_name: 'Vitor',
      }),
      criarTx({
        id: 'tx-2',
        kind: 'pagamento_fatura',
        amount: 4.9,
        date: '2026-12-02',
        status: 'pago',
        payment_method: 'transferencia',
        account_id: 'acc-c6',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        notes: 'adiantamento',
      }),
    ]

    const resumo = calcularResumoFaturaCiclo({
      card,
      year: 2026,
      month1To12: 11,
      transactions: txs,
      invoices,
    })

    expect(resumo.compras).toBe(394.9)
    expect(resumo.adiantamentos).toBe(4.9)
    expect(resumo.faturaAtual).toBe(390)
    expect(resumo.terceiros).toBe(25)
    expect(resumo.suaParteEstimada).toBe(365)
    expect(resumo.saldoAPagar).toBe(390)
    // Total do usuário no Orçamento Mensal (suaParteEstimada + adiantamentos) = 369,90
    expect(resumo.suaParteEstimada + resumo.adiantamentos).toBeCloseTo(369.9, 2)
  })

  it('pagamento após fechamento zera saldoAPagar mas preserva faturaAtual e suaParteEstimada', () => {
    const card = criarCartao({ id: 'card-c6', closing_day: 4, due_day: 10 })
    const invoices: DbCardInvoice[] = [
      {
        id: 'inv-nov',
        user_id: 'user-1',
        card_id: 'card-c6',
        reference_year: 2026,
        reference_month: 11,
        closing_date: '2026-12-04',
        due_date: '2026-12-10',
        status: 'paga',
        paid_amount: 390,
        paid_at: '2026-12-10',
        paid_from_account_id: 'acc-c6',
        created_at: '2026-12-02T00:00:00Z',
      },
    ]
    const txs: DbTransaction[] = [
      criarTx({
        id: 'tx-compra',
        kind: 'despesa',
        amount: 400,
        date: '2026-11-20',
        payment_method: 'credito',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
      }),
      criarTx({
        id: 'tx-estorno',
        kind: 'credito_fatura',
        amount: 10,
        date: '2026-11-22',
        payment_method: 'credito',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
      }),
      criarTx({
        id: 'tx-pgto',
        kind: 'pagamento_fatura',
        amount: 390,
        date: '2026-12-10',
        payment_method: 'transferencia',
        account_id: 'acc-c6',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        notes: 'pagamento',
      }),
    ]

    const resumo = calcularResumoFaturaCiclo({
      card,
      year: 2026,
      month1To12: 11,
      transactions: txs,
      invoices,
    })

    expect(resumo.faturaAtual).toBe(390)
    expect(resumo.suaParteEstimada).toBe(390)
    expect(resumo.pagamentos).toBe(390)
    expect(resumo.saldoAPagar).toBe(0)
  })

  it('limite disponível desconta TODAS as parcelas de compra parcelada, mas ignora meses futuros de assinatura recorrente', () => {
    const card = criarCartao({ id: 'card-c6', credit_limit: 5000 })
    const hoje = '2026-12-04'

    const txs: DbTransaction[] = [
      // Compra parcelada em 3x de R$ 400 (total R$ 1.200) -> bloqueia os R$ 1.200 inteiros hoje
      criarTx({
        id: 'p1',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 400,
        date: '2026-12-01',
        installment_number: 1,
        installment_total: 3,
      }),
      criarTx({
        id: 'p2',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 400,
        date: '2027-01-01',
        installment_number: 2,
        installment_total: 3,
      }),
      criarTx({
        id: 'p3',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 400,
        date: '2027-02-01',
        installment_number: 3,
        installment_total: 3,
      }),
      // Assinatura recorrente (R$ 50/mês): cobrança já ocorrida em 02/12 entra; futuras (02/01 e 02/02) NÃO entram!
      criarTx({
        id: 'r1',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 50,
        date: '2026-12-02',
        recurring_rule_id: 'rule-netflix',
      }),
      criarTx({
        id: 'r2',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 50,
        date: '2027-01-02',
        recurring_rule_id: 'rule-netflix',
      }),
      criarTx({
        id: 'r3',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        amount: 50,
        date: '2027-02-02',
        recurring_rule_id: 'rule-netflix',
      }),
    ]

    // 5000 - 1200 (parcelado) - 50 (assinatura já cobrada) = 3750 (os R$ 100 futuros da assinatura NÃO descontam!)
    expect(calcularLimiteDisponivelCartao(card, txs, hoje)).toBe(3750)
  })

  it('provisões (ex.: Gasolina, Manut. Carro) abatem Sua parte estimada sem reduzir a fatura total do banco', () => {
    const card = criarCartao({ id: 'card-c6', closing_day: 4, due_day: 10 })
    const invNov: DbCardInvoice = {
      id: 'inv-nov',
      user_id: 'user-1',
      card_id: 'card-c6',
      reference_year: 2026,
      reference_month: 11,
      closing_date: '2026-12-04',
      due_date: '2026-12-10',
      status: 'aberta',
      paid_amount: 0,
      paid_at: null,
      paid_from_account_id: null,
      created_at: '2026-11-04T00:00:00Z',
    }
    const txs: DbTransaction[] = [
      criarTx({
        id: 'c1',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        amount: 1000,
        date: '2026-11-10',
      }),
      criarTx({
        id: 'c2',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        amount: 600,
        date: '2026-11-15',
        provision_amount: 600,
        provision_source_type: 'reserva',
        provision_source_name: 'Gasolina',
      }),
      criarTx({
        id: 'c3',
        kind: 'despesa',
        payment_method: 'credito',
        card_id: 'card-c6',
        invoice_id: 'inv-nov',
        amount: 300,
        date: '2026-11-18',
        third_party_amount: 150,
        third_party_name: 'Vitor',
      }),
    ]

    const resumo = calcularResumoFaturaCiclo({
      card,
      year: 2026,
      month1To12: 11,
      transactions: txs,
      invoices: [invNov],
    })

    // Fatura total do banco continua 1900; Terceiros = 150; Provisões = 600; Sua parte = 1150
    expect(resumo.faturaAtual).toBe(1900)
    expect(resumo.terceiros).toBe(150)
    expect(resumo.provisoes).toBe(600)
    expect(resumo.suaParteEstimada).toBe(1150)
  })

  it('diferencia resgate livre de resgate de cobertura de fatura (não duplica no Orçamento)', () => {
    const resgateLivre = criarTx({
      id: 'rl',
      kind: 'resgate_reserva',
      amount: 500,
      status: 'concluida',
      reserve_id: 'res-mudanca',
    })
    const resgateCobertura = criarTx({
      id: 'rc',
      kind: 'resgate_reserva',
      amount: 600,
      status: 'concluida',
      reserve_id: 'res-gasolina',
      related_transaction_id: 'c2',
      notes: 'cobertura_fatura',
    })

    expect(isResgateCoberturaFatura(resgateLivre)).toBe(false)
    expect(isResgateCoberturaFatura(resgateCobertura)).toBe(true)
  })
})

describe('Monex — Reservas & Fórmula do Orçamento Mensal', () => {
  it('transferência entre reservas move saldo de A para B sem perder valor', () => {
    const txs = [
      criarTx({
        id: 'a1',
        kind: 'aporte_reserva',
        amount: 1000,
        status: 'concluida',
        reserve_id: 'res-a',
      }),
      criarTx({
        id: 't1',
        kind: 'transferencia_reserva',
        amount: 350,
        status: 'concluida',
        reserve_id: 'res-a',
        destination_reserve_id: 'res-b',
      }),
    ]
    expect(calcularSaldoReserva('res-a', txs)).toBe(650)
    expect(calcularSaldoReserva('res-b', txs)).toBe(350)
  })

  it('aplica a fórmula oficial do Orçamento Mensal (sem Completar c/ reserva)', () => {
    // Receitas 5000 - Despesas 3500 - Aportes 400 - Investimentos 200 + Resgates 100 = 1000
    const saldo = calcularSaldoMesOrcamento({
      receitas: 5000,
      despesas: 3500,
      aportesReservas: 400,
      investimentos: 200,
      resgatesReservas: 100,
    })
    expect(saldo).toBe(1000)
  })

  it('aporte previsto (a_vencer) não altera saldo real da conta nem da reserva até ser efetivado', () => {
    const conta = criarConta({ id: 'acc-picpay', initial_balance: 1000 })
    const aportePrevisto = criarTx({
      id: 'ap-prev',
      kind: 'aporte_reserva',
      amount: 300,
      status: 'a_vencer',
      account_id: 'acc-picpay',
      reserve_id: 'res-carro',
    })

    // Antes de efetivar: saldo real intacto, projetado já desconta, reserva ainda zerada
    expect(calcularSaldoRealConta(conta, [aportePrevisto])).toBe(1000)
    expect(calcularSaldoProjetadoConta(conta, [aportePrevisto])).toBe(700)
    expect(calcularSaldoReserva('res-carro', [aportePrevisto])).toBe(0)

    // Após efetivar (status = concluida): debita conta real e soma na reserva
    const aporteEfetivado = { ...aportePrevisto, status: 'concluida' as const }
    expect(calcularSaldoRealConta(conta, [aporteEfetivado])).toBe(700)
    expect(calcularSaldoReserva('res-carro', [aporteEfetivado])).toBe(300)
  })

  it('resgate previsto (a_receber) não altera saldo real até ser efetivado, mas já soma no projetado', () => {
    const conta = criarConta({ id: 'acc-picpay', initial_balance: 500 })
    const saldoInicialReserva = criarTx({
      id: 'ap-base',
      kind: 'aporte_reserva',
      amount: 2000,
      status: 'concluida',
      account_id: null,
      reserve_id: 'res-mudanca',
    })
    const resgatePrevisto = criarTx({
      id: 're-prev',
      kind: 'resgate_reserva',
      amount: 600,
      status: 'a_receber',
      account_id: 'acc-picpay',
      reserve_id: 'res-mudanca',
    })

    // Antes de efetivar
    expect(calcularSaldoRealConta(conta, [saldoInicialReserva, resgatePrevisto])).toBe(500)
    expect(calcularSaldoProjetadoConta(conta, [saldoInicialReserva, resgatePrevisto])).toBe(1100)
    expect(calcularSaldoReserva('res-mudanca', [saldoInicialReserva, resgatePrevisto])).toBe(2000)

    // Após efetivar
    const resgateEfetivado = { ...resgatePrevisto, status: 'concluida' as const }
    expect(calcularSaldoRealConta(conta, [saldoInicialReserva, resgateEfetivado])).toBe(1100)
    expect(calcularSaldoReserva('res-mudanca', [saldoInicialReserva, resgateEfetivado])).toBe(1400)
  })

  it('converte valores monetários BR e formata datas curtas corretamente', () => {
    expect(parseValorBR('R$ 1.234,56')).toBe(1234.56)
    expect(parseValorBR('4,90')).toBe(4.9)
    expect(parseValorBR('0')).toBe(0)
    expect(formatarDataCurtaBR('2026-12-02')).toBe('02/12')
  })

  it('elimina ruído de ponto flutuante e nunca retorna -0 ou "-R$ 0,00" quando a conta zera', () => {
    const conta = criarConta({ id: 'acc-santander', initial_balance: 0 })
    const txs = [
      criarTx({
        id: 'tx-r1',
        kind: 'receita',
        amount: 33.33,
        status: 'recebido',
        account_id: 'acc-santander',
      }),
      criarTx({
        id: 'tx-r2',
        kind: 'receita',
        amount: 66.67,
        status: 'recebido',
        account_id: 'acc-santander',
      }),
      criarTx({
        id: 'tx-p1',
        kind: 'pagamento_fatura',
        amount: 100,
        status: 'pago',
        account_id: 'acc-santander',
      }),
    ]

    const saldo = calcularSaldoRealConta(conta, txs)
    expect(saldo).toBe(0)
    expect(Object.is(saldo, -0)).toBe(false)
    expect(saldo < 0).toBe(false)

    // Mesmo recebendo -0 ou -1e-14 direto, normalizarMoeda e formatarMoedaBR retornam zero positivo
    expect(Object.is(normalizarMoeda(-0), 0)).toBe(true)
    expect(Object.is(normalizarMoeda(-1.4210854715202004e-14), 0)).toBe(true)
    expect(formatarMoedaBR(-1.4210854715202004e-14)).not.toContain('-')
    expect(formatarMoedaBR(-0)).not.toContain('-')
  })

  it('ordena faturas com parcelas 2/N+ no início e compras/recorrentes em ordem crescente (ou invertida)', () => {
    const compraDia05 = criarTx({
      id: 'tx-d05',
      description: 'Padaria',
      payment_method: 'credito',
      date: '2026-12-05',
      installment_number: null,
      installment_total: null,
    })
    const compraDia02 = criarTx({
      id: 'tx-d02',
      description: 'Uber',
      payment_method: 'credito',
      date: '2026-12-02',
      installment_number: 1,
      installment_total: 3,
    })
    const assinaturaDia15 = criarTx({
      id: 'tx-rec',
      description: 'Netflix',
      payment_method: 'credito',
      date: '2026-12-15',
      recurring_rule_id: 'rule-1',
      installment_number: 2,
      installment_total: 24,
    })
    const parcelaAntigaDia18 = criarTx({
      id: 'tx-parc2',
      description: 'Notebook',
      payment_method: 'credito',
      date: '2026-12-18',
      installment_number: 3,
      installment_total: 10,
    })

    expect(isParcelaAnteriorCartao(parcelaAntigaDia18)).toBe(true)
    expect(isParcelaAnteriorCartao(compraDia02)).toBe(false) // 1/3 fica na data real
    expect(isParcelaAnteriorCartao(assinaturaDia15)).toBe(false) // recorrente fica na data real

    // Ordem crescente (padrão extrato do banco): parcela 3/10 primeiro, depois dia 02 -> dia 05 -> dia 15
    const asc = ordenarTransacoesFatura(
      [compraDia05, assinaturaDia15, parcelaAntigaDia18, compraDia02],
      'asc'
    )
    expect(asc.map((t) => t.id)).toEqual(['tx-parc2', 'tx-d02', 'tx-d05', 'tx-rec'])

    // Ordem invertida (desc): dia 15 -> dia 05 -> dia 02 -> parcela no final
    const desc = ordenarTransacoesFatura(
      [compraDia05, assinaturaDia15, parcelaAntigaDia18, compraDia02],
      'desc'
    )
    expect(desc.map((t) => t.id)).toEqual(['tx-rec', 'tx-d05', 'tx-d02', 'tx-parc2'])
  })

  it('seleciona últimas X compras no cartão até hoje (ignorando futuras e deixando parcelas 2/N+ no início do ciclo)', () => {
    const c6 = criarCartao({ id: 'card-c6', name: 'C6', closing_day: 4, due_day: 10 })
    const nubank = criarCartao({ id: 'card-nu', name: 'Nubank', closing_day: 1, due_day: 8 })
    const hoje = '2026-12-22'

    const txs = [
      // Assinatura de AMANHÃ (23/12) -> NÃO deve aparecer!
      criarTx({
        id: 'tx-amanha',
        description: 'Spotify',
        payment_method: 'credito',
        card_id: 'card-c6',
        date: '2026-12-23',
        recurring_rule_id: 'rule-spot',
      }),
      // Compra de HOJE (22/12) no C6
      criarTx({
        id: 'tx-hoje-c6',
        description: 'Almoço',
        payment_method: 'credito',
        card_id: 'card-c6',
        date: '2026-12-22',
      }),
      // Compra de ONTEM (21/12) no Nubank
      criarTx({
        id: 'tx-ontem-nu',
        description: 'Farmácia',
        payment_method: 'credito',
        card_id: 'card-nu',
        date: '2026-12-21',
      }),
      // Compra dia 15/12 no C6
      criarTx({
        id: 'tx-d15-c6',
        description: 'Mercado',
        payment_method: 'credito',
        card_id: 'card-c6',
        date: '2026-12-15',
      }),
      // Parcela antiga 3/10 (mesmo gravada antes no dia 19/12, vale pela abertura da fatura = 04/12!)
      criarTx({
        id: 'tx-parc-c6',
        description: 'Notebook',
        payment_method: 'credito',
        card_id: 'card-c6',
        date: '2026-12-19',
        installment_number: 3,
        installment_total: 10,
      }),
    ]

    // 1. Filtrando só C6 com limite 2 -> traz hoje (22/12) e dia 15 (NÃO traz parcela nem amanhã!)
    const ultimas2C6 = selecionarUltimasComprasCartao({
      transactions: txs,
      cards: [c6, nubank],
      hojeIso: hoje,
      cardId: 'card-c6',
      limit: 2,
    })
    expect(ultimas2C6.map((i) => i.tx.id)).toEqual(['tx-hoje-c6', 'tx-d15-c6'])

    // 2. Com limite 3 no C6 -> agora sim entra a parcela 3/10 (data efetiva 04/12), e continua sem amanhã
    const ultimas3C6 = selecionarUltimasComprasCartao({
      transactions: txs,
      cards: [c6, nubank],
      hojeIso: hoje,
      cardId: 'card-c6',
      limit: 3,
    })
    expect(ultimas3C6.map((i) => i.tx.id)).toEqual(['tx-hoje-c6', 'tx-d15-c6', 'tx-parc-c6'])
    expect(ultimas3C6[2].dataEfetiva).toBe('2026-12-04')

    // 3. Modo geral (cardId = null) -> junta C6 e Nubank em ordem decrescente de hoje para trás
    const ultimasGeral = selecionarUltimasComprasCartao({
      transactions: txs,
      cards: [c6, nubank],
      hojeIso: hoje,
      cardId: null,
      limit: 3,
    })
    expect(ultimasGeral.map((i) => i.tx.id)).toEqual(['tx-hoje-c6', 'tx-ontem-nu', 'tx-d15-c6'])
  })

  it('seleciona últimas X receitas efetivadas até hoje (ignorando a_receber e futuras)', () => {
    const hoje = '2026-12-22'
    const txs = [
      criarTx({
        id: 'rec-futura',
        kind: 'receita',
        description: 'Bônus futuro',
        amount: 500,
        status: 'recebido',
        date: '2026-12-25',
        account_id: 'acc-c6',
      }),
      criarTx({
        id: 'rec-pendente',
        kind: 'receita',
        description: 'Freela a receber',
        amount: 400,
        status: 'a_receber',
        date: '2026-12-20',
        account_id: 'acc-c6',
      }),
      criarTx({
        id: 'rec-hoje',
        kind: 'receita',
        description: 'Freela pago',
        amount: 300,
        status: 'recebido',
        date: '2026-12-22',
        account_id: 'acc-nu',
      }),
      criarTx({
        id: 'rec-reemb',
        kind: 'reembolso_terceiro',
        description: 'Reembolso Vitor',
        amount: 50,
        status: 'recebido',
        date: '2026-12-18',
        account_id: 'acc-c6',
      }),
      criarTx({
        id: 'rec-sal',
        kind: 'receita',
        description: 'Salário',
        amount: 4000,
        status: 'recebido',
        date: '2026-12-05',
        account_id: 'acc-c6',
      }),
      criarTx({
        id: 'desp-ignorar',
        kind: 'despesa',
        description: 'Almoço',
        amount: 40,
        status: 'pago',
        date: '2026-12-22',
        account_id: 'acc-c6',
      }),
    ]

    const todas = selecionarUltimasReceitas({ transactions: txs, hojeIso: hoje, limit: 10 })
    expect(todas.map((t) => t.id)).toEqual(['rec-hoje', 'rec-reemb', 'rec-sal'])

    const soC6 = selecionarUltimasReceitas({
      transactions: txs,
      hojeIso: hoje,
      accountId: 'acc-c6',
      limit: 10,
    })
    expect(soC6.map((t) => t.id)).toEqual(['rec-reemb', 'rec-sal'])
  })
})
