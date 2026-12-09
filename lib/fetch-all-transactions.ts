import type { SupabaseClient } from '@supabase/supabase-js'
import type { DbTransaction } from './monex-helpers'

const SUPABASE_PAGE_SIZE = 1000

/**
 * Busca TODAS as transações do usuário paginando automaticamente em lotes de 1.000
 * com `.range(from, to)` — evitando o corte silencioso padrão de 1.000 linhas do PostgREST/Supabase.
 *
 * Usa ordenação determinística (finalizando por `id`) para nunca pular nem duplicar linhas
 * entre páginas mesmo quando há registros na mesma data.
 */
export async function fetchAllTransactions<T = DbTransaction>(
  client: SupabaseClient,
  options?: {
    select?: string
    orderBy?: Array<{ column: string; ascending: boolean }>
    inFilter?: { column: string; values: string[] }
  }
): Promise<{ data: T[]; error: { message: string } | null }> {
  const selectCols = options?.select ?? '*'
  const orderList =
    options?.orderBy && options.orderBy.length > 0
      ? options.orderBy
      : [{ column: 'date', ascending: true }]

  const todos: T[] = []
  let offset = 0

  while (true) {
    let query = client.from('transactions').select(selectCols)

    if (options?.inFilter) {
      if (options.inFilter.values.length === 0) {
        return { data: [], error: null }
      }
      query = query.in(options.inFilter.column, options.inFilter.values)
    }

    for (const ord of orderList) {
      query = query.order(ord.column, { ascending: ord.ascending })
    }
    // Desempate determinístico por `id` para paginação estável
    if (!orderList.some((o) => o.column === 'id')) {
      query = query.order('id', { ascending: true })
    }

    const { data, error } = await query.range(offset, offset + SUPABASE_PAGE_SIZE - 1)

    if (error) {
      return { data: [], error: { message: error.message } }
    }

    const lote = (data as unknown as T[]) ?? []
    todos.push(...lote)

    if (lote.length < SUPABASE_PAGE_SIZE) {
      break
    }

    offset += SUPABASE_PAGE_SIZE
  }

  return { data: todos, error: null }
}
