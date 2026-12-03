import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { demoSupabaseClient, isDemoMode } from '@/lib/demo-store'

// As credenciais ficam exclusivamente no arquivo .env.local (ignorado pelo Git)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

const realSupabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null

/**
 * Proxy transparente:
 * - Quando o visitante ativa a Conta Demonstrativa (100% local em sessionStorage),
 *   todas as chamadas de leitura/escrita/auth são atendidas localmente sem tocar no Supabase real.
 * - Fora do modo demonstração, delega 100% para o cliente oficial do Supabase.
 */
const proxyClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const activeClient = isDemoMode()
      ? (demoSupabaseClient as unknown as SupabaseClient)
      : realSupabase

    if (!activeClient) {
      if (prop === 'auth') {
        return demoSupabaseClient.auth
      }
      return undefined
    }

    const value = Reflect.get(activeClient, prop, activeClient)
    return typeof value === 'function' ? value.bind(activeClient) : value
  },
})

export const supabase: SupabaseClient | null = proxyClient
