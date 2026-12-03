'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

export default function HomePage() {
  const router = useRouter()

  useEffect(() => {
    if (!supabase) {
      router.replace('/login')
      return
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      router.replace(session ? '/dashboard' : '/login')
    })
  }, [router])

  return (
    <div className="min-h-screen bg-[#0b0f19] text-gray-400 flex items-center justify-center text-xs">
      Carregando Monex...
    </div>
  )
}
