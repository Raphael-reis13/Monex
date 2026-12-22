'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { useRouter, usePathname } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { disableDemoMode, isDemoMode, resetDemoData } from '@/lib/demo-store'
import { sincronizarRecorrenciasContinuas } from '@/lib/recurring-sync'
import ModalPerfil from '@/app/components/ModalPerfil'
import ModalNovaMovimentacao from '@/app/components/ModalNovaMovimentacao'
import {
  LayoutDashboard,
  ArrowLeftRight,
  Wallet,
  CreditCard,
  Calendar,
  Target,
  PieChart,
  LogOut,
  Settings,
  Plus,
  LayoutGrid,
  X,
  RotateCcw,
  Sparkles,
  CalendarClock,
} from 'lucide-react'

function extrairIniciais(nome: string, email: string): string {
  const limpo = nome.trim()
  if (limpo) {
    const partes = limpo.split(/\s+/).filter(Boolean)
    if (partes.length >= 2) {
      return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase()
    }
    return limpo.slice(0, 2).toUpperCase()
  }
  return (email.trim()[0] || 'U').toUpperCase()
}

const FAB_STORAGE_KEY = 'monex_fab_pos_v1'
const FAB_SIZE = 48
const FAB_MARGIN = 12

function clampFabPosition(x: number, y: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y }
  const maxX = Math.max(FAB_MARGIN, window.innerWidth - FAB_SIZE - FAB_MARGIN)
  const maxY = Math.max(FAB_MARGIN, window.innerHeight - FAB_SIZE - FAB_MARGIN)
  return {
    x: Math.min(Math.max(FAB_MARGIN, x), maxX),
    y: Math.min(Math.max(FAB_MARGIN, y), maxY),
  }
}

export default function Sidebar() {
  const [userId, setUserId] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string>('Carregando...')
  const [userFullName, setUserFullName] = useState<string>('')
  const [modoDemo, setModoDemo] = useState(false)
  const [modalPerfilAberto, setModalPerfilAberto] = useState(false)
  const [modalNovoAberto, setModalNovoAberto] = useState(false)
  const [menuMobileAberto, setMenuMobileAberto] = useState(false)
  const [fabPos, setFabPos] = useState<{ x: number; y: number } | null>(null)
  const [arrastandoFab, setArrastandoFab] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const router = useRouter()
  const pathname = usePathname()

  // Carrega posição salva do botão flutuante "+" no desktop e mantém dentro da janela ao redimensionar
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(FAB_STORAGE_KEY)
        if (raw) {
          const parsed = JSON.parse(raw) as { x?: number; y?: number }
          if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            setFabPos(clampFabPosition(parsed.x, parsed.y))
          }
        }
      } catch {}
    }, 0)

    const handleResize = () => {
      setFabPos((prev) => (prev ? clampFabPosition(prev.x, prev.y) : null))
    }
    window.addEventListener('resize', handleResize)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', handleResize)
    }
  }, [])

  const handleFabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleFabPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) > 5) {
      drag.moved = true
      setArrastandoFab(true)
    }
    if (drag.moved) {
      setFabPos(clampFabPosition(drag.originX + dx, drag.originY + dy))
    }
  }

  const handleFabPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    if (drag.moved) {
      setArrastandoFab(false)
      const dx = e.clientX - drag.startX
      const dy = e.clientY - drag.startY
      const finalPos = clampFabPosition(drag.originX + dx, drag.originY + dy)
      setFabPos(finalPos)
      try {
        window.localStorage.setItem(FAB_STORAGE_KEY, JSON.stringify(finalPos))
      } catch {}
    } else {
      setModalNovoAberto(true)
    }
  }

  useEffect(() => {
    let ativo = true
    const initTimer = window.setTimeout(() => {
      if (!ativo) return
      setModoDemo(isDemoMode())
      if (!supabase) {
        setUserEmail('Supabase não configurado')
      }
    }, 0)

    if (!supabase) {
      return () => {
        ativo = false
        window.clearTimeout(initTimer)
      }
    }

    const carregarNomePerfil = async (uid: string, fallbackName: string) => {
      try {
        const { data, error } = await supabase!
          .from('profiles')
          .select('full_name')
          .eq('id', uid)
          .maybeSingle()

        if (!ativo) return
        if (!error && data?.full_name) {
          setUserFullName(data.full_name)
        } else {
          setUserFullName(fallbackName)
        }
      } catch {
        if (ativo) setUserFullName(fallbackName)
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!ativo) return
      if (!session) {
        router.replace('/login')
        return
      }
      setUserId(session.user.id)
      setUserEmail(session.user.email ?? 'Usuário')
      const metaName =
        typeof session.user.user_metadata?.full_name === 'string'
          ? session.user.user_metadata.full_name
          : ''
      void carregarNomePerfil(session.user.id, metaName)
      // Mantém a janela deslizante de 24 meses para recorrências/assinaturas contínuas
      if (!isDemoMode()) {
        void sincronizarRecorrenciasContinuas(session.user.id)
      }
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!ativo) return
      if (!session) {
        router.replace('/login')
      } else {
        setUserId(session.user.id)
        setUserEmail(session.user.email ?? 'Usuário')
        const metaName =
          typeof session.user.user_metadata?.full_name === 'string'
            ? session.user.user_metadata.full_name
            : ''
        void carregarNomePerfil(session.user.id, metaName)
      }
    })

    return () => {
      ativo = false
      window.clearTimeout(initTimer)
      subscription.unsubscribe()
    }
  }, [router])

  const handleLogout = async () => {
    if (isDemoMode()) {
      disableDemoMode()
      router.replace('/login')
      return
    }
    if (supabase) {
      await supabase.auth.signOut()
    }
    router.replace('/login')
  }

  const handleReiniciarDemo = () => {
    resetDemoData()
    window.location.reload()
  }

  const menuItems = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Movimentações', href: '/movimentacoes', icon: ArrowLeftRight },
    { name: 'Contas', href: '/contas', icon: Wallet },
    { name: 'Cartões', href: '/cartoes', icon: CreditCard },
    { name: 'Orçamento Mensal', href: '/orcamento', icon: Calendar },
    { name: 'Reservas & Metas', href: '/reservas', icon: Target },
    { name: 'Planejamento', href: '/planejamento', icon: CalendarClock },
    { name: 'Relatórios', href: '/relatorios', icon: PieChart },
  ]

  const maisItensMobile = [
    { name: 'Contas', href: '/contas', icon: Wallet },
    { name: 'Orçamento', href: '/orcamento', icon: Calendar },
    { name: 'Reservas', href: '/reservas', icon: Target },
    { name: 'Planejamento', href: '/planejamento', icon: CalendarClock },
    { name: 'Relatórios', href: '/relatorios', icon: PieChart },
  ]

  const iniciais = extrairIniciais(userFullName, userEmail)
  const estaNoMenuMais = maisItensMobile.some((item) => item.href === pathname)

  return (
    <>
      {/* =====================================================================
          HEADER SUPERIOR MOBILE (< lg) — estilo app financeiro moderno
         ===================================================================== */}
      <header className="lg:hidden sticky top-0 z-30 bg-[#0b0f19]/95 backdrop-blur-md border-b border-gray-800/80 px-4 py-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <a href="/dashboard" className="flex items-center gap-2">
            <Image
              src="/monex-mark.svg"
              alt="Monex"
              width={28}
              height={26}
              priority
              className="shrink-0"
            />
            <span className="text-lg font-bold tracking-wider text-white">MONEX</span>
          </a>
          {modoDemo && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
              <Sparkles className="w-2.5 h-2.5" /> DEMO
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {modoDemo && (
            <button
              type="button"
              onClick={handleReiniciarDemo}
              title="Reiniciar dados da demonstração"
              className="px-2.5 py-1.5 rounded-xl bg-gray-800/70 hover:bg-gray-800 text-[11px] font-medium text-gray-300 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setModalPerfilAberto(true)}
            title="Abrir meu perfil"
            className="w-9 h-9 rounded-full bg-blue-600/20 border border-blue-500/35 text-blue-400 font-bold text-xs flex items-center justify-center cursor-pointer"
          >
            {iniciais}
          </button>
        </div>
      </header>

      {/* =====================================================================
          SIDEBAR FLUTUANTE DESKTOP (lg+) — preservada intacta
         ===================================================================== */}
      <aside className="hidden lg:flex w-64 bg-[#111827] border border-gray-800/80 rounded-3xl m-4 flex-col justify-between p-6 shadow-2xl shrink-0">
        <div>
          <a href="/dashboard" className="mb-6 flex items-center gap-3 group">
            <Image
              src="/monex-mark.svg"
              alt="Logo Monex"
              width={36}
              height={33}
              priority
              className="shrink-0 transition-transform group-hover:scale-105"
            />
            <div>
              <h2 className="text-xl font-bold tracking-wider text-white leading-tight">MONEX</h2>
              <p className="text-xs text-gray-500 mt-0.5">Finanças pessoais</p>
            </div>
          </a>

          {modoDemo && (
            <div className="mb-5 bg-emerald-500/10 border border-emerald-500/25 rounded-2xl p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                Modo Demonstração
              </div>
              <p className="text-[11px] text-gray-400 leading-snug">
                Dados fictícios locais no navegador. Teste tudo livremente!
              </p>
              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={handleReiniciarDemo}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-[#0b0f19] hover:bg-gray-800 border border-gray-700/80 text-[11px] text-gray-200 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3 h-3" /> Reiniciar
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-[11px] font-medium text-emerald-200 cursor-pointer transition-colors"
                >
                  Criar conta
                </button>
              </div>
            </div>
          )}

          <nav className="space-y-1.5">
            {menuItems.map((item) => {
              const Icon = item.icon
              const isActive = pathname === item.href
              return (
                <a
                  key={item.name}
                  href={item.href}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-blue-600/15 text-blue-400'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800/40'
                  }`}
                >
                  <Icon className="w-4 h-4" /> {item.name}
                </a>
              )
            })}
          </nav>
        </div>

        <div className="border-t border-gray-800 pt-3.5 space-y-2">
          <button
            type="button"
            onClick={() => setModalPerfilAberto(true)}
            title="Abrir configurações do perfil"
            className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-xl bg-blue-600/20 border border-blue-500/30 text-blue-400 font-bold text-xs flex items-center justify-center shrink-0">
              {iniciais}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-white truncate">
                {userFullName.trim() || 'Meu perfil'}
              </p>
              <p className="text-[11px] text-gray-400 truncate" title={userEmail}>
                {userEmail}
              </p>
            </div>
            <Settings className="w-3.5 h-3.5 text-gray-500 group-hover:text-gray-300 shrink-0 transition-colors" />
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-red-400 hover:bg-red-500/10 text-sm transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> {modoDemo ? 'Sair da Demo' : 'Sair da Conta'}
          </button>
        </div>
      </aside>

      {/* =====================================================================
          BOTTOM NAVIGATION BAR MOBILE (< lg) — estilo Mobills com "+" central
         ===================================================================== */}
      <nav
        aria-label="Navegação principal mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#111827]/95 backdrop-blur-md border-t border-gray-800/90 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="max-w-md mx-auto grid grid-cols-5 items-end">
          <a
            href="/dashboard"
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition-colors ${
              pathname === '/dashboard' ? 'text-blue-400' : 'text-gray-400'
            }`}
          >
            <LayoutDashboard className="w-5 h-5" />
            <span>Início</span>
          </a>

          <a
            href="/movimentacoes"
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition-colors ${
              pathname === '/movimentacoes' ? 'text-blue-400' : 'text-gray-400'
            }`}
          >
            <ArrowLeftRight className="w-5 h-5" />
            <span>Extrato</span>
          </a>

          {/* Botão "+" central elevado estilo Mobills */}
          <div className="flex flex-col items-center justify-center">
            <button
              type="button"
              onClick={() => setModalNovoAberto(true)}
              aria-label="Nova movimentação"
              className="-mt-6 w-13 h-13 rounded-full bg-blue-600 hover:bg-blue-500 active:scale-95 text-white shadow-lg shadow-blue-600/40 ring-4 ring-[#0b0f19] flex items-center justify-center transition-all cursor-pointer"
            >
              <Plus className="w-6 h-6 stroke-[2.5]" />
            </button>
          </div>

          <a
            href="/cartoes"
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition-colors ${
              pathname === '/cartoes' ? 'text-blue-400' : 'text-gray-400'
            }`}
          >
            <CreditCard className="w-5 h-5" />
            <span>Cartões</span>
          </a>

          <button
            type="button"
            onClick={() => setMenuMobileAberto(true)}
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] font-medium transition-colors cursor-pointer ${
              estaNoMenuMais || menuMobileAberto ? 'text-blue-400' : 'text-gray-400'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span>Mais</span>
          </button>
        </div>
      </nav>

      {/* =====================================================================
          BOTTOM SHEET "MAIS" NO MOBILE (< lg)
         ===================================================================== */}
      {menuMobileAberto && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end"
          onClick={() => setMenuMobileAberto(false)}
        >
          <div
            className="w-full bg-[#111827] border-t border-gray-800 rounded-t-3xl p-5 pb-8 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-gray-700 mx-auto" />

            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Menu Monex</h3>
                <p className="text-[11px] text-gray-400 truncate max-w-[230px]">
                  {userFullName.trim() || userEmail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuMobileAberto(false)}
                className="p-2 rounded-xl text-gray-400 hover:text-white bg-gray-800/60 cursor-pointer"
                aria-label="Fechar menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modoDemo && (
              <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-2xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Modo Demonstração
                  </p>
                  <p className="text-[11px] text-gray-400">Dados fictícios salvos só nesta aba.</p>
                </div>
                <button
                  type="button"
                  onClick={handleReiniciarDemo}
                  className="px-3 py-1.5 rounded-xl bg-[#0b0f19] border border-gray-700 text-xs text-gray-200 shrink-0 cursor-pointer"
                >
                  Reiniciar
                </button>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5">
              {maisItensMobile.map((item) => {
                const Icon = item.icon
                const isActive = pathname === item.href
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuMobileAberto(false)}
                    className={`flex flex-col items-center justify-center gap-1.5 p-3.5 rounded-2xl border text-center transition-colors ${
                      isActive
                        ? 'bg-blue-600/15 border-blue-500/35 text-blue-300'
                        : 'bg-[#0b0f19] border-gray-800 text-gray-300 hover:border-gray-700'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px] font-medium">{item.name}</span>
                  </a>
                )
              })}

              <button
                type="button"
                onClick={() => {
                  setMenuMobileAberto(false)
                  setModalPerfilAberto(true)
                }}
                className="flex flex-col items-center justify-center gap-1.5 p-3.5 rounded-2xl border bg-[#0b0f19] border-gray-800 text-gray-300 hover:border-gray-700 cursor-pointer"
              >
                <Settings className="w-5 h-5" />
                <span className="text-[11px] font-medium">Perfil</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full py-2.5 rounded-xl bg-red-500/10 border border-red-500/25 text-red-400 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" /> {modoDemo ? 'Sair da Demo e Criar Conta' : 'Sair da Conta'}
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          BOTÃO FLUTUANTE ARRASTÁVEL "+" NO DESKTOP (lg+) — Nova Movimentação global
         ===================================================================== */}
      <button
        type="button"
        onPointerDown={handleFabPointerDown}
        onPointerMove={handleFabPointerMove}
        onPointerUp={handleFabPointerUp}
        onPointerCancel={() => {
          dragRef.current = null
          setArrastandoFab(false)
        }}
        style={
          fabPos
            ? { left: `${fabPos.x}px`, top: `${fabPos.y}px` }
            : { right: '24px', bottom: '24px' }
        }
        aria-label="Nova movimentação (clique ou arraste para mover)"
        title="Nova movimentação • clique para lançar ou arraste para reposicionar"
        className={`hidden lg:flex fixed z-40 w-12 h-12 rounded-full bg-blue-600 hover:bg-blue-500 text-white shadow-xl shadow-blue-600/35 ring-2 ring-blue-400/30 items-center justify-center select-none touch-none transition-colors ${
          arrastandoFab ? 'cursor-grabbing scale-105 shadow-2xl' : 'cursor-grab active:scale-95'
        }`}
      >
        <Plus className="w-6 h-6 stroke-[2.5] pointer-events-none" />
      </button>

      {/* Modais globais */}
      <ModalPerfil
        open={modalPerfilAberto}
        userId={userId}
        userEmail={userEmail}
        initialFullName={userFullName}
        onClose={() => setModalPerfilAberto(false)}
        onProfileUpdated={(novoNome) => setUserFullName(novoNome)}
      />

      <ModalNovaMovimentacao
        isOpen={modalNovoAberto}
        onClose={() => setModalNovoAberto(false)}
        onSuccess={(msg) => {
          setModalNovoAberto(false)
          window.dispatchEvent(
            new CustomEvent('monex:data-updated', {
              detail: { message: msg || 'Movimentação registrada com sucesso!' },
            })
          )
        }}
      />
    </>
  )
}
