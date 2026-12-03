import { describe, expect, it } from 'vitest'
import { gerarBancoDemoInicial } from './demo-seed'
import { calcularSaldoRealConta, calcularSaldoReserva } from './monex-helpers'

describe('Monex — Conta Demonstrativa Local (Seed Brasileiro)', () => {
  it('gera contas, cartões, faturas, categorias, reservas e transações coerentes para o mês de referência', () => {
    const db = gerarBancoDemoInicial(new Date(2026, 11, 3)) // 03/12/2026

    expect(db.profiles).toHaveLength(1)
    expect(db.profiles[0].preferred_currency).toBe('BRL')
    expect(db.accounts.length).toBeGreaterThanOrEqual(3)
    expect(db.credit_cards.length).toBe(2)
    expect(db.card_invoices.length).toBeGreaterThanOrEqual(4)
    expect(db.reserves.length).toBe(3)
    expect(db.transactions.length).toBeGreaterThan(40)

    // Todos os saldos reais devem ser números finitos e positivos (> R$ 150) no cenário demonstrativo
    for (const conta of db.accounts) {
      const saldo = calcularSaldoRealConta(conta, db.transactions)
      expect(Number.isFinite(saldo)).toBe(true)
      expect(saldo).toBeGreaterThan(150)
    }

    // Todas as reservas devem iniciar com saldo acumulado positivo
    for (const reserva of db.reserves) {
      const saldoRes = calcularSaldoReserva(reserva.id, db.transactions)
      expect(saldoRes).toBeGreaterThan(0)
    }

    // Deve existir pelo menos uma compra compartilhada com reembolso a receber e uma parcelada
    expect(db.transactions.some((t) => t.kind === 'reembolso_terceiro')).toBe(true)
    expect(db.transactions.some((t) => (t.installment_total ?? 0) > 1)).toBe(true)
    expect(db.transactions.some((t) => t.status === 'a_vencer')).toBe(true)
  })
})
