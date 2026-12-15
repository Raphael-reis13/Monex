'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Sidebar from '@/app/components/Sidebar'
import SeletorMesAno from '@/app/components/SeletorMesAno'
import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbReserve,
  DbTransaction,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarDataCurtaBR,
  getHojeISO,
  getImpactoTransacaoNaReserva,
  isResgateCoberturaFatura,
  isStatusEfetivado,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  Archive,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Layers,
  MoreVertical,
  Plus,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react'

const RESERVAS_POR_PAGINA = 4

function formatarMoeda(valor: number, comCentavos = true): string {
  return valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: comCentavos ? 2 : 0,
    maximumFractionDigits: comCentavos ? 2 : 0,
  })
}

function formatarMoedaCompacta(valor: number): string {
  const temCentavos = Math.abs(valor % 1) > 0.001
  return formatarMoeda(valor, temCentavos)
}

function getEstiloProgresso(percentual: number): {
  barClass: string
  textClass: string
} {
  if (percentual < 25) {
    return {
      barClass: 'bg-gradient-to-r from-red-500 to-orange-500',
      textClass: 'text-orange-400',
    }
  }
  if (percentual < 45) {
    return {
      barClass: 'bg-gradient-to-r from-orange-500 via-amber-400 to-yellow-400',
      textClass: 'text-amber-400',
    }
  }
  if (percentual < 65) {
    return {
      barClass: 'bg-gradient-to-r from-sky-500 to-blue-500',
      textClass: 'text-blue-400',
    }
  }
  if (percentual < 80) {
    return {
      barClass: 'bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400',
      textClass: 'text-teal-400',
    }
  }
  return {
    barClass: 'bg-gradient-to-r from-emerald-500 to-green-400',
    textClass: 'text-emerald-400',
  }
}

interface ItemHistoricoReserva {
  key: string
  txId: string
  reservaId: string
  data: string
  dataIso: string
  createdAt: string
  movimento: string
  origemDestino: string
  tipo: 'Aporte' | 'Resgate' | 'Transferência' | 'Rendimento' | 'Saldo inicial'
  valor: number
  saldoApos: number | null
  efetivado: boolean
  ehCoberturaFatura?: boolean
}

type FiltroPeriodoReserva = '30d' | '60d' | '90d' | 'mes' | 'todos'

function subtrairDiasIso(hojeIso: string, dias: number): string {
  if (!hojeIso) return ''
  const [y, m, d] = hojeIso.split('-').map(Number)
  const dt = new Date(y, m - 1, d - dias)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`
}

export default function ReservasPage() {
  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [hojeIso, setHojeIso] = useState('')
  const [mesSelecionado, setMesSelecionado] = useState(0) // 0..11
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [periodoInicializado, setPeriodoInicializado] = useState(false)
  const [filtroPeriodo, setFiltroPeriodo] = useState<FiltroPeriodoReserva>('30d')
  const [incluirPrevistosHist, setIncluirPrevistosHist] = useState(false)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [reservas, setReservas] = useState<DbReserve[]>([])
  const [contas, setContas] = useState<DbAccount[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])

  // null = "Todos"
  const [reservaSelecionadaId, setReservaSelecionadaId] = useState<string | null>(null)
  const [paginaAtual, setPaginaAtual] = useState(1)
  const [menuReservaAbertoId, setMenuReservaAbertoId] = useState<string | null>(null)

  // MODAL 1: Nova Reserva
  const [isModalNovaOpen, setIsModalNovaOpen] = useState(false)
  const [novaNome, setNovaNome] = useState('')
  const [novoSaldoInicial, setNovoSaldoInicial] = useState('')
  const [debitarSaldoDaConta, setDebitarSaldoDaConta] = useState(false)
  const [novaTemMeta, setNovaTemMeta] = useState(true)
  const [novaMetaValor, setNovaMetaValor] = useState('')
  const [novaContaId, setNovaContaId] = useState('')
  const [isNovaContaOpen, setIsNovaContaOpen] = useState(false)

  // MODAL 2: Fazer Aporte / Registrar Rendimento
  const [isModalAporteOpen, setIsModalAporteOpen] = useState(false)
  const [aporteTipo, setAporteTipo] = useState<'aporte' | 'rendimento'>('aporte')
  const [aporteContaOrigemId, setAporteContaOrigemId] = useState('')
  const [aporteReservaDestinoId, setAporteReservaDestinoId] = useState('')
  const [aporteValor, setAporteValor] = useState('')
  const [aporteData, setAporteData] = useState('')
  const [aporteDescricao, setAporteDescricao] = useState('Aporte mensal')
  const [isAporteOrigemOpen, setIsAporteOrigemOpen] = useState(false)
  const [isAporteDestinoOpen, setIsAporteDestinoOpen] = useState(false)

  // MODAL 3: Retirar / Transferir
  const [isModalRetirarOpen, setIsModalRetirarOpen] = useState(false)
  const [retirarTipo, setRetirarTipo] = useState<'resgate' | 'transferencia'>('resgate')
  const [retirarOrigemId, setRetirarOrigemId] = useState('')
  const [retirarDestinoId, setRetirarDestinoId] = useState('') // account_id, reserve_id ou '__INVESTIMENTOS__'
  const [retirarValor, setRetirarValor] = useState('')
  const [retirarData, setRetirarData] = useState('')
  const [retirarDescricao, setRetirarDescricao] = useState('Complementar despesas do mês')
  const [isRetirarOrigemOpen, setIsRetirarOrigemOpen] = useState(false)
  const [isRetirarDestinoOpen, setIsRetirarDestinoOpen] = useState(false)

  // MODAL 4: Editar Reserva
  const [reservaParaEditar, setReservaParaEditar] = useState<DbReserve | null>(null)
  const [editNome, setEditNome] = useState('')
  const [editTemMeta, setEditTemMeta] = useState(true)
  const [editMetaValor, setEditMetaValor] = useState('')
  const [editContaId, setEditContaId] = useState('')
  const [isEditContaOpen, setIsEditContaOpen] = useState(false)

  // MODAL 5: Arquivar / Excluir Reserva
  const [reservaParaRemover, setReservaParaRemover] = useState<{
    reserva: DbReserve
    temVinculos: boolean
    qtdVinculos: number
  } | null>(null)

  const menuReservaRef = useRef<HTMLDivElement>(null)
  const novaContaRef = useRef<HTMLDivElement>(null)
  const editContaRef = useRef<HTMLDivElement>(null)
  const aporteOrigemRef = useRef<HTMLDivElement>(null)
  const aporteDestinoRef = useRef<HTMLDivElement>(null)
  const retirarOrigemRef = useRef<HTMLDivElement>(null)
  const retirarDestinoRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const iso = getHojeISO()
    const [y, m] = iso.split('-').map(Number)
    setHojeIso(iso)
    setAnoSelecionado(y)
    setMesSelecionado(m - 1)
    setPeriodoInicializado(true)
    setAporteData(iso)
    setRetirarData(iso)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (menuReservaRef.current && !menuReservaRef.current.contains(target)) {
        setMenuReservaAbertoId(null)
      }
      if (novaContaRef.current && !novaContaRef.current.contains(target)) {
        setIsNovaContaOpen(false)
      }
      if (editContaRef.current && !editContaRef.current.contains(target)) {
        setIsEditContaOpen(false)
      }
      if (aporteOrigemRef.current && !aporteOrigemRef.current.contains(target)) {
        setIsAporteOrigemOpen(false)
      }
      if (aporteDestinoRef.current && !aporteDestinoRef.current.contains(target)) {
        setIsAporteDestinoOpen(false)
      }
      if (retirarOrigemRef.current && !retirarOrigemRef.current.contains(target)) {
        setIsRetirarOrigemOpen(false)
      }
      if (retirarDestinoRef.current && !retirarDestinoRef.current.contains(target)) {
        setIsRetirarDestinoOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const mostrarFeedback = (msg: string) => {
    setFeedbackToast(msg)
    window.setTimeout(() => {
      setFeedbackToast((curr) => (curr === msg ? null : curr))
    }, 3400)
  }

  const carregarDados = useCallback(async () => {
    if (!supabase) {
      setErroGeral('Supabase não configurado no .env.local.')
      setLoading(false)
      return
    }
    setErroGeral(null)

    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setLoading(false)
      return
    }

    const [resReservas, resContas, resTx] = await Promise.all([
      supabase
        .from('reserves')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase
        .from('accounts')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      fetchAllTransactions(supabase, {
        orderBy: [
          { column: 'date', ascending: true },
          { column: 'created_at', ascending: true },
        ],
      }),
    ])

    if (resReservas.error) setErroGeral(resReservas.error.message)
    else {
      const lista = (resReservas.data as DbReserve[]) ?? []
      setReservas(lista)
      setReservaSelecionadaId((atual) => {
        if (atual && lista.some((r) => r.id === atual)) return atual
        return lista.length > 0 ? lista[0].id : null
      })
    }

    if (!resContas.error) setContas((resContas.data as DbAccount[]) ?? [])
    if (!resTx.error) setTransacoes((resTx.data as DbTransaction[]) ?? [])

    setLoading(false)
  }, [])

  useEffect(() => {
    carregarDados()
  }, [carregarDados])

  useEffect(() => {
    const onGlobalUpdate = (e: Event) => {
      void carregarDados()
      const msg = (e as CustomEvent<{ message?: string }>).detail?.message
      if (msg) mostrarFeedback(msg)
    }
    window.addEventListener('monex:data-updated', onGlobalUpdate)
    return () => window.removeEventListener('monex:data-updated', onGlobalUpdate)
  }, [carregarDados])

  const mapaContas = useMemo(() => {
    const m: Record<string, string> = {}
    contas.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [contas])

  const mapaReservas = useMemo(() => {
    const m: Record<string, string> = {}
    reservas.forEach((r) => {
      m[r.id] = r.name
    })
    return m
  }, [reservas])

  // Reservas enriquecidas com saldo real calculado de `transactions`
  const reservasComSaldo = useMemo(() => {
    return reservas.map((r) => ({
      ...r,
      saldo: Math.max(0, calcularSaldoReserva(r.id, transacoes)),
      contaLabel: r.linked_account_id
        ? mapaContas[r.linked_account_id] || 'Sem vínculo'
        : 'Sem vínculo',
    }))
  }, [reservas, transacoes, mapaContas])

  // Paginação (sempre 4 por página)
  const totalPaginas = Math.max(1, Math.ceil(reservasComSaldo.length / RESERVAS_POR_PAGINA))
  const paginaSegura = Math.min(paginaAtual, totalPaginas)
  const reservasPaginadas = useMemo(() => {
    const inicio = (paginaSegura - 1) * RESERVAS_POR_PAGINA
    return reservasComSaldo.slice(inicio, inicio + RESERVAS_POR_PAGINA)
  }, [reservasComSaldo, paginaSegura])

  const reservaSelecionada = useMemo(
    () => reservasComSaldo.find((r) => r.id === reservaSelecionadaId) ?? null,
    [reservasComSaldo, reservaSelecionadaId]
  )

  const anoMesSelecionado = useMemo(() => {
    if (!periodoInicializado) return ''
    return `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
  }, [periodoInicializado, anoSelecionado, mesSelecionado])

  // KPIs dinâmicos do mês selecionado (somente transações efetivadas!)
  const kpis = useMemo(() => {
    const totalReservado = reservasComSaldo.reduce((acc, r) => acc + r.saldo, 0)
    const metasAtivas = reservasComSaldo.filter(
      (r) => r.target_amount !== null && Number(r.target_amount) > 0
    ).length

    let aportesMes = 0
    let rendimentoMes = 0

    if (anoMesSelecionado) {
      transacoes.forEach((tx) => {
        if (!isStatusEfetivado(tx.status)) return
        if (!tx.date.startsWith(anoMesSelecionado)) return
        const val = Number(tx.amount) || 0
        if (tx.kind === 'aporte_reserva') {
          aportesMes += val
        } else if (tx.kind === 'rendimento_reserva' && tx.notes !== 'saldo_inicial') {
          rendimentoMes += val
        }
      })
    }

    return { totalReservado, aportesMes, metasAtivas, rendimentoMes }
  }, [reservasComSaldo, transacoes, anoMesSelecionado])

  // Histórico cronológico com saldo acumulado por reserva (Fonte Única de Verdade)
  const historicoCompleto = useMemo<ItemHistoricoReserva[]>(() => {
    const saldoPorReserva: Record<string, number> = {}
    const itens: ItemHistoricoReserva[] = []

    const txsReserva = transacoes.filter(
      (tx) =>
        tx.kind === 'aporte_reserva' ||
        tx.kind === 'resgate_reserva' ||
        tx.kind === 'rendimento_reserva' ||
        tx.kind === 'transferencia_reserva'
    )

    txsReserva.forEach((tx) => {
      const valor = Number(tx.amount) || 0
      const efetivado = isStatusEfetivado(tx.status)

      if (tx.kind === 'transferencia_reserva') {
        if (!efetivado) return
        if (tx.reserve_id) {
          const novoSaldoOrig = (saldoPorReserva[tx.reserve_id] ?? 0) - valor
          saldoPorReserva[tx.reserve_id] = novoSaldoOrig
          const destNome = tx.destination_reserve_id
            ? mapaReservas[tx.destination_reserve_id] || 'Outra reserva'
            : 'Investimentos'
          itens.push({
            key: `${tx.id}-out`,
            txId: tx.id,
            reservaId: tx.reserve_id,
            data: formatarDataCurtaBR(tx.date),
            dataIso: tx.date,
            createdAt: tx.created_at,
            movimento: tx.description,
            origemDestino: `${mapaReservas[tx.reserve_id] || 'Reserva'} → ${destNome}`,
            tipo: 'Transferência',
            valor: -valor,
            saldoApos: Math.max(0, novoSaldoOrig),
            efetivado: true,
          })
        }
        if (tx.destination_reserve_id) {
          const novoSaldoDest = (saldoPorReserva[tx.destination_reserve_id] ?? 0) + valor
          saldoPorReserva[tx.destination_reserve_id] = novoSaldoDest
          itens.push({
            key: `${tx.id}-in`,
            txId: tx.id,
            reservaId: tx.destination_reserve_id,
            data: formatarDataCurtaBR(tx.date),
            dataIso: tx.date,
            createdAt: tx.created_at,
            movimento: tx.description,
            origemDestino: `${
              tx.reserve_id ? mapaReservas[tx.reserve_id] || 'Reserva' : 'Investimentos'
            } → ${mapaReservas[tx.destination_reserve_id] || 'Reserva'}`,
            tipo: 'Transferência',
            valor: valor,
            saldoApos: Math.max(0, novoSaldoDest),
            efetivado: true,
          })
        }
        return
      }

      if (!tx.reserve_id) return
      const delta = getImpactoTransacaoNaReserva(tx, tx.reserve_id)
      let saldoApos: number | null = null
      if (efetivado) {
        const novoSaldo = (saldoPorReserva[tx.reserve_id] ?? 0) + delta
        saldoPorReserva[tx.reserve_id] = novoSaldo
        saldoApos = Math.max(0, novoSaldo)
      }

      const nomeRes = mapaReservas[tx.reserve_id] || 'Reserva'
      const nomeConta = tx.account_id ? mapaContas[tx.account_id] || 'Conta' : 'Conta'

      let origemDestino = nomeRes
      let tipo: ItemHistoricoReserva['tipo'] = 'Transferência'
      if (tx.kind === 'aporte_reserva') {
        tipo = 'Aporte'
        origemDestino = `${nomeConta} → ${nomeRes}`
      } else if (tx.kind === 'resgate_reserva') {
        tipo = 'Resgate'
        origemDestino = `${nomeRes} → ${nomeConta}`
      } else if (tx.kind === 'rendimento_reserva') {
        tipo = tx.notes === 'saldo_inicial' ? 'Saldo inicial' : 'Rendimento'
        origemDestino = nomeRes
      }

      itens.push({
        key: tx.id,
        txId: tx.id,
        reservaId: tx.reserve_id,
        data: formatarDataCurtaBR(tx.date),
        dataIso: tx.date,
        createdAt: tx.created_at,
        movimento: tx.description,
        origemDestino,
        tipo,
        valor: delta,
        saldoApos,
        efetivado,
        ehCoberturaFatura: isResgateCoberturaFatura(tx),
      })
    })

    return itens.reverse()
  }, [transacoes, mapaReservas, mapaContas])

  const historicoFiltrado = useMemo(() => {
    const limite30 = subtrairDiasIso(hojeIso, 30)
    const limite60 = subtrairDiasIso(hojeIso, 60)
    const limite90 = subtrairDiasIso(hojeIso, 90)

    return historicoCompleto.filter((h) => {
      if (reservaSelecionada && h.reservaId !== reservaSelecionada.id) return false
      if (!incluirPrevistosHist && !h.efetivado) return false

      if (filtroPeriodo === 'mes' && anoMesSelecionado) {
        return h.dataIso.startsWith(anoMesSelecionado)
      }
      if (filtroPeriodo === '30d' && limite30) {
        return h.dataIso >= limite30 && (incluirPrevistosHist || h.dataIso <= hojeIso)
      }
      if (filtroPeriodo === '60d' && limite60) {
        return h.dataIso >= limite60 && (incluirPrevistosHist || h.dataIso <= hojeIso)
      }
      if (filtroPeriodo === '90d' && limite90) {
        return h.dataIso >= limite90 && (incluirPrevistosHist || h.dataIso <= hojeIso)
      }
      return true
    })
  }, [
    historicoCompleto,
    reservaSelecionada,
    incluirPrevistosHist,
    filtroPeriodo,
    anoMesSelecionado,
    hojeIso,
  ])

  const metricasSelecionada = useMemo(() => {
    if (!reservaSelecionada) return null
    const meta = Number(reservaSelecionada.target_amount) || 0
    const temMeta = meta > 0
    const falta = temMeta ? Math.max(0, meta - reservaSelecionada.saldo) : 0
    const progresso = temMeta ? Math.min(100, (reservaSelecionada.saldo / meta) * 100) : 0
    return { temMeta, meta, falta, progresso }
  }, [reservaSelecionada])

  // Abertura de modais
  const abrirModalNovaReserva = () => {
    setNovaNome('')
    setNovoSaldoInicial('')
    setDebitarSaldoDaConta(false)
    setNovaTemMeta(true)
    setNovaMetaValor('')
    setNovaContaId(contas[0]?.id || '')
    setIsModalNovaOpen(true)
  }

  const abrirModalAporte = (tipoInicial: 'aporte' | 'rendimento' = 'aporte') => {
    if (reservasComSaldo.length === 0) {
      mostrarFeedback('Crie sua primeira reserva antes de lançar um aporte ou rendimento.')
      return
    }
    const alvo = reservaSelecionada ?? reservasComSaldo[0]
    setAporteTipo(tipoInicial)
    setAporteContaOrigemId(alvo.linked_account_id || contas[0]?.id || '')
    setAporteReservaDestinoId(alvo.id)
    setAporteValor('')
    setAporteData(hojeIso || getHojeISO())
    setAporteDescricao(tipoInicial === 'rendimento' ? 'Rendimento mensal' : 'Aporte mensal')
    setIsModalAporteOpen(true)
  }

  const abrirModalRetirar = () => {
    if (reservasComSaldo.length === 0) {
      mostrarFeedback('Nenhuma reserva disponível para resgate ou transferência.')
      return
    }
    const alvo = reservaSelecionada ?? reservasComSaldo[0]
    setRetirarTipo('resgate')
    setRetirarOrigemId(alvo.id)
    setRetirarDestinoId(alvo.linked_account_id || contas[0]?.id || '')
    setRetirarValor('')
    setRetirarData(hojeIso || getHojeISO())
    setRetirarDescricao('Complementar despesas do mês')
    setIsModalRetirarOpen(true)
  }

  const handleTrocarTipoRetirar = (novoTipo: 'resgate' | 'transferencia') => {
    setRetirarTipo(novoTipo)
    if (novoTipo === 'resgate') {
      const origem = reservasComSaldo.find((r) => r.id === retirarOrigemId)
      setRetirarDestinoId(origem?.linked_account_id || contas[0]?.id || '')
      setRetirarDescricao('Complementar despesas do mês')
    } else {
      const outra = reservasComSaldo.find((r) => r.id !== retirarOrigemId)
      setRetirarDestinoId(outra ? outra.id : '__INVESTIMENTOS__')
      setRetirarDescricao('Transferência entre reservas')
    }
  }

  // SUBMIT 1: Nova Reserva
  const handleCriarReserva = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !novaNome.trim()) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const saldoIni = parseValorBR(novoSaldoInicial)
    const metaNum = novaTemMeta ? parseValorBR(novaMetaValor) : null

    const { data: novaRes, error } = await supabase
      .from('reserves')
      .insert({
        user_id: session.user.id,
        name: novaNome.trim(),
        target_amount: metaNum && metaNum > 0 ? metaNum : null,
        linked_account_id: novaContaId || null,
      })
      .select('*')
      .single()

    if (error || !novaRes) {
      setSalvando(false)
      setErroGeral('Erro ao criar reserva: ' + (error?.message || ''))
      return
    }

    if (saldoIni > 0) {
      const hojeAtual = getHojeISO()
      const debitaConta = Boolean(debitarSaldoDaConta && novaContaId)
      const txPayload = {
        user_id: session.user.id,
        kind: debitaConta ? 'aporte_reserva' : 'rendimento_reserva',
        description: debitaConta ? `Aporte inicial • ${novaNome.trim()}` : 'Saldo inicial',
        amount: saldoIni,
        date: hojeAtual,
        paid_date: hojeAtual,
        status: 'concluida',
        payment_method: debitaConta ? 'transferencia' : null,
        account_id: debitaConta ? novaContaId : null,
        reserve_id: novaRes.id,
        show_in_planning: false,
        notes: debitaConta ? 'Aporte inicial na criação da reserva' : 'saldo_inicial',
      }

      const { error: errTx } = await supabase.from('transactions').insert(txPayload)
      if (errTx) {
        setErroGeral('Reserva criada, mas houve erro ao lançar saldo inicial: ' + errTx.message)
      }
    }

    setSalvando(false)
    setIsModalNovaOpen(false)
    setReservaSelecionadaId(novaRes.id)
    setPaginaAtual(Math.ceil((reservasComSaldo.length + 1) / RESERVAS_POR_PAGINA))
    mostrarFeedback(`Reserva "${novaNome.trim()}" criada com sucesso!`)
    await carregarDados()
  }

  // SUBMIT 2: Fazer Aporte ou Registrar Rendimento
  const handleConfirmarAporte = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !aporteReservaDestinoId) return
    const valorNum = parseValorBR(aporteValor)
    if (valorNum <= 0) return
    if (aporteTipo === 'aporte' && !aporteContaOrigemId) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const alvo = reservasComSaldo.find((r) => r.id === aporteReservaDestinoId)
    const isRendimento = aporteTipo === 'rendimento'
    const dataOp = aporteData || getHojeISO()

    const { error } = await supabase.from('transactions').insert({
      user_id: session.user.id,
      kind: isRendimento ? 'rendimento_reserva' : 'aporte_reserva',
      description:
        aporteDescricao.trim() ||
        (isRendimento
          ? `Rendimento • ${alvo?.name || 'Reserva'}`
          : `Aporte • ${alvo?.name || 'Reserva'}`),
      amount: valorNum,
      date: dataOp,
      paid_date: dataOp,
      status: 'concluida',
      payment_method: isRendimento ? null : 'transferencia',
      account_id: isRendimento ? null : aporteContaOrigemId,
      reserve_id: aporteReservaDestinoId,
      show_in_planning: false,
    })

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao registrar operação: ' + error.message)
      return
    }

    setIsModalAporteOpen(false)
    mostrarFeedback(
      isRendimento
        ? `Rendimento de ${formatarMoeda(valorNum)} registrado em "${alvo?.name}"!`
        : `Aporte de ${formatarMoeda(valorNum)} em "${alvo?.name}" confirmado!`
    )
    await carregarDados()
  }

  // SUBMIT 3: Retirar / Transferir
  const handleConfirmarRetirar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !retirarOrigemId || !retirarDestinoId) return
    const valorNum = parseValorBR(retirarValor)
    if (valorNum <= 0) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const origem = reservasComSaldo.find((r) => r.id === retirarOrigemId)
    const dataOp = retirarData || getHojeISO()
    const ehResgate = retirarTipo === 'resgate'
    const ehInvest = !ehResgate && retirarDestinoId === '__INVESTIMENTOS__'

    const payload = {
      user_id: session.user.id,
      kind: ehResgate ? 'resgate_reserva' : 'transferencia_reserva',
      description: ehResgate
        ? retirarDescricao.trim() || `Resgate • ${origem?.name || 'Reserva'}`
        : retirarDescricao.trim() ||
          (ehInvest
            ? `Reserva → Investimentos (${origem?.name || 'Reserva'})`
            : 'Transferência entre reservas'),
      amount: valorNum,
      date: dataOp,
      paid_date: dataOp,
      status: 'concluida',
      payment_method: 'transferencia',
      account_id: ehResgate ? retirarDestinoId : null,
      reserve_id: retirarOrigemId,
      destination_reserve_id: ehResgate || ehInvest ? null : retirarDestinoId,
      show_in_planning: false,
      notes: ehInvest ? 'transferencia_investimento' : null,
    }

    const { error } = await supabase.from('transactions').insert(payload)
    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao registrar movimentação da reserva: ' + error.message)
      return
    }

    setIsModalRetirarOpen(false)
    mostrarFeedback(
      ehResgate
        ? `Resgate de ${formatarMoeda(valorNum)} enviado para ${mapaContas[retirarDestinoId] || 'Conta'}!`
        : ehInvest
        ? `Transferência de ${formatarMoeda(valorNum)} enviada para Investimentos!`
        : `Transferência de ${formatarMoeda(valorNum)} enviada para ${
            mapaReservas[retirarDestinoId] || 'outra reserva'
          }!`
    )
    await carregarDados()
  }

  // EDITAR / REMOVER RESERVA
  const abrirModalEditarReserva = (res: DbReserve) => {
    setMenuReservaAbertoId(null)
    setReservaParaEditar(res)
    setEditNome(res.name)
    const temMeta = res.target_amount !== null && Number(res.target_amount) > 0
    setEditTemMeta(temMeta)
    setEditMetaValor(temMeta ? Number(res.target_amount).toFixed(2).replace('.', ',') : '')
    setEditContaId(res.linked_account_id || '')
    setIsEditContaOpen(false)
  }

  const handleSalvarEdicaoReserva = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !reservaParaEditar || !editNome.trim()) return

    setSalvando(true)
    const metaNum = editTemMeta ? parseValorBR(editMetaValor) : null
    const { error } = await supabase
      .from('reserves')
      .update({
        name: editNome.trim(),
        target_amount: metaNum && metaNum > 0 ? metaNum : null,
        linked_account_id: editContaId || null,
      })
      .eq('id', reservaParaEditar.id)

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao atualizar reserva: ' + error.message)
      return
    }

    setReservaParaEditar(null)
    mostrarFeedback(`Reserva "${editNome.trim()}" atualizada!`)
    await carregarDados()
  }

  const iniciarRemocaoReserva = async (res: DbReserve) => {
    setMenuReservaAbertoId(null)
    if (!supabase) return
    const { count } = await supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .or(`reserve_id.eq.${res.id},destination_reserve_id.eq.${res.id}`)

    const qtd = count ?? 0
    setReservaParaRemover({
      reserva: res,
      temVinculos: qtd > 0,
      qtdVinculos: qtd,
    })
  }

  const handleConfirmarRemocaoReserva = async (acao: 'arquivar' | 'excluir') => {
    if (!supabase || !reservaParaRemover) return
    setSalvando(true)
    const { reserva } = reservaParaRemover
    const { error } =
      acao === 'excluir'
        ? await supabase.from('reserves').delete().eq('id', reserva.id)
        : await supabase.from('reserves').update({ is_archived: true }).eq('id', reserva.id)

    setSalvando(false)
    if (error) {
      setErroGeral(`Erro ao ${acao} reserva: ` + error.message)
      return
    }

    setReservaParaRemover(null)
    if (reservaSelecionadaId === reserva.id) setReservaSelecionadaId(null)
    mostrarFeedback(
      acao === 'excluir'
        ? `Reserva "${reserva.name}" excluída definitivamente.`
        : `Reserva "${reserva.name}" arquivada (histórico preservado).`
    )
    await carregarDados()
  }

  const reservaOrigemRetirar = reservasComSaldo.find((r) => r.id === retirarOrigemId)
  const reservaDestinoAporte = reservasComSaldo.find((r) => r.id === aporteReservaDestinoId)
  const contaOrigemAporteObj = contas.find((c) => c.id === aporteContaOrigemId)
  const saldoContaOrigemAporte = contaOrigemAporteObj
    ? calcularSaldoRealConta(contaOrigemAporteObj, transacoes)
    : 0

  const labelDestinoRetirar = useMemo(() => {
    if (retirarTipo === 'resgate') {
      return retirarDestinoId ? `${mapaContas[retirarDestinoId] || 'Conta'} • Conta` : 'Selecione'
    }
    if (retirarDestinoId === '__INVESTIMENTOS__') return 'Investimentos'
    return retirarDestinoId ? mapaReservas[retirarDestinoId] || 'Selecione' : 'Selecione'
  }, [retirarTipo, retirarDestinoId, mapaContas, mapaReservas])

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      <Sidebar />

      <main
        onClick={() => setReservaSelecionadaId(null)}
        className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0"
      >
        <div className="flex flex-col lg:h-full gap-3">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Reservas & Metas</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Separe dinheiro por objetivo, acompanhe metas e mantenha o saldo disponível organizado.
              </p>
            </div>

            <div
              className="flex flex-wrap items-center gap-2.5"
              onClick={(e) => e.stopPropagation()}
            >
              <SeletorMesAno
                mes={mesSelecionado}
                ano={anoSelecionado}
                onChange={(m, a) => {
                  setMesSelecionado(m)
                  setAnoSelecionado(a)
                }}
              />

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  abrirModalNovaReserva()
                }}
                className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Nova reserva
              </button>
            </div>
          </header>

          {erroGeral && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2 rounded-xl text-xs flex items-center justify-between shrink-0"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                {erroGeral}
              </span>
              <button
                type="button"
                onClick={() => setErroGeral(null)}
                className="text-red-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 4 Cards de Resumo Superior (KPIs) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 shrink-0">
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Total reservado
              </span>
              <h3 className="text-lg font-bold text-emerald-400 mt-0.5 tabular-nums">
                {formatarMoeda(kpis.totalReservado)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Aportes no mês
              </span>
              <h3 className="text-lg font-bold text-blue-400 mt-0.5 tabular-nums">
                {formatarMoeda(kpis.aportesMes)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Metas ativas
              </span>
              <h3 className="text-lg font-bold text-white mt-0.5 tabular-nums">
                {kpis.metasAtivas}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Rendimento no mês
              </span>
              <h3 className="text-lg font-bold text-emerald-400 mt-0.5 tabular-nums">
                + {formatarMoeda(kpis.rendimentoMes)}
              </h3>
            </div>
          </div>

          {/* Seção: Suas Reservas (Grid 2x2 travado) */}
          <section className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl shrink-0">
            <div className="flex items-end justify-between mb-3">
              <div>
                <h2 className="text-sm font-semibold text-white">Suas reservas</h2>
                <p className="text-[11px] text-gray-400">
                  Clique em uma reserva para filtrar detalhes e movimentações, ou clique fora para ver todas.
                </p>
              </div>

              {reservaSelecionada && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setReservaSelecionadaId(null)
                  }}
                  className="text-[11px] font-medium text-blue-400 hover:text-blue-300 bg-blue-500/10 border border-blue-500/25 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Layers className="w-3 h-3" />
                  Mostrar todas
                </button>
              )}
            </div>

            {loading ? (
              <div className="h-[256px] flex items-center justify-center text-xs text-gray-500">
                Carregando reservas...
              </div>
            ) : reservasComSaldo.length === 0 ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className="h-[256px] flex flex-col items-center justify-center text-center border border-dashed border-gray-800 rounded-xl"
              >
                <Target className="w-7 h-7 text-gray-600 mb-2" />
                <p className="text-xs font-medium text-gray-300">
                  Você ainda não criou nenhuma reserva ou meta.
                </p>
                <p className="text-[11px] text-gray-500 mt-1 mb-3">
                  Crie sua reserva de emergência, metas de viagem ou caixinhas livres.
                </p>
                <button
                  type="button"
                  onClick={abrirModalNovaReserva}
                  className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
                >
                  + Criar primeira reserva
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 md:grid-rows-[132px_132px] gap-3">
                {reservasPaginadas.map((res) => {
                  const isSelected = reservaSelecionadaId === res.id
                  const meta = Number(res.target_amount) || 0
                  const temMeta = meta > 0
                  const pct = temMeta ? Math.min(100, Math.round((res.saldo / meta) * 100)) : 0
                  const estilo = getEstiloProgresso(pct)

                  return (
                    <div
                      key={res.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        setReservaSelecionadaId(isSelected ? null : res.id)
                      }}
                      className={`border rounded-xl px-4 py-3 transition-all cursor-pointer flex flex-col justify-between h-[132px] relative ${
                        isSelected
                          ? 'bg-blue-600/10 border-blue-500 shadow-lg shadow-blue-500/10'
                          : 'bg-[#1f2937]/50 border-gray-700/60 hover:border-gray-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-white truncate">
                          {res.name}
                        </h3>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] text-blue-400 font-medium inline-flex items-center gap-1">
                            Ver detalhes <ArrowRight className="w-3 h-3" />
                          </span>
                          <div
                            className="relative"
                            ref={menuReservaAbertoId === res.id ? menuReservaRef : null}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setMenuReservaAbertoId(
                                  menuReservaAbertoId === res.id ? null : res.id
                                )
                              }}
                              className="text-gray-400 hover:text-white p-0.5 rounded-lg cursor-pointer"
                              aria-label={`Opções de ${res.name}`}
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                            {menuReservaAbertoId === res.id && (
                              <div className="absolute right-0 mt-1 w-40 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    abrirModalEditarReserva(res)
                                  }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700 cursor-pointer flex items-center gap-2"
                                >
                                  <Edit3 className="w-3 h-3 text-blue-400" /> Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    iniciarRemocaoReserva(res)
                                  }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-red-400 hover:bg-gray-700 cursor-pointer flex items-center gap-2"
                                >
                                  <Archive className="w-3 h-3" /> Arquivar / Excluir
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-baseline justify-between mt-1">
                        <div>
                          <span className="text-[10px] text-gray-400 block">Saldo</span>
                          <span className="text-base font-bold text-white tabular-nums">
                            {formatarMoedaCompacta(res.saldo)}
                          </span>
                        </div>
                        <span className="text-[11px] text-gray-400">
                          {temMeta ? `Meta: ${formatarMoedaCompacta(meta)}` : 'Meta: Sem meta'}
                        </span>
                      </div>

                      <div className="mt-1">
                        {temMeta ? (
                          <div className="flex items-center gap-2.5">
                            <div className="flex-1 h-1.5 bg-gray-800 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${estilo.barClass}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span
                              className={`text-[11px] font-semibold tabular-nums w-8 text-right ${estilo.textClass}`}
                            >
                              {pct}%
                            </span>
                          </div>
                        ) : (
                          <div className="h-[14px]" />
                        )}
                        <span className="text-[10px] text-gray-500 block mt-1.5 leading-none">
                          Conta vinculada: {res.contaLabel}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Rodapé interno com nota + paginação 4 por página */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-between mt-3 pt-2.5 border-t border-gray-800/70 text-[11px] text-gray-500"
            >
              <span>
                O saldo da reserva não altera o saldo disponível exibido em Contas; o vínculo serve apenas para identificar onde ela está guardada.
              </span>

              <div className="flex items-center gap-3 shrink-0 ml-4">
                <span className="text-gray-400">4 por página</span>
                <div className="flex items-center gap-1 bg-[#1f2937]/70 border border-gray-700/70 px-2 py-0.5 rounded-lg">
                  <button
                    type="button"
                    disabled={paginaSegura <= 1}
                    onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                    className="p-0.5 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    aria-label="Página anterior"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[11px] font-semibold text-gray-200 px-1.5 tabular-nums">
                    {paginaSegura} / {totalPaginas}
                  </span>
                  <button
                    type="button"
                    disabled={paginaSegura >= totalPaginas}
                    onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                    className="p-0.5 text-gray-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    aria-label="Próxima página"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Painel Inferior: Detalhes + Histórico */}
          <section
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800/80 rounded-2xl p-4 flex-1 min-h-0 flex flex-col overflow-hidden"
          >
            <div className="shrink-0">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-white">
                      {reservaSelecionada ? reservaSelecionada.name : 'Todos'}
                    </h2>
                    {!reservaSelecionada && (
                      <span className="text-[10px] font-medium text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-full">
                        Todas as reservas
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {reservaSelecionada
                      ? 'Detalhes da reserva selecionada'
                      : 'Movimentações consolidadas de todas as suas reservas'}
                  </p>
                </div>

                <div className="flex flex-col items-end">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => abrirModalAporte('aporte')}
                      className="bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-400 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Fazer aporte
                    </button>
                    <button
                      type="button"
                      onClick={abrirModalRetirar}
                      className="bg-[#1f2937] hover:bg-gray-700 border border-gray-700/80 text-gray-200 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" /> Retirar / transferir
                    </button>
                  </div>
                  <span className="text-[10px] text-gray-500 mt-1">
                    {reservaSelecionada
                      ? `Local vinculado: ${reservaSelecionada.contaLabel} • referência de onde a reserva está guardada`
                      : `${reservasComSaldo.length} reserva(s) cadastrada(s) • clique em um card acima para detalhar`}
                  </span>
                </div>
              </div>

              {reservaSelecionada && metricasSelecionada ? (
                <>
                  <div className="grid grid-cols-4 gap-4 mt-3 max-w-2xl">
                    <div>
                      <span className="text-[10px] text-gray-400 block">Saldo atual</span>
                      <span className="text-sm font-bold text-white tabular-nums">
                        {formatarMoeda(reservaSelecionada.saldo)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-400 block">Meta</span>
                      <span className="text-sm font-bold text-white tabular-nums">
                        {metricasSelecionada.temMeta
                          ? formatarMoeda(metricasSelecionada.meta)
                          : 'Sem meta'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-400 block">Falta</span>
                      <span className="text-sm font-bold text-amber-400 tabular-nums">
                        {metricasSelecionada.temMeta
                          ? metricasSelecionada.falta === 0
                            ? 'Atingida!'
                            : formatarMoeda(metricasSelecionada.falta)
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-gray-400 block">Progresso</span>
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          metricasSelecionada.temMeta
                            ? getEstiloProgresso(metricasSelecionada.progresso).textClass
                            : 'text-gray-500'
                        }`}
                      >
                        {metricasSelecionada.temMeta
                          ? `${metricasSelecionada.progresso.toFixed(1).replace('.', ',')}%`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {metricasSelecionada.temMeta && (
                    <div className="w-full h-2 bg-gray-800 rounded-full overflow-hidden mt-2.5">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          getEstiloProgresso(metricasSelecionada.progresso).barClass
                        }`}
                        style={{ width: `${metricasSelecionada.progresso}%` }}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-3 gap-4 mt-2.5 max-w-xl">
                  <div>
                    <span className="text-[10px] text-gray-400 block">Total acumulado</span>
                    <span className="text-sm font-bold text-emerald-400 tabular-nums">
                      {formatarMoeda(kpis.totalReservado)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 block">Reservas com meta</span>
                    <span className="text-sm font-bold text-white tabular-nums">
                      {kpis.metasAtivas} de {reservasComSaldo.length}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 block">Movimentações listadas</span>
                    <span className="text-sm font-bold text-blue-400 tabular-nums">
                      {historicoFiltrado.length}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Tabela Histórico */}
            <div className="mt-3 pt-2.5 border-t border-gray-800/70 flex-1 min-h-0 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-semibold text-white">Histórico</h3>

                  <div className="flex flex-wrap items-center gap-1 bg-[#0b0f19] border border-gray-800 rounded-xl p-0.5 text-[10px]">
                    {(
                      [
                        { id: '30d', label: '30 dias' },
                        { id: '60d', label: '60 dias' },
                        { id: '90d', label: '90 dias' },
                        { id: 'mes', label: 'Mês' },
                        { id: 'todos', label: 'Tudo' },
                      ] as { id: FiltroPeriodoReserva; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFiltroPeriodo(opt.id)}
                        className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                          filtroPeriodo === opt.id
                            ? 'bg-blue-600/25 text-blue-300'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIncluirPrevistosHist((v) => !v)}
                    className={`px-2.5 py-1 rounded-xl border text-[10px] font-medium transition-colors cursor-pointer ${
                      incluirPrevistosHist
                        ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                        : 'bg-[#0b0f19] border-gray-800 text-gray-400 hover:text-white'
                    }`}
                  >
                    {incluirPrevistosHist ? 'Exibindo efetivados + previstos' : 'Somente efetivados'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => abrirModalAporte('rendimento')}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 font-medium cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" /> Registrar rendimento
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#111827] z-10 border-b border-gray-800">
                    <tr className="text-[10px] font-medium text-gray-400 uppercase tracking-wider">
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 px-3">Movimento</th>
                      <th className="py-2 px-3">Origem / Destino</th>
                      <th className="py-2 px-3">Tipo</th>
                      <th className="py-2 px-3 text-right">Valor</th>
                      <th className="py-2 pl-3 text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800/50 text-xs">
                    {historicoFiltrado.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-gray-500 text-xs">
                          Nenhuma movimentação registrada ainda.
                        </td>
                      </tr>
                    ) : (
                      historicoFiltrado.map((mov) => {
                        const isPositivo = mov.valor >= 0
                        return (
                          <tr
                            key={mov.key}
                            className="hover:bg-gray-800/35 transition-colors"
                          >
                            <td className="py-2 pr-3 text-gray-400 tabular-nums">
                              {mov.data}
                            </td>
                            <td className="py-2 px-3 font-medium text-white">
                              <span className="inline-flex items-center gap-1.5 flex-wrap">
                                <span>{mov.movimento}</span>
                                {mov.ehCoberturaFatura && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-violet-300 text-[10px] font-medium">
                                    Cobertura fatura
                                  </span>
                                )}
                                {!mov.efetivado && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-medium">
                                    Previsto
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-gray-400">
                              {mov.origemDestino}
                            </td>
                            <td className="py-2 px-3 text-gray-400">{mov.tipo}</td>
                            <td
                              className={`py-2 px-3 text-right font-semibold tabular-nums ${
                                !mov.efetivado
                                  ? 'text-amber-300'
                                  : isPositivo
                                  ? 'text-emerald-400'
                                  : 'text-red-400'
                              }`}
                            >
                              {isPositivo ? '+ ' : '- '}
                              {formatarMoedaCompacta(Math.abs(mov.valor))}
                            </td>
                            <td className="py-2 pl-3 text-right text-gray-200 font-medium tabular-nums">
                              {mov.saldoApos !== null ? formatarMoedaCompacta(mov.saldoApos) : '—'}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <p className="text-[10px] text-gray-500 pt-2 border-t border-gray-800/50 shrink-0">
                Aportes e retiradas movem dinheiro entre Conta ↔ Reserva; não viram despesa/receita comum automaticamente.
              </p>
            </div>
          </section>
        </div>
      </main>

      {/* Toast */}
      {feedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-emerald-500/40 text-gray-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* MODAL 1: NOVA RESERVA */}
      {isModalNovaOpen && (
        <div
          onClick={() => setIsModalNovaOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">Nova reserva</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Crie um objetivo com meta ou uma reserva livre sem meta.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalNovaOpen(false)}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCriarReserva} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome da reserva
                </label>
                <input
                  type="text"
                  required
                  value={novaNome}
                  onChange={(e) => setNovaNome(e.target.value)}
                  placeholder="Ex: Viagem, Reserva de emergência, IPVA..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Saldo inicial (R$)
                </label>
                <input
                  type="text"
                  value={novoSaldoInicial}
                  onChange={(e) => setNovoSaldoInicial(e.target.value)}
                  placeholder="0,00"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
                {parseValorBR(novoSaldoInicial) > 0 && (
                  <label className="flex items-center gap-2 text-[11px] text-gray-300 mt-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={debitarSaldoDaConta}
                      onChange={(e) => setDebitarSaldoDaConta(e.target.checked)}
                      className="rounded bg-gray-800 border-gray-600 text-blue-600 cursor-pointer"
                    />
                    <span>Debitar da conta vinculada (contar como aporte deste mês)</span>
                  </label>
                )}
              </div>

              {/* Toggle de Meta */}
              <div className="bg-[#1f2937]/50 border border-gray-700/60 p-3.5 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-medium text-white block">
                      Definir meta de valor
                    </span>
                    <span className="text-[10px] text-gray-400">
                      Desmarque para criar uma reserva livre (Sem meta).
                    </span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={novaTemMeta}
                      onChange={(e) => setNovaTemMeta(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                  </label>
                </div>

                {novaTemMeta && (
                  <div>
                    <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Valor da meta (R$)
                    </label>
                    <input
                      type="text"
                      required={novaTemMeta}
                      value={novaMetaValor}
                      onChange={(e) => setNovaMetaValor(e.target.value)}
                      placeholder="Ex: 10.000,00"
                      className="w-full bg-[#111827] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>

              {/* Conta vinculada */}
              <div className="relative" ref={novaContaRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Conta vinculada (onde fica guardada)
                </label>
                <button
                  type="button"
                  onClick={() => setIsNovaContaOpen((prev) => !prev)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600"
                >
                  <span>{novaContaId ? mapaContas[novaContaId] || 'Sem vínculo' : 'Sem vínculo'}</span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>

                {isNovaContaOpen && (
                  <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                    <button
                      type="button"
                      onClick={() => {
                        setNovaContaId('')
                        setIsNovaContaOpen(false)
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs text-gray-400 hover:bg-gray-700 cursor-pointer"
                    >
                      Sem vínculo específico
                    </button>
                    {contas.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setNovaContaId(c.id)
                          setIsNovaContaOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                          novaContaId === c.id
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalNovaOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar reserva'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: FAZER APORTE / REGISTRAR RENDIMENTO */}
      {isModalAporteOpen && (
        <div
          onClick={() => setIsModalAporteOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">
                  {aporteTipo === 'aporte' ? 'Fazer aporte' : 'Registrar rendimento'}
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {aporteTipo === 'aporte'
                    ? 'Transfira dinheiro de uma conta para sua reserva mantendo o histórico organizado.'
                    : 'Atualize o rendimento acumulado conforme o extrato da sua aplicação.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalAporteOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mb-4">
              <span className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1.5">
                Tipo de operação
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setAporteTipo('aporte')
                    setAporteDescricao('Aporte mensal')
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    aporteTipo === 'aporte'
                      ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-[#1f2937]/50 border-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  Aporte (Conta → Reserva)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAporteTipo('rendimento')
                    setAporteDescricao('Rendimento mensal')
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    aporteTipo === 'rendimento'
                      ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                      : 'bg-[#1f2937]/50 border-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Rendimento
                </button>
              </div>
            </div>

            <form onSubmit={handleConfirmarAporte} className="space-y-3.5">
              <div className={`grid ${aporteTipo === 'aporte' ? 'grid-cols-2' : 'grid-cols-1'} gap-3`}>
                {aporteTipo === 'aporte' && (
                  <div className="relative" ref={aporteOrigemRef}>
                    <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Conta de origem
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsAporteOrigemOpen((prev) => !prev)}
                      className={`w-full bg-[#1f2937] border rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer transition-colors ${
                        parseValorBR(aporteValor) > saldoContaOrigemAporte && contaOrigemAporteObj
                          ? 'border-amber-500/80 ring-1 ring-amber-500/35'
                          : 'border-gray-700/80 hover:border-gray-600'
                      }`}
                    >
                      <span className="truncate">
                        {contaOrigemAporteObj
                          ? `${contaOrigemAporteObj.name} (Saldo: ${formatarMoeda(saldoContaOrigemAporte)})`
                          : 'Selecione'}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                    </button>

                    {isAporteOrigemOpen && (
                      <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                        {contas.map((c) => {
                          const saldoC = calcularSaldoRealConta(c, transacoes)
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setAporteContaOrigemId(c.id)
                                setIsAporteOrigemOpen(false)
                              }}
                              className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                                aporteContaOrigemId === c.id
                                  ? 'bg-blue-600/25 text-blue-400 font-medium'
                                  : 'text-gray-200 hover:bg-gray-700'
                              }`}
                            >
                              <span className="truncate">{c.name}</span>
                              <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                {formatarMoeda(saldoC)}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                    {contaOrigemAporteObj &&
                      parseValorBR(aporteValor) > saldoContaOrigemAporte && (
                        <p className="text-[10px] text-amber-400 mt-1">
                          Saldo insuficiente nesta conta (ficará em{' '}
                          {formatarMoeda(saldoContaOrigemAporte - parseValorBR(aporteValor))}).
                        </p>
                      )}
                  </div>
                )}

                <div className="relative" ref={aporteDestinoRef}>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    {aporteTipo === 'aporte' ? 'Reserva de destino' : 'Reserva'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsAporteDestinoOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span className="truncate">{reservaDestinoAporte?.name || 'Selecione'}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {isAporteDestinoOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {reservasComSaldo.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setAporteReservaDestinoId(r.id)
                            setIsAporteDestinoOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                            aporteReservaDestinoId === r.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          {r.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={aporteValor}
                    onChange={(e) => setAporteValor(e.target.value)}
                    placeholder="Ex: 500,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={aporteData}
                    onChange={(e) => setAporteData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  value={aporteDescricao}
                  onChange={(e) => setAporteDescricao(e.target.value)}
                  placeholder="Ex: Aporte mensal, Rendimento CDI..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="bg-[#0d1322] border border-gray-800 rounded-2xl p-3.5">
                <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                  Tratamento no orçamento
                </span>
                {aporteTipo === 'aporte' ? (
                  <>
                    <p className="text-xs font-semibold text-blue-400">
                      Aporte em reserva → saída da conta para sua meta
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Debita o saldo real da conta de origem e aparece em Orçamento Mensal → Aportes em reservas.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-emerald-400">
                      Rendimento da reserva → soma direta no objetivo
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Atualiza o saldo da reserva e o card &ldquo;Rendimento no mês&rdquo; sem alterar o saldo das contas bancárias.
                    </p>
                  </>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalAporteOpen(false)}
                  className="px-5 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Confirmando...' : 'Confirmar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: RETIRAR / TRANSFERIR */}
      {isModalRetirarOpen && (
        <div
          onClick={() => setIsModalRetirarOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-xl p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">Retirar / transferir</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Movimente valores da reserva sem perder o histórico e o efeito correto no orçamento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalRetirarOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mb-4">
              <span className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1.5">
                Tipo de operação
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleTrocarTipoRetirar('resgate')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    retirarTipo === 'resgate'
                      ? 'bg-blue-600/20 border-blue-500/50 text-white'
                      : 'bg-[#1f2937]/50 border-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Saque / Resgate
                </button>
                <button
                  type="button"
                  onClick={() => handleTrocarTipoRetirar('transferencia')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    retirarTipo === 'transferencia'
                      ? 'bg-blue-600/20 border-blue-500/50 text-white'
                      : 'bg-[#1f2937]/50 border-gray-800 text-gray-400 hover:text-white'
                  }`}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  Transferência
                </button>
              </div>
            </div>

            <form onSubmit={handleConfirmarRetirar} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="relative" ref={retirarOrigemRef}>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Origem
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsRetirarOrigemOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span className="truncate">{reservaOrigemRetirar?.name || 'Selecione'}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {isRetirarOrigemOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {reservasComSaldo.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setRetirarOrigemId(r.id)
                            setIsRetirarOrigemOpen(false)
                            if (retirarTipo === 'transferencia' && retirarDestinoId === r.id) {
                              const outra = reservasComSaldo.find((x) => x.id !== r.id)
                              setRetirarDestinoId(outra ? outra.id : '__INVESTIMENTOS__')
                            }
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between ${
                            retirarOrigemId === r.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          <span className="truncate pr-2">{r.name}</span>
                          <span className="text-[10px] text-gray-400 shrink-0">
                            {formatarMoedaCompacta(r.saldo)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative" ref={retirarDestinoRef}>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Destino
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsRetirarDestinoOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span className="truncate">{labelDestinoRetirar}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {isRetirarDestinoOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {retirarTipo === 'resgate' ? (
                        contas.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setRetirarDestinoId(c.id)
                              setIsRetirarDestinoOpen(false)
                            }}
                            className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                              retirarDestinoId === c.id
                                ? 'bg-blue-600/25 text-blue-400 font-medium'
                                : 'text-gray-200 hover:bg-gray-700'
                            }`}
                          >
                            {c.name} • Conta
                          </button>
                        ))
                      ) : (
                        <>
                          {reservasComSaldo
                            .filter((r) => r.id !== retirarOrigemId)
                            .map((r) => (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => {
                                  setRetirarDestinoId(r.id)
                                  setIsRetirarDestinoOpen(false)
                                }}
                                className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                                  retirarDestinoId === r.id
                                    ? 'bg-blue-600/25 text-blue-400 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700'
                                }`}
                              >
                                {r.name}
                              </button>
                            ))}
                          <button
                            type="button"
                            onClick={() => {
                              setRetirarDestinoId('__INVESTIMENTOS__')
                              setIsRetirarDestinoOpen(false)
                            }}
                            className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                              retirarDestinoId === '__INVESTIMENTOS__'
                                ? 'bg-blue-600/25 text-blue-400 font-medium'
                                : 'text-gray-200 hover:bg-gray-700'
                            }`}
                          >
                            Investimentos
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={retirarValor}
                    onChange={(e) => setRetirarValor(e.target.value)}
                    placeholder="500,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={retirarData}
                    onChange={(e) => setRetirarData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  value={retirarDescricao}
                  onChange={(e) => setRetirarDescricao(e.target.value)}
                  placeholder="Ex: Complementar despesas do mês"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="bg-[#0d1322] border border-gray-800 rounded-2xl p-3.5">
                <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                  Tratamento no orçamento
                </span>
                {retirarTipo === 'resgate' ? (
                  <>
                    <p className="text-xs font-semibold text-emerald-400">
                      Resgate de reserva → recurso disponível no mês
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Credita o saldo real da conta destino e aparece em Orçamento Mensal → Resgates de reservas.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-blue-400">
                      Transferência interna → sem efeito no orçamento
                    </p>
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Move o saldo entre reservas ou investimentos sem impactar receitas ou despesas do mês.
                    </p>
                  </>
                )}
              </div>

              <div className="bg-[#0d1322] border border-gray-800 rounded-2xl p-3.5">
                <h4 className="text-xs font-semibold text-white mb-2">Regras automáticas</h4>
                <ul className="space-y-1 text-[11px] text-gray-400">
                  <li>Conta → Reserva &nbsp;•&nbsp; Aporte em reservas</li>
                  <li>Reserva → Conta &nbsp;•&nbsp; Resgate de reservas</li>
                  <li>Reserva → Reserva &nbsp;•&nbsp; Sem efeito no orçamento</li>
                  <li>Reserva ↔ Investimento &nbsp;•&nbsp; Sem efeito no orçamento</li>
                </ul>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalRetirarOpen(false)}
                  className="px-5 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Confirmando...' : 'Confirmar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: EDITAR RESERVA */}
      {reservaParaEditar && (
        <div
          onClick={() => setReservaParaEditar(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-blue-400" /> Editar reserva
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Atualize o nome, meta ou conta de referência desta reserva.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReservaParaEditar(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarEdicaoReserva} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome da reserva
                </label>
                <input
                  type="text"
                  required
                  value={editNome}
                  onChange={(e) => setEditNome(e.target.value)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="bg-[#1f2937]/50 border border-gray-700/60 p-3.5 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-white">Definir meta de valor</span>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editTemMeta}
                      onChange={(e) => setEditTemMeta(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                  </label>
                </div>
                {editTemMeta && (
                  <input
                    type="text"
                    required={editTemMeta}
                    value={editMetaValor}
                    onChange={(e) => setEditMetaValor(e.target.value)}
                    placeholder="Ex: 15.000,00"
                    className="w-full bg-[#111827] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                )}
              </div>

              <div className="relative" ref={editContaRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Conta vinculada
                </label>
                <button
                  type="button"
                  onClick={() => setIsEditContaOpen((v) => !v)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600"
                >
                  <span>{editContaId ? mapaContas[editContaId] || 'Sem vínculo' : 'Sem vínculo'}</span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>
                {isEditContaOpen && (
                  <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                    <button
                      type="button"
                      onClick={() => {
                        setEditContaId('')
                        setIsEditContaOpen(false)
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs text-gray-400 hover:bg-gray-700 cursor-pointer"
                    >
                      Sem vínculo específico
                    </button>
                    {contas.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setEditContaId(c.id)
                          setIsEditContaOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                          editContaId === c.id
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setReservaParaEditar(null)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: ARQUIVAR / EXCLUIR RESERVA */}
      {reservaParaRemover && (
        <div
          onClick={() => setReservaParaRemover(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-sm p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-3">
              <h2 className="text-base font-bold text-white">
                {reservaParaRemover.temVinculos ? 'Arquivar reserva' : 'Remover reserva'}
              </h2>
              <button
                type="button"
                onClick={() => setReservaParaRemover(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-300 leading-relaxed mb-5">
              {reservaParaRemover.temVinculos ? (
                <>
                  A reserva <strong className="text-white">{reservaParaRemover.reserva.name}</strong> possui{' '}
                  {reservaParaRemover.qtdVinculos} movimentação(ões). Ela será{' '}
                  <strong className="text-amber-400">arquivada</strong> para preservar o histórico financeiro.
                </>
              ) : (
                <>
                  A reserva <strong className="text-white">{reservaParaRemover.reserva.name}</strong> não possui movimentações. Você pode excluí-la definitivamente ou apenas arquivá-la.
                </>
              )}
            </p>

            <div className="flex flex-col gap-2">
              {!reservaParaRemover.temVinculos && (
                <button
                  type="button"
                  disabled={salvando}
                  onClick={() => handleConfirmarRemocaoReserva('excluir')}
                  className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Excluir definitivamente
                </button>
              )}

              <button
                type="button"
                disabled={salvando}
                onClick={() => handleConfirmarRemocaoReserva('arquivar')}
                className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" /> Arquivar reserva
              </button>

              <button
                type="button"
                onClick={() => setReservaParaRemover(null)}
                className="w-full bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium py-2 rounded-xl text-xs cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
