import { describe, expect, it } from 'vitest'
import { DbCardInvoice, DbCreditCard, DbTransaction } from './monex-helpers'
import {
  gerarCsvFaturaExcel,
  gerarTsvFaturaExcel,
  montarRelatorioFaturaCartao,
} from './relatorios-export'

function criarCartao(overrides: Partial<DbCreditCard> = {}): DbCreditCard {
  return {
    id: 'card-c6',
    user_id: 'user-1',
    linked_account_id: 'acc-c6',
    name: 'C6',
    credit_limit: 5000,
    closing_day: 4,
    due_day: 10,
    is_archived: false,
    created_at: '2026-10-01T00:00:00Z',
    ...overrides,
  }
}

function criarTx(overrides: Partial<DbTransaction> = {}): DbTransaction {
  return {
    id: 'tx-1',
    user_id: 'user-1',
    kind: 'despesa',
    description: 'Compra',
    amount: 100,
    date: '2026-12-05',
    paid_date: null,
    status: 'a_vencer',
    payment_method: 'credito',
    account_id: null,
    destination_account_id: null,
    card_id: 'card-c6',
    invoice_id: 'inv-dez',
    category_id: null,
    reserve_id: null,
    destination_reserve_id: null,
    recurring_rule_id: null,
    installment_group_id: null,
    installment_number: null,
    installment_total: null,
    third_party_amount: 0,
    third_party_name: null,
    provision_amount: 0,
    provision_source_type: null,
    provision_source_name: null,
    related_transaction_id: null,
    show_in_planning: false,
    notes: null,
    created_at: '2026-12-05T10:00:00Z',
    ...overrides,
  }
}

describe('Monex — Relatório de Fatura (formato 3 colunas Excel)', () => {
  it('filtra estritamente a fatura do mês, insere abatimentos abaixo da compra e estornos no final batendo com Sua parte estimada', () => {
    const c6 = criarCartao()
    const faturas: DbCardInvoice[] = [
      {
        id: 'inv-nov',
        user_id: 'user-1',
        card_id: 'card-c6',
        reference_year: 2026,
        reference_month: 11,
        closing_date: '2026-12-04',
        due_date: '2026-12-10',
        status: 'fechada',
        paid_amount: 0,
        paid_at: null,
        paid_from_account_id: null,
        created_at: '2026-11-01T00:00:00Z',
      },
      {
        id: 'inv-dez',
        user_id: 'user-1',
        card_id: 'card-c6',
        reference_year: 2026,
        reference_month: 12,
        closing_date: '2027-01-04',
        due_date: '2027-01-10',
        status: 'aberta',
        paid_amount: 0,
        paid_at: null,
        paid_from_account_id: null,
        created_at: '2026-12-01T00:00:00Z',
      },
    ]

    const txs: DbTransaction[] = [
      // Compra do mês anterior (02/12 ainda pertencia à fatura de Novembro!) -> NÃO pode vazar em Dezembro
      criarTx({
        id: 'tx-nov-vazando',
        description: 'Compra de Novembro',
        amount: 999,
        date: '2026-12-02',
        invoice_id: 'inv-nov',
      }),
      // Parcela 04/07 (deve ir para o topo!) + provisão pendente
      criarTx({
        id: 'tx-tablet',
        description: 'Tablet Casas Bahia',
        amount: 458.27,
        date: '2026-12-04',
        installment_number: 4,
        installment_total: 7,
        provision_amount: 458.27,
        provision_source_type: 'reserva',
        provision_source_name: 'Carro',
      }),
      // Compra normal dia 10 + parte de terceiro já recebida
      criarTx({
        id: 'tx-jantar',
        description: 'Jantar',
        amount: 200,
        date: '2026-12-10',
        third_party_amount: 80,
        third_party_name: 'Vitor',
      }),
      criarTx({
        id: 'tx-reemb-vitor',
        kind: 'reembolso_terceiro',
        payment_method: 'pix',
        description: 'Reembolso Vitor • Jantar',
        amount: 80,
        date: '2027-01-10',
        paid_date: '2026-12-15',
        status: 'recebido',
        related_transaction_id: 'tx-jantar',
      }),
      // Estorno na fatura (deve aparecer no final com valor negativo)
      criarTx({
        id: 'tx-estorno',
        kind: 'credito_fatura',
        description: 'Estorno loja',
        amount: 30,
        date: '2026-12-18',
      }),
    ]

    const rel = montarRelatorioFaturaCartao({
      card: c6,
      year: 2026,
      month1To12: 12,
      transactions: txs,
      invoices: faturas,
    })

    // 1. Não vazou compra de Novembro
    expect(rel.linhas.some((l) => l.descricaoColuna.includes('Novembro'))).toBe(false)

    // 2. Ordem exata: Parcela (04/07) -> Abater reserva Carro -> Jantar -> Receber de Vitor -> Estorno no final
    expect(rel.linhas.map((l) => l.descricaoColuna)).toEqual([
      'Tablet Casas Bahia (04/07)',
      'Abater com reserva Carro',
      'Jantar',
      'Receber de Vitor',
      'Estorno / Crédito • Estorno loja',
    ])

    // 3. Datas / status das linhas de abatimento
    expect(rel.linhas[1].dataColuna).toBe('A enviar')
    expect(rel.linhas[1].valorNumerico).toBe(-458.27)
    expect(rel.linhas[3].dataColuna).toBe('Recebido 15/12')
    expect(rel.linhas[3].valorNumerico).toBe(-80)
    expect(rel.linhas[4].valorNumerico).toBe(-30)

    // 4. Soma da coluna Valor bate EXATAMENTE com Sua parte estimada (458.27 - 458.27 + 200 - 80 - 30 = 90)
    expect(rel.somaColunaValor).toBe(90)
    expect(rel.suaParteEstimada).toBe(90)

    // 5. TSV e CSV em padrão PT-BR
    const tsv = gerarTsvFaturaExcel(rel.linhas, false)
    expect(tsv).toContain('04/12/2026\tTablet Casas Bahia (04/07)\t458,27')
    expect(tsv).toContain('A enviar\tAbater com reserva Carro\t-458,27')

    const csv = gerarCsvFaturaExcel(rel.linhas)
    expect(csv.startsWith('\uFEFFData;Descrição;Valor')).toBe(true)
    expect(csv).toContain('Recebido 15/12;Receber de Vitor;-80,00')
  })
})
