import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllTransactions } from './fetch-all-transactions'

describe('Monex — Paginação automática de transações (> 1.000 linhas no Supabase)', () => {
  it('busca todas as linhas em múltiplos lotes de 1.000 sem cortar registros', async () => {
    const totalRegistros = 2350
    const bancoFicticio = Array.from({ length: totalRegistros }, (_, idx) => ({
      id: `tx-${String(idx + 1).padStart(4, '0')}`,
      date: '2026-12-01',
      amount: 10,
    }))

    let chamadasRange = 0
    const fakeClient = {
      from() {
        const builder = {
          select() {
            return builder
          },
          in() {
            return builder
          },
          order() {
            return builder
          },
          async range(from: number, to: number) {
            chamadasRange += 1
            return {
              data: bancoFicticio.slice(from, to + 1),
              error: null,
            }
          },
        }
        return builder
      },
    } as unknown as SupabaseClient

    const res = await fetchAllTransactions<{ id: string }>(fakeClient)
    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(totalRegistros)
    expect(res.data[0].id).toBe('tx-0001')
    expect(res.data[totalRegistros - 1].id).toBe('tx-2350')
    expect(chamadasRange).toBe(3) // 0..999, 1000..1999, 2000..2999
  })
})
