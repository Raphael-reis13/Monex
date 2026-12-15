import { createClient, SupabaseClient } from '@supabase/supabase-js'

/**
 * Cliente Supabase privilegiado (service_role) exclusivo para rotas de servidor
 * (ex.: webhook oficial do WhatsApp). NUNCA importe este arquivo em Client Components.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !serviceKey) {
    return null
  }

  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}
