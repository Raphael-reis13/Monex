'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Sidebar from '@/app/components/Sidebar'
import SeletorMesAno, { MESES_PT } from '@/app/components/SeletorMesAno'
import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbBudgetCategory,
  DbCardInvoice,
  DbCreditCard,
  DbReserve,
  DbTransaction,
  TransactionStatus,
  adicionarMeses,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  isStatusEfetivado,
  montarDataDiaNoMes,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'

const MESES_SIGLA = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']

type DirecaoCompromisso = 'A pagar' | 'A receber'
type TipoCompromisso = 'Despesa' | 'Cartão' | 'Receita'
type StatusCompromisso = 'Pago' | 'Recebido' | 'Pendente' | 'A vencer' | 'A receber' | 'Atrasado'
type OrigemCompromisso = 'Recorrente' | 'Fatura' | 'Avulso'

interface CompromissoUnificado {
  id: string
  fonte: 'transaction' | 'card_invoice'
  nome: string
  direcao: DirecaoCompromisso
  tipo: TipoCompromisso
  vencimento: string // YYYY-MM-DD
  valor: number
  saldoRestante: number
  status: StatusCompromisso
  origem: OrigemCompromisso
  vinculo: string
  tx?: DbTransaction
  card?: DbCreditCard
  faturaRefYear?: number
  faturaRefMonth?: number
  invoiceDb?: DbCardInvoice
  ehAntesDoFechamento?: boolean
}

function getStatusBadgeClasses(status: StatusCompromisso): string {
  switch (status) {
    case 'Pago':
    case 'Recebido':
      return 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
    case 'Pendente':
    case 'A vencer':
    case 'A receber':
      return 'bg-amber-500/15 text-amber-400 border border-amber-500/20'
    case 'Atrasado':
      return 'bg-red-500/15 text-red-400 border border-red-500/20'
  }
}

function calcularStatusAutomatico(
  isoDate: string,
  direcao: DirecaoCompromisso,
  hojeIso: string
): StatusCompromisso {
  if (!isoDate || !hojeIso) return direcao === 'A receber' ? 'A receber' : 'A vencer'
  const [ano, mes, dia] = isoDate.split('-').map(Number)
  const [hAno, hMes, hDia] = hojeIso.split('-').map(Number)
  const dataVenc = new Date(ano, mes - 1, dia)
  const dataHoje = new Date(hAno, hMes - 1, hDia)
  const diffDias = Math.round((dataVenc.getTime() - dataHoje.getTime()) / (1000 * 60 * 60 * 24))

  if (direcao === 'A receber') {
    return diffDias < 0 ? 'Pendente' : 'A receber'
  }
  if (diffDias < 0) return 'Atrasado'
  if (diffDias <= 3) return 'Pendente'
  return 'A vencer'
}

export default function PlanejamentoPage() {
  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [hojeIso, setHojeIso] = useState('')
  const [mesSelecionado, setMesSelecionado] = useState(0) // 0..11
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [periodoInicializado, setPeriodoInicializado] = useState(false)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])
  const [reservas, setReservas] = useState<DbReserve[]>([])

  // Filtros acumuláveis (multi-seleção) + período de vencimento
  const [filtrosTipo, setFiltrosTipo] = useState<TipoCompromisso[]>([])
  const [busca, setBusca] = useState('')
  const [filtrosStatus, setFiltrosStatus] = useState<StatusCompromisso[]>([])
  const [filtroDataInicio, setFiltroDataInicio] = useState('')
  const [filtroDataFim, setFiltroDataFim] = useState('')
  const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false)
  const [openColDropdown, setOpenColDropdown] = useState<'tipo' | 'vencimento' | 'status' | null>(
    null
  )

  // Mini-modal de ações dos 3 pontinhos
  const [compromissoSelecionado, setCompromissoSelecionado] =
    useState<CompromissoUnificado | null>(null)
  const [escopoExclusao, setEscopoExclusao] = useState<'este' | 'proximos'>('este')
  const [contaBaixaId, setContaBaixaId] = useState('')
  const [valorBaixa, setValorBaixa] = useState('')
  const [dataBaixa, setDataBaixa] = useState('')
  const [isContaBaixaOpen, setIsContaBaixaOpen] = useState(false)

  // Modal: Novo compromisso
  const [isModalNovoOpen, setIsModalNovoOpen] = useState(false)
  const [novoNome, setNovoNome] = useState('')
  const [novaDirecao, setNovaDirecao] = useState<DirecaoCompromisso>('A pagar')
  const [novoVencimento, setNovoVencimento] = useState('')
  const [novoValor, setNovoValor] = useState('')
  const [novaOrigem, setNovaOrigem] = useState<'Recorrente' | 'Avulso'>('Recorrente')
  const [novaContaId, setNovaContaId] = useState('')
  const [novaCategoriaId, setNovaCategoriaId] = useState('')

  // Dropdowns customizados do modal Novo Compromisso
  const [isModalOrigemOpen, setIsModalOrigemOpen] = useState(false)
  const [isModalContaOpen, setIsModalContaOpen] = useState(false)
  const [isModalCatOpen, setIsModalCatOpen] = useState(false)

  const statusDropdownRef = useRef<HTMLDivElement>(null)
  const modalOrigemRef = useRef<HTMLDivElement>(null)
  const modalContaRef = useRef<HTMLDivElement>(null)
  const modalCatRef = useRef<HTMLDivElement>(null)
  const contaBaixaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const agora = new Date()
    const iso = getHojeISO()
    setHojeIso(iso)
    setMesSelecionado(agora.getMonth())
    setAnoSelecionado(agora.getFullYear())
    setNovoVencimento(iso)
    setPeriodoInicializado(true)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as HTMLElement
      if (!target.closest('[data-plan-dropdown="true"]')) {
        setOpenColDropdown(null)
      }
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(target)) {
        setIsStatusDropdownOpen(false)
      }
      if (modalOrigemRef.current && !modalOrigemRef.current.contains(target)) {
        setIsModalOrigemOpen(false)
      }
      if (modalContaRef.current && !modalContaRef.current.contains(target)) {
        setIsModalContaOpen(false)
      }
      if (modalCatRef.current && !modalCatRef.current.contains(target)) {
        setIsModalCatOpen(false)
      }
      if (contaBaixaRef.current && !contaBaixaRef.current.contains(target)) {
        setIsContaBaixaOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const mostrarFeedback = (mensagem: string) => {
    setFeedbackToast(mensagem)
    window.setTimeout(() => {
      setFeedbackToast((atual) => (atual === mensagem ? null : atual))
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

    const [resContas, resCartoes, resFaturas, resTx, resCats, resRes] = await Promise.all([
      supabase
        .from('accounts')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase
        .from('credit_cards')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase.from('card_invoices').select('*'),
      fetchAllTransactions(supabase, {
        orderBy: [
          { column: 'date', ascending: true },
          { column: 'created_at', ascending: true },
        ],
      }),
      supabase
        .from('budget_categories')
        .select('*')
        .eq('is_archived', false)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase.from('reserves').select('*'),
    ])

    if (resContas.error) setErroGeral(resContas.error.message)
    else setContas((resContas.data as DbAccount[]) ?? [])

    if (!resCartoes.error) setCartoes((resCartoes.data as DbCreditCard[]) ?? [])
    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])
    if (!resTx.error) setTransacoes((resTx.data as DbTransaction[]) ?? [])
    if (!resCats.error) setCategorias((resCats.data as DbBudgetCategory[]) ?? [])
    if (!resRes.error) setReservas((resRes.data as DbReserve[]) ?? [])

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

  const saldosContas = useMemo(() => {
    const m: Record<string, number> = {}
    contas.forEach((c) => {
      m[c.id] = calcularSaldoRealConta(c, transacoes)
    })
    return m
  }, [contas, transacoes])

  const mapaFaturasPorId = useMemo(() => {
    const m: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      m[f.id] = f
    })
    return m
  }, [faturas])

  // Categorias hierárquicas para o modal Novo Compromisso
  const categoriasModal = useMemo(() => {
    const secao = novaDirecao === 'A receber' ? 'receita' : 'despesa'
    const filtradas = categorias.filter(
      (c) => c.section === secao && c.system_key !== 'cards_total'
    )
    const pais = filtradas.filter((c) => !c.parent_id)
    const filhosPorPai: Record<string, DbBudgetCategory[]> = {}
    filtradas.forEach((c) => {
      if (c.parent_id) {
        if (!filhosPorPai[c.parent_id]) filhosPorPai[c.parent_id] = []
        filhosPorPai[c.parent_id].push(c)
      }
    })
    const opcoes: { id: string; label: string; isChild: boolean }[] = []
    pais.forEach((pai) => {
      opcoes.push({ id: pai.id, label: pai.name, isChild: false })
      ;(filhosPorPai[pai.id] ?? []).forEach((f) => {
        opcoes.push({ id: f.id, label: `${pai.name} → ${f.name}`, isChild: true })
      })
    })
    return opcoes
  }, [categorias, novaDirecao])

  // Compromissos unificados (Movimentações planejadas + Faturas de cartões que vencem no mês)
  const compromissosDoMes = useMemo<CompromissoUnificado[]>(() => {
    if (!periodoInicializado) return []
    const prefixoMes = `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
    const lista: CompromissoUnificado[] = []

    // 1. Transações planejadas/recorrentes/pendentes do mês selecionado
    transacoes.forEach((tx) => {
      if (!tx.date.startsWith(prefixoMes)) return
      // Exclui compras no crédito (entram agrupadas na linha da fatura do cartão) e ajustes/operações internas
      if (tx.payment_method === 'credito' && tx.kind === 'despesa') return
      if (
        tx.kind === 'pagamento_fatura' ||
        tx.kind === 'credito_fatura' ||
        tx.kind === 'ajuste_saldo' ||
        tx.kind === 'transferencia_reserva' ||
        tx.kind === 'rendimento_reserva'
      ) {
        return
      }

      const deveMostrar = tx.show_in_planning || !isStatusEfetivado(tx.status)
      if (!deveMostrar) return

      const ehReceber =
        tx.kind === 'receita' ||
        tx.kind === 'reembolso_terceiro' ||
        tx.kind === 'resgate_reserva'
      const direcao: DirecaoCompromisso = ehReceber ? 'A receber' : 'A pagar'
      const tipo: TipoCompromisso = ehReceber ? 'Receita' : 'Despesa'

      let status: StatusCompromisso
      if (tx.status === 'pago') {
        status = 'Pago'
      } else if (tx.status === 'recebido') {
        status = 'Recebido'
      } else if (tx.status === 'concluida') {
        status = ehReceber ? 'Recebido' : 'Pago'
      } else if (tx.status === 'pendente') {
        status = 'Pendente'
      } else {
        status = calcularStatusAutomatico(tx.date, direcao, hojeIso)
      }

      const nomeConta = tx.account_id ? mapaContas[tx.account_id] || 'Conta' : 'Sem conta'
      const nomeDestinoConta = tx.destination_account_id
        ? mapaContas[tx.destination_account_id] || 'Conta'
        : null
      const nomeReserva = tx.reserve_id ? mapaReservas[tx.reserve_id] || 'Reserva' : null
      const vinculoLabel =
        tx.kind === 'aporte_reserva' && nomeReserva
          ? `${nomeConta} → ${nomeReserva}`
          : tx.kind === 'resgate_reserva' && nomeReserva
          ? `${nomeReserva} → ${nomeConta}`
          : tx.kind === 'transferencia' && nomeDestinoConta
          ? `${nomeConta} → ${nomeDestinoConta}`
          : nomeConta

      const valor = Number(tx.amount) || 0
      lista.push({
        id: `tx-${tx.id}`,
        fonte: 'transaction',
        nome: tx.description,
        direcao,
        tipo,
        vencimento: tx.date,
        valor,
        saldoRestante: isStatusEfetivado(tx.status) ? 0 : valor,
        status,
        origem: tx.recurring_rule_id ? 'Recorrente' : 'Avulso',
        vinculo: vinculoLabel,
        tx,
      })
    })

    // 2. Faturas de cartões que VENCEM neste mês (pelo ciclo, fatura de referência M-1 vence em M)
    const periodoFaturaRef = adicionarMeses(anoSelecionado, mesSelecionado + 1, -1)

    cartoes.forEach((card) => {
      const faturaDb = faturas.find(
        (f) =>
          f.card_id === card.id &&
          f.reference_year === periodoFaturaRef.year &&
          f.reference_month === periodoFaturaRef.month
      )

      const datasCalc = getDatasFatura(
        periodoFaturaRef.year,
        periodoFaturaRef.month,
        card.closing_day,
        card.due_day
      )
      const fechamentoIso = faturaDb?.closing_date || datasCalc.fechamentoIso
      const vencimentoIso = faturaDb?.due_date || datasCalc.vencimentoIso

      // Soma compras, estornos, adiantamentos e pagamentos dessa fatura direto de `transactions`
      const txsFatura = transacoes.filter((tx) => {
        if (tx.card_id !== card.id) return false
        if (tx.kind !== 'despesa' && tx.kind !== 'credito_fatura') return false
        const periodo =
          tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
            ? {
                year: mapaFaturasPorId[tx.invoice_id].reference_year,
                month: mapaFaturasPorId[tx.invoice_id].reference_month,
              }
            : calcularPeriodoFatura(tx.date, card.closing_day)
        return (
          periodo.year === periodoFaturaRef.year && periodo.month === periodoFaturaRef.month
        )
      })

      const txsPagamentos = transacoes.filter((tx) => {
        if (tx.kind !== 'pagamento_fatura' || tx.card_id !== card.id) return false
        if (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) return true
        if (tx.invoice_id && mapaFaturasPorId[tx.invoice_id]) {
          const inv = mapaFaturasPorId[tx.invoice_id]
          return (
            inv.reference_year === periodoFaturaRef.year &&
            inv.reference_month === periodoFaturaRef.month
          )
        }
        return false
      })

      const compras = txsFatura
        .filter((tx) => tx.kind === 'despesa')
        .reduce((acc, tx) => acc + Number(tx.amount), 0)
      const creditos = txsFatura
        .filter((tx) => tx.kind === 'credito_fatura')
        .reduce((acc, tx) => acc + Number(tx.amount), 0)
      const adiantamentos = txsPagamentos
        .filter((tx) => tx.notes === 'adiantamento' || tx.date < fechamentoIso)
        .reduce((acc, tx) => acc + Number(tx.amount), 0)
      const pagamentos = txsPagamentos
        .filter((tx) => tx.notes !== 'adiantamento' && tx.date >= fechamentoIso)
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      const faturaAtual = Math.max(0, compras - creditos - adiantamentos)
      const saldoAPagar = Math.max(0, faturaAtual - pagamentos)

      // Só exibe no planejamento se houve movimentação/valor na fatura
      if (compras <= 0.009 && faturaAtual <= 0.009 && pagamentos <= 0.009) return

      const ehAntesDoFechamento = Boolean(hojeIso && hojeIso < fechamentoIso)
      const estaPaga =
        (faturaAtual > 0 && saldoAPagar <= 0.009) ||
        (compras > 0 && faturaAtual <= 0.009 && !ehAntesDoFechamento)

      let statusFatura: StatusCompromisso
      if (estaPaga) {
        statusFatura = 'Pago'
      } else if (hojeIso && hojeIso > vencimentoIso) {
        statusFatura = 'Atrasado'
      } else if (hojeIso && hojeIso >= fechamentoIso) {
        statusFatura = 'Pendente'
      } else {
        statusFatura = 'A vencer'
      }

      const mesRefSigla = MESES_SIGLA[periodoFaturaRef.month - 1]
      lista.push({
        id: `card-${card.id}-${periodoFaturaRef.year}-${periodoFaturaRef.month}`,
        fonte: 'card_invoice',
        nome: `Fatura ${card.name} (${mesRefSigla}/${String(periodoFaturaRef.year).slice(2)})`,
        direcao: 'A pagar',
        tipo: 'Cartão',
        vencimento: vencimentoIso,
        valor: faturaAtual > 0 ? faturaAtual : compras,
        saldoRestante: saldoAPagar,
        status: statusFatura,
        origem: 'Fatura',
        vinculo: card.name,
        card,
        faturaRefYear: periodoFaturaRef.year,
        faturaRefMonth: periodoFaturaRef.month,
        invoiceDb: faturaDb,
        ehAntesDoFechamento,
      })
    })

    return lista.sort((a, b) => a.vencimento.localeCompare(b.vencimento))
  }, [
    periodoInicializado,
    anoSelecionado,
    mesSelecionado,
    transacoes,
    cartoes,
    faturas,
    hojeIso,
    mapaContas,
    mapaReservas,
    mapaFaturasPorId,
  ])

  // KPIs dinâmicos do mês
  const kpis = useMemo(() => {
    const aPagarItems = compromissosDoMes.filter((c) => c.direcao === 'A pagar')
    const totalAPagar = aPagarItems.reduce((acc, c) => acc + c.valor, 0)
    const totalPago = aPagarItems
      .filter((c) => c.status === 'Pago')
      .reduce((acc, c) => acc + c.valor, 0)
    const totalPendente = aPagarItems
      .filter((c) => c.status !== 'Pago')
      .reduce((acc, c) => acc + c.saldoRestante, 0)

    const proximoEmAberto = aPagarItems.find(
      (c) => c.status === 'Atrasado' || c.status === 'Pendente' || c.status === 'A vencer'
    )

    const proximoLabel = proximoEmAberto
      ? `${proximoEmAberto.nome} • ${formatarDataCurtaBR(proximoEmAberto.vencimento)}`
      : aPagarItems.length > 0
      ? 'Tudo quitado'
      : 'Sem vencimentos'

    return { totalAPagar, totalPago, totalPendente, proximoLabel }
  }, [compromissosDoMes])

  // Helpers de toggle multi-seleção para Tipo e Status
  const toggleFiltroTipo = (tipo: TipoCompromisso) => {
    setFiltrosTipo((prev) =>
      prev.includes(tipo) ? prev.filter((t) => t !== tipo) : [...prev, tipo]
    )
  }

  const toggleFiltroStatus = (st: StatusCompromisso) => {
    setFiltrosStatus((prev) =>
      prev.includes(st) ? prev.filter((s) => s !== st) : [...prev, st]
    )
  }

  const limparTodosFiltros = () => {
    setFiltrosTipo([])
    setFiltrosStatus([])
    setFiltroDataInicio('')
    setFiltroDataFim('')
    setBusca('')
  }

  const temFiltroAtivo =
    filtrosTipo.length > 0 ||
    filtrosStatus.length > 0 ||
    Boolean(filtroDataInicio) ||
    Boolean(filtroDataFim) ||
    Boolean(busca.trim())

  // Lista filtrada pela barra de filtros e cabeçalhos de coluna
  const compromissosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return compromissosDoMes.filter((item) => {
      if (filtrosTipo.length > 0 && !filtrosTipo.includes(item.tipo)) return false
      if (filtrosStatus.length > 0 && !filtrosStatus.includes(item.status)) return false
      if (filtroDataInicio && item.vencimento < filtroDataInicio) return false
      if (filtroDataFim && item.vencimento > filtroDataFim) return false
      if (termo) {
        const texto = `${item.nome} ${item.tipo} ${item.origem} ${item.vinculo}`.toLowerCase()
        if (!texto.includes(termo)) return false
      }
      return true
    })
  }, [compromissosDoMes, filtrosTipo, filtrosStatus, filtroDataInicio, filtroDataFim, busca])

  const statusAutomaticoPreview = useMemo(
    () => calcularStatusAutomatico(novoVencimento, novaDirecao, hojeIso),
    [novoVencimento, novaDirecao, hojeIso]
  )

  const abrirModalNovo = () => {
    const diaPadrao = hojeIso ? Number(hojeIso.split('-')[2]) : 15
    const dataPadrao = montarDataDiaNoMes(anoSelecionado, mesSelecionado + 1, diaPadrao)
    setNovoNome('')
    setNovaDirecao('A pagar')
    setNovoVencimento(dataPadrao)
    setNovoValor('')
    setNovaOrigem('Recorrente')
    setNovaContaId(contas[0]?.id || '')
    const catPadrao = categorias.find(
      (c) => c.section === 'despesa' && c.system_key === 'misc_expense'
    )
    setNovaCategoriaId(catPadrao?.id || '')
    setIsModalNovoOpen(true)
  }

  const handleTrocarDirecaoModal = (dir: DirecaoCompromisso) => {
    setNovaDirecao(dir)
    const secao = dir === 'A receber' ? 'receita' : 'despesa'
    const padrao = categorias.find(
      (c) =>
        c.section === secao &&
        (c.system_key === 'misc_expense' || c.system_key === 'misc_income')
    )
    setNovaCategoriaId(padrao?.id || '')
  }

  const handleSalvarNovoCompromisso = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !novoNome.trim() || !novaContaId) return
    const valorNum = parseValorBR(novoValor)
    if (valorNum <= 0 || !novoVencimento) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const userId = session.user.id
    const kindDb = novaDirecao === 'A receber' ? 'receita' : 'despesa'
    const [anoIni, mesIni, diaIni] = novoVencimento.split('-').map(Number)
    const totalOcorrencias = novaOrigem === 'Recorrente' ? 24 : 1

    let recurringRuleId: string | null = null
    if (novaOrigem === 'Recorrente') {
      const { data: rule, error: errRule } = await supabase
        .from('recurring_rules')
        .insert({
          user_id: userId,
          description: novoNome.trim(),
          direction: kindDb,
          default_amount: valorNum,
          day_of_month: diaIni || 1,
          category_id: novaCategoriaId || null,
          account_id: novaContaId,
          is_fixed: true,
          total_occurrences: null, // Contínuo: janela deslizante de 24 meses!
          start_date: novoVencimento,
        })
        .select('id')
        .single()

      if (errRule) {
        setSalvando(false)
        setErroGeral('Erro ao criar regra de recorrência: ' + errRule.message)
        return
      }
      recurringRuleId = rule?.id || null
    }

    const hojeAtual = getHojeISO()
    const registros = Array.from({ length: totalOcorrencias }, (_, idx) => {
      const p = adicionarMeses(anoIni, mesIni, idx)
      const dataOc = idx === 0 ? novoVencimento : montarDataDiaNoMes(p.year, p.month, diaIni || 1)
      let statusDb: TransactionStatus
      if (kindDb === 'receita') {
        statusDb = dataOc < hojeAtual ? 'pendente' : 'a_receber'
      } else {
        statusDb = dataOc < hojeAtual ? 'atrasado' : 'a_vencer'
      }

      return {
        user_id: userId,
        kind: kindDb,
        description: novoNome.trim(),
        amount: valorNum,
        date: dataOc,
        paid_date: null,
        status: statusDb,
        payment_method: 'transferencia',
        account_id: novaContaId,
        category_id: novaCategoriaId || null,
        recurring_rule_id: recurringRuleId,
        show_in_planning: true,
        notes: novaOrigem === 'Recorrente' ? 'Compromisso recorrente (Planejamento)' : null,
      }
    })

    const { error } = await supabase.from('transactions').insert(registros)
    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao salvar compromisso: ' + error.message)
      return
    }

    if (anoIni !== anoSelecionado || mesIni - 1 !== mesSelecionado) {
      setAnoSelecionado(anoIni)
      setMesSelecionado(mesIni - 1)
    }

    setIsModalNovoOpen(false)
    mostrarFeedback(
      novaOrigem === 'Recorrente'
        ? `Compromisso recorrente "${novoNome.trim()}" projetado por 24 meses!`
        : `Compromisso "${novoNome.trim()}" adicionado ao planejamento.`
    )
    await carregarDados()
  }

  const abrirAcoesCompromisso = (item: CompromissoUnificado) => {
    setCompromissoSelecionado(item)
    setEscopoExclusao('este')
    setIsContaBaixaOpen(false)
    setValorBaixa((item.saldoRestante > 0 ? item.saldoRestante : item.valor).toFixed(2).replace('.', ','))
    setDataBaixa(getHojeISO())
    if (item.fonte === 'card_invoice' && item.card) {
      setContaBaixaId(item.card.linked_account_id || contas[0]?.id || '')
    } else if (item.tx?.account_id) {
      setContaBaixaId(item.tx.account_id)
    } else {
      setContaBaixaId(contas[0]?.id || '')
    }
  }

  const handleConfirmarBaixaCompromisso = async () => {
    if (!supabase || !compromissoSelecionado) return
    const dataEfetiva = dataBaixa || getHojeISO()
    const valorInformado = parseValorBR(valorBaixa)
    if (compromissoSelecionado.fonte === 'card_invoice' && valorInformado <= 0) return

    setSalvando(true)

    if (
      compromissoSelecionado.fonte === 'card_invoice' &&
      compromissoSelecionado.card &&
      compromissoSelecionado.faturaRefYear &&
      compromissoSelecionado.faturaRefMonth
    ) {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!session) {
        setSalvando(false)
        return
      }

      const card = compromissoSelecionado.card
      const contaPgto = contaBaixaId || card.linked_account_id
      const datasFat = getDatasFatura(
        compromissoSelecionado.faturaRefYear,
        compromissoSelecionado.faturaRefMonth,
        card.closing_day,
        card.due_day
      )

      let invoiceId = compromissoSelecionado.invoiceDb?.id || null
      if (!invoiceId) {
        const { data: invData, error: errInv } = await supabase
          .from('card_invoices')
          .upsert(
            {
              user_id: session.user.id,
              card_id: card.id,
              reference_year: compromissoSelecionado.faturaRefYear,
              reference_month: compromissoSelecionado.faturaRefMonth,
              closing_date: datasFat.fechamentoIso,
              due_date: datasFat.vencimentoIso,
              status: 'aberta',
            },
            { onConflict: 'card_id,reference_year,reference_month' }
          )
          .select('id')
          .single()

        if (errInv || !invData) {
          setSalvando(false)
          setErroGeral('Erro ao preparar fatura: ' + (errInv?.message || ''))
          return
        }
        invoiceId = invData.id
      }

      const valorPagar = valorInformado
      const ehAdiant = Boolean(compromissoSelecionado.ehAntesDoFechamento)
      const quitouFatura = !ehAdiant && valorPagar + 0.01 >= compromissoSelecionado.saldoRestante
      const novoPaidAmount =
        (compromissoSelecionado.valor - compromissoSelecionado.saldoRestante) +
        (ehAdiant ? 0 : valorPagar)
      const mesSigla = MESES_SIGLA[compromissoSelecionado.faturaRefMonth - 1]
      const anoCurto = String(compromissoSelecionado.faturaRefYear).slice(2)

      const [resInv, resTx] = await Promise.all([
        supabase
          .from('card_invoices')
          .update({
            status: ehAdiant ? 'aberta' : quitouFatura ? 'paga' : 'parcial',
            paid_amount: novoPaidAmount,
            paid_at: ehAdiant ? null : dataEfetiva,
            paid_from_account_id: contaPgto,
          })
          .eq('id', invoiceId),
        supabase.from('transactions').insert({
          user_id: session.user.id,
          kind: 'pagamento_fatura',
          description: `${ehAdiant ? 'Adiantamento' : 'Pagamento'} fatura ${card.name} (${mesSigla}/${anoCurto})`,
          amount: valorPagar,
          date: dataEfetiva,
          paid_date: dataEfetiva,
          status: 'pago',
          payment_method: 'transferencia',
          account_id: contaPgto,
          card_id: card.id,
          invoice_id: invoiceId,
          show_in_planning: false,
          notes: ehAdiant ? 'adiantamento' : 'pagamento',
        }),
      ])

      setSalvando(false)
      if (resInv.error || resTx.error) {
        setErroGeral(
          'Erro ao pagar fatura: ' + (resInv.error?.message || resTx.error?.message)
        )
        return
      }

      setCompromissoSelecionado(null)
      mostrarFeedback(
        ehAdiant
          ? `Adiantamento de ${formatarMoedaBR(valorPagar)} abatido da ${compromissoSelecionado.nome}!`
          : `Pagamento de ${formatarMoedaBR(valorPagar)} registrado em ${compromissoSelecionado.nome}!`
      )
      await carregarDados()
      return
    }

    // Compromisso normal (`transactions`): atualiza status + valor + data efetiva da baixa!
    if (compromissoSelecionado.tx) {
      const tx = compromissoSelecionado.tx
      const ehConcluidaKind =
        tx.kind === 'aporte_reserva' ||
        tx.kind === 'resgate_reserva' ||
        tx.kind === 'transferencia'
      const novoStatus: TransactionStatus = ehConcluidaKind
        ? 'concluida'
        : compromissoSelecionado.direcao === 'A receber'
        ? 'recebido'
        : 'pago'
      const valorFinal = valorInformado > 0 ? valorInformado : Number(tx.amount)

      const { error } = await supabase
        .from('transactions')
        .update({
          status: novoStatus,
          amount: valorFinal,
          date: dataEfetiva,
          paid_date: dataEfetiva,
          account_id: contaBaixaId || tx.account_id,
        })
        .eq('id', tx.id)

      setSalvando(false)
      if (error) {
        setErroGeral('Erro ao confirmar compromisso: ' + error.message)
        return
      }

      setCompromissoSelecionado(null)
      const acaoTexto =
        tx.kind === 'aporte_reserva'
          ? 'efetivado na reserva'
          : tx.kind === 'resgate_reserva'
          ? 'resgatado para a conta'
          : novoStatus === 'recebido'
          ? 'marcado como Recebido'
          : 'marcado como Pago'
      mostrarFeedback(
        `"${tx.description}" ${acaoTexto} em ${formatarDataCurtaBR(dataEfetiva)} • saldos atualizados!`
      )
      await carregarDados()
    }
  }

  const handleAlterarStatusPendente = async (novoStatusDb: TransactionStatus) => {
    if (!supabase || !compromissoSelecionado) return
    setSalvando(true)

    if (compromissoSelecionado.fonte === 'card_invoice' && compromissoSelecionado.invoiceDb) {
      // Estorna o(s) pagamento(s) da fatura
      const invId = compromissoSelecionado.invoiceDb.id
      const [resDel, resInv] = await Promise.all([
        supabase
          .from('transactions')
          .delete()
          .eq('invoice_id', invId)
          .eq('kind', 'pagamento_fatura'),
        supabase
          .from('card_invoices')
          .update({
            status: 'aberta',
            paid_amount: 0,
            paid_at: null,
          })
          .eq('id', invId),
      ])

      setSalvando(false)
      if (resDel.error || resInv.error) {
        setErroGeral(
          'Erro ao estornar pagamento: ' + (resDel.error?.message || resInv.error?.message)
        )
        return
      }
      setCompromissoSelecionado(null)
      mostrarFeedback(`Pagamento de ${compromissoSelecionado.nome} estornado para pendente.`)
      await carregarDados()
      return
    }

    if (compromissoSelecionado.tx) {
      const { error } = await supabase
        .from('transactions')
        .update({
          status: novoStatusDb,
          paid_date: null,
        })
        .eq('id', compromissoSelecionado.tx.id)

      setSalvando(false)
      if (error) {
        setErroGeral('Erro ao atualizar status: ' + error.message)
        return
      }

      setCompromissoSelecionado(null)
      mostrarFeedback(`Status de "${compromissoSelecionado.nome}" atualizado.`)
      await carregarDados()
    }
  }

  const handleExcluirCompromisso = async () => {
    if (!supabase || !compromissoSelecionado?.tx) return
    setSalvando(true)
    const tx = compromissoSelecionado.tx

    let error = null
    if (escopoExclusao === 'proximos' && tx.recurring_rule_id) {
      const [resDel, resRule] = await Promise.all([
        supabase
          .from('transactions')
          .delete()
          .eq('recurring_rule_id', tx.recurring_rule_id)
          .gte('date', tx.date),
        supabase
          .from('recurring_rules')
          .update({ is_active: false, end_date: tx.date })
          .eq('id', tx.recurring_rule_id),
      ])
      error = resDel.error || resRule.error
    } else {
      const res = await supabase.from('transactions').delete().eq('id', tx.id)
      error = res.error
    }

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao excluir compromisso: ' + error.message)
      return
    }

    setCompromissoSelecionado(null)
    mostrarFeedback(
      escopoExclusao === 'proximos'
        ? `Recorrência "${tx.description}" cancelada a partir deste mês.`
        : `Compromisso "${tx.description}" removido.`
    )
    await carregarDados()
  }

  const contaModalObj = contas.find((c) => c.id === novaContaId)
  const categoriaModalLabel =
    categoriasModal.find((c) => c.id === novaCategoriaId)?.label || 'Sem categoria'

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      {/* Sidebar Fixa Flutuante / Nav Mobile */}
      <Sidebar />

      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full gap-3">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Planejamento</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Acompanhe contas, vencimentos, faturas e recebimentos do mês sem alterar o saldo real antes da confirmação.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SeletorMesAno
                mes={mesSelecionado}
                ano={anoSelecionado}
                onChange={(novoMes, novoAno) => {
                  setMesSelecionado(novoMes)
                  setAnoSelecionado(novoAno)
                }}
              />

              <button
                type="button"
                onClick={abrirModalNovo}
                className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Novo compromisso
              </button>
            </div>
          </header>

          {erroGeral && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2 rounded-xl text-xs flex items-center justify-between shrink-0">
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

          {/* 4 Cards de Resumo (KPIs) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 shrink-0">
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                A pagar no mês
              </span>
              <h3 className="text-lg font-bold text-red-400 mt-1 tabular-nums">
                {formatarMoedaBR(kpis.totalAPagar)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Pago / confirmado
              </span>
              <h3 className="text-lg font-bold text-emerald-400 mt-1 tabular-nums">
                {formatarMoedaBR(kpis.totalPago)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Pendente
              </span>
              <h3 className="text-lg font-bold text-amber-400 mt-1 tabular-nums">
                {formatarMoedaBR(kpis.totalPendente)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Próximo vencimento
              </span>
              <h3
                className="text-lg font-bold text-blue-400 mt-1 truncate"
                title={kpis.proximoLabel}
              >
                {kpis.proximoLabel}
              </h3>
            </div>
          </div>

          {/* Barra de Filtros */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFiltrosTipo([])}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                  filtrosTipo.length === 0
                    ? 'bg-[#1f2937] border-blue-500/50 text-white shadow-sm'
                    : 'bg-[#111827] border-gray-800/80 text-gray-400 hover:text-white hover:border-gray-700'
                }`}
              >
                Todos
              </button>
              {(['Despesa', 'Cartão', 'Receita'] as const).map((tipoAba) => {
                const isActive = filtrosTipo.includes(tipoAba)
                return (
                  <button
                    key={tipoAba}
                    type="button"
                    onClick={() => toggleFiltroTipo(tipoAba)}
                    title="Clique para adicionar ou remover este tipo do filtro"
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#1f2937] border-blue-500/50 text-white shadow-sm'
                        : 'bg-[#111827] border-gray-800/80 text-gray-400 hover:text-white hover:border-gray-700'
                    }`}
                  >
                    {tipoAba}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 flex-1 min-w-0">
              <div className="relative flex-1 max-w-md min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar compromisso..."
                  className="w-full bg-[#111827] border border-gray-800/80 rounded-xl px-3 py-1.5 pl-8 text-white text-xs focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>

              <div className="relative shrink-0" ref={statusDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsStatusDropdownOpen((prev) => !prev)}
                  className={`bg-[#111827] border px-3.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer min-w-[148px] justify-between ${
                    filtrosStatus.length > 0
                      ? 'border-blue-500/50 text-blue-300'
                      : 'border-gray-800/80 hover:border-gray-700 text-gray-200'
                  }`}
                >
                  <span className="truncate">
                    {filtrosStatus.length === 0
                      ? 'Status: Todos'
                      : filtrosStatus.length === 1
                      ? `Status: ${filtrosStatus[0]}`
                      : `Status (${filtrosStatus.length})`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                </button>

                {isStatusDropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-52 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 space-y-1">
                    <div className="grid grid-cols-2 gap-1 pb-1.5 border-b border-gray-700/80">
                      <button
                        type="button"
                        onClick={() =>
                          setFiltrosStatus(['Pendente', 'A vencer', 'A receber', 'Atrasado'])
                        }
                        className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-medium cursor-pointer"
                      >
                        Em aberto
                      </button>
                      <button
                        type="button"
                        onClick={() => setFiltrosStatus(['Pago', 'Recebido'])}
                        className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-medium cursor-pointer"
                      >
                        Quitados
                      </button>
                    </div>
                    {(
                      [
                        'Atrasado',
                        'Pendente',
                        'A vencer',
                        'A receber',
                        'Pago',
                        'Recebido',
                      ] as StatusCompromisso[]
                    ).map((st) => {
                      const marcado = filtrosStatus.includes(st)
                      return (
                        <label
                          key={st}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                            marcado
                              ? 'bg-blue-600/20 text-blue-300 font-medium'
                              : 'text-gray-200 hover:bg-gray-700/80'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={marcado}
                            onChange={() => toggleFiltroStatus(st)}
                            className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer"
                          />
                          <span>{st}</span>
                        </label>
                      )
                    })}
                    {filtrosStatus.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFiltrosStatus([])}
                        className="w-full mt-1 pt-1.5 border-t border-gray-700/80 text-center text-[11px] text-gray-400 hover:text-white cursor-pointer"
                      >
                        Limpar status
                      </button>
                    )}
                  </div>
                )}
              </div>

              {temFiltroAtivo && (
                <button
                  type="button"
                  onClick={limparTodosFiltros}
                  className="px-2.5 py-1.5 rounded-xl bg-gray-800/80 hover:bg-gray-700 border border-gray-700 text-[11px] text-gray-300 hover:text-white flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" /> Limpar filtros
                </button>
              )}
            </div>
          </div>

          {/* Tabela Principal de Compromissos */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#111827] z-20 border-b border-gray-800">
                  <tr className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                    <th className="py-2.5 px-4">Compromisso</th>

                    {/* Filtro coluna: Tipo (multi-seleção) */}
                    <th className="py-2.5 px-4 relative" data-plan-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenColDropdown(openColDropdown === 'tipo' ? null : 'tipo')
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtrosTipo.length > 0 ? 'text-blue-400' : ''
                        }`}
                      >
                        Tipo{filtrosTipo.length > 0 ? ` (${filtrosTipo.length})` : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>
                      {openColDropdown === 'tipo' && (
                        <div className="absolute left-4 top-full mt-1 w-44 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 normal-case font-normal space-y-0.5">
                          {(['Despesa', 'Cartão', 'Receita'] as TipoCompromisso[]).map((tp) => {
                            const marcado = filtrosTipo.includes(tp)
                            return (
                              <label
                                key={tp}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                  marcado
                                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700/80'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() => toggleFiltroTipo(tp)}
                                  className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer"
                                />
                                <span>{tp}</span>
                              </label>
                            )
                          })}
                          {filtrosTipo.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setFiltrosTipo([])}
                              className="w-full mt-1 pt-1.5 border-t border-gray-700/80 text-center text-[11px] text-gray-400 hover:text-white cursor-pointer"
                            >
                              Limpar tipo
                            </button>
                          )}
                        </div>
                      )}
                    </th>

                    {/* Filtro coluna: Vencimento (período inicial e final) */}
                    <th className="py-2.5 px-4 relative" data-plan-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenColDropdown(
                            openColDropdown === 'vencimento' ? null : 'vencimento'
                          )
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtroDataInicio || filtroDataFim ? 'text-blue-400' : ''
                        }`}
                      >
                        Vencimento
                        {filtroDataInicio || filtroDataFim ? ' •' : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>
                      {openColDropdown === 'vencimento' && (
                        <div className="absolute left-4 top-full mt-1 w-56 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-3 z-30 normal-case font-normal space-y-2.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            Filtrar período de vencimento
                          </p>
                          <div>
                            <label className="block text-[10px] text-gray-400 mb-1">De</label>
                            <input
                              type="date"
                              value={filtroDataInicio}
                              onChange={(e) => setFiltroDataInicio(e.target.value)}
                              className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-gray-400 mb-1">Até</label>
                            <input
                              type="date"
                              value={filtroDataFim}
                              onChange={(e) => setFiltroDataFim(e.target.value)}
                              className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                            />
                          </div>
                          <div className="flex items-center justify-between pt-1 border-t border-gray-700/80">
                            <button
                              type="button"
                              onClick={() => {
                                setFiltroDataInicio('')
                                setFiltroDataFim('')
                              }}
                              className="text-[11px] text-gray-400 hover:text-white cursor-pointer"
                            >
                              Limpar período
                            </button>
                            <button
                              type="button"
                              onClick={() => setOpenColDropdown(null)}
                              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium cursor-pointer"
                            >
                              Aplicar
                            </button>
                          </div>
                        </div>
                      )}
                    </th>

                    <th className="py-2.5 px-4">Valor</th>

                    {/* Filtro coluna: Status (multi-seleção + Em aberto / Quitados) */}
                    <th className="py-2.5 px-4 relative" data-plan-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenColDropdown(openColDropdown === 'status' ? null : 'status')
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtrosStatus.length > 0 ? 'text-blue-400' : ''
                        }`}
                      >
                        Status{filtrosStatus.length > 0 ? ` (${filtrosStatus.length})` : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>
                      {openColDropdown === 'status' && (
                        <div className="absolute left-4 top-full mt-1 w-52 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 normal-case font-normal space-y-1">
                          <div className="grid grid-cols-2 gap-1 pb-1.5 border-b border-gray-700/80">
                            <button
                              type="button"
                              onClick={() =>
                                setFiltrosStatus(['Pendente', 'A vencer', 'A receber', 'Atrasado'])
                              }
                              className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-medium cursor-pointer"
                            >
                              Em aberto
                            </button>
                            <button
                              type="button"
                              onClick={() => setFiltrosStatus(['Pago', 'Recebido'])}
                              className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-medium cursor-pointer"
                            >
                              Quitados
                            </button>
                          </div>
                          {(
                            [
                              'Atrasado',
                              'Pendente',
                              'A vencer',
                              'A receber',
                              'Pago',
                              'Recebido',
                            ] as StatusCompromisso[]
                          ).map((st) => {
                            const marcado = filtrosStatus.includes(st)
                            return (
                              <label
                                key={st}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                  marcado
                                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700/80'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() => toggleFiltroStatus(st)}
                                  className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer"
                                />
                                <span>{st}</span>
                              </label>
                            )
                          })}
                          {filtrosStatus.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setFiltrosStatus([])}
                              className="w-full mt-1 pt-1.5 border-t border-gray-700/80 text-center text-[11px] text-gray-400 hover:text-white cursor-pointer"
                            >
                              Limpar status
                            </button>
                          )}
                        </div>
                      )}
                    </th>

                    <th className="py-2.5 px-4">Origem / Destino</th>
                    <th className="py-2.5 px-4 text-right w-14"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/50 text-xs">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-16 text-center text-gray-500">
                        Carregando compromissos...
                      </td>
                    </tr>
                  ) : compromissosFiltrados.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-16 text-center text-gray-500">
                        <Calendar className="w-7 h-7 mx-auto mb-2 text-gray-600" />
                        <p className="text-xs font-medium text-gray-400">
                          Nenhum compromisso encontrado para {MESES_PT[mesSelecionado]} de{' '}
                          {anoSelecionado}.
                        </p>
                        <p className="text-[11px] text-gray-500 mt-1">
                          Faturas de cartão, recorrências e contas pendentes aparecem automaticamente aqui — ou clique em &ldquo;+ Novo compromisso&rdquo;.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    compromissosFiltrados.map((item) => (
                      <tr
                        key={item.id}
                        className="hover:bg-gray-800/35 transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-white">{item.nome}</div>
                        </td>
                        <td className="py-2.5 px-4 text-gray-400">{item.tipo}</td>
                        <td className="py-2.5 px-4 text-gray-300 tabular-nums">
                          {formatarDataCurtaBR(item.vencimento)}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-semibold tabular-nums ${
                            item.direcao === 'A receber' ? 'text-emerald-400' : 'text-white'
                          }`}
                        >
                          {item.direcao === 'A receber' ? '+ ' : ''}
                          {formatarMoedaBR(item.valor)}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-flex items-center px-3 py-0.5 rounded-full text-[11px] font-medium min-w-[82px] justify-center ${getStatusBadgeClasses(
                              item.status
                            )}`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-gray-400">
                          <span>{item.origem}</span>
                          <span className="text-gray-600"> • </span>
                          <span className="text-gray-500">{item.vinculo}</span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => abrirAcoesCompromisso(item)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-colors cursor-pointer"
                            aria-label={`Ações para ${item.nome}`}
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Card Informativo Inferior */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl px-5 py-3.5 shrink-0">
            <h3 className="text-xs font-semibold text-white mb-1.5">
              Como o Planejamento conversa com o restante do sistema
            </h3>
            <ul className="space-y-1 text-[11px] text-gray-400">
              <li>• Compromisso pendente ou a vencer → entra apenas no saldo projetado.</li>
              <li>• Ao marcar como pago/recebido → atualiza a data para o dia da confirmação e passa a afetar o saldo real.</li>
              <li>• Faturas vêm automaticamente de Cartões; recorrências contínuas renovam a janela de 24 meses a cada virada de mês.</li>
            </ul>
          </div>
        </div>
      </main>

      {/* Toast */}
      {feedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-emerald-500/40 text-gray-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* MINI MODAL: AÇÕES DOS 3 PONTINHOS */}
      {compromissoSelecionado && (
        <div
          onClick={() => setCompromissoSelecionado(null)}
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-2xl w-full max-w-sm p-5 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-3">
              <div className="pr-2">
                <h3 className="text-sm font-bold text-white leading-snug">
                  {compromissoSelecionado.nome}
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {formatarMoedaBR(compromissoSelecionado.valor)} • Vence{' '}
                  {formatarDataCurtaBR(compromissoSelecionado.vencimento)} •{' '}
                  {compromissoSelecionado.tipo === 'Cartão' ? 'Cartão ' : 'Conta '}
                  {compromissoSelecionado.vinculo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompromissoSelecionado(null)}
                className="text-gray-400 hover:text-white p-0.5 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between bg-[#1f2937]/50 border border-gray-800 px-3 py-2 rounded-xl mb-3">
              <span className="text-[11px] text-gray-400">Status atual</span>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium ${getStatusBadgeClasses(
                  compromissoSelecionado.status
                )}`}
              >
                {compromissoSelecionado.status}
              </span>
            </div>

            {/* Seletor de Conta + Valor (para fatura) + Data + Alerta de saldo insuficiente */}
            {compromissoSelecionado.status !== 'Pago' &&
              compromissoSelecionado.status !== 'Recebido' && (() => {
                const saldoContaBaixa = contaBaixaId ? saldosContas[contaBaixaId] ?? 0 : 0
                const valorOperacao =
                  compromissoSelecionado.fonte === 'card_invoice'
                    ? parseValorBR(valorBaixa)
                    : compromissoSelecionado.valor
                const ehSaida = compromissoSelecionado.direcao === 'A pagar'
                const ficaraNegativo =
                  ehSaida && Boolean(contaBaixaId) && valorOperacao > saldoContaBaixa

                return (
                  <div className="space-y-2.5 mb-3">
                    <div className="relative" ref={contaBaixaRef}>
                      <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        {compromissoSelecionado.direcao === 'A receber'
                          ? 'Receber na conta'
                          : 'Pagar usando a conta'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsContaBaixaOpen((v) => !v)}
                        className={`w-full bg-[#1f2937] border rounded-xl px-3 py-2 text-white text-xs flex items-center justify-between cursor-pointer transition-colors ${
                          ficaraNegativo
                            ? 'border-amber-500/80 ring-1 ring-amber-500/35'
                            : 'border-gray-700/80 hover:border-gray-600'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Wallet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="truncate">
                            {contaBaixaId
                              ? `${mapaContas[contaBaixaId] || 'Conta'} (Saldo: ${formatarMoedaBR(
                                  saldoContaBaixa
                                )})`
                              : 'Selecione a conta'}
                          </span>
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      </button>
                      {isContaBaixaOpen && (
                        <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                          {contas.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setContaBaixaId(c.id)
                                setIsContaBaixaOpen(false)
                              }}
                              className={`w-full text-left px-3 py-1.5 text-xs cursor-pointer flex justify-between gap-2 ${
                                contaBaixaId === c.id
                                  ? 'bg-blue-600/25 text-blue-400 font-medium'
                                  : 'text-gray-200 hover:bg-gray-700'
                              }`}
                            >
                              <span className="truncate">{c.name}</span>
                              <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                {formatarMoedaBR(saldosContas[c.id] ?? 0)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div
                      className={`grid ${
                        compromissoSelecionado.fonte === 'card_invoice'
                          ? 'grid-cols-2'
                          : 'grid-cols-1'
                      } gap-2.5`}
                    >
                      {compromissoSelecionado.fonte === 'card_invoice' && (
                        <div>
                          <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                            Valor a {compromissoSelecionado.ehAntesDoFechamento ? 'adiantar' : 'pagar'} (R$)
                          </label>
                          <input
                            type="text"
                            value={valorBaixa}
                            onChange={(e) => setValorBaixa(e.target.value)}
                            className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                          Data do {compromissoSelecionado.direcao === 'A receber' ? 'recebimento' : 'pagamento'}
                        </label>
                        <input
                          type="date"
                          value={dataBaixa}
                          onChange={(e) => setDataBaixa(e.target.value)}
                          className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                        />
                      </div>
                    </div>

                    {ficaraNegativo && (
                      <div className="bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>
                          Atenção: o saldo da conta <strong>{mapaContas[contaBaixaId]}</strong> ficará negativo em{' '}
                          <strong>{formatarMoedaBR(saldoContaBaixa - valorOperacao)}</strong>. Você ainda pode confirmar se desejar.
                        </span>
                      </div>
                    )}
                  </div>
                )
              })()}

            <div className="space-y-2">
              {compromissoSelecionado.status !== 'Pago' &&
              compromissoSelecionado.status !== 'Recebido' ? (
                <button
                  type="button"
                  disabled={salvando}
                  onClick={handleConfirmarBaixaCompromisso}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium py-2.5 px-3.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {salvando
                    ? 'Confirmando...'
                    : compromissoSelecionado.direcao === 'A receber'
                    ? 'Confirmar recebimento'
                    : compromissoSelecionado.tipo === 'Cartão'
                    ? compromissoSelecionado.ehAntesDoFechamento
                      ? 'Confirmar adiantamento'
                      : 'Confirmar pagamento da fatura'
                    : 'Confirmar pagamento'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={salvando}
                  onClick={() =>
                    handleAlterarStatusPendente(
                      compromissoSelecionado.direcao === 'A receber' ? 'a_receber' : 'pendente'
                    )
                  }
                  className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium py-2.5 px-3.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {compromissoSelecionado.direcao === 'A receber'
                    ? 'Voltar para A receber'
                    : 'Voltar para Pendente'}
                </button>
              )}

              {compromissoSelecionado.fonte === 'transaction' &&
                compromissoSelecionado.status !== 'Pendente' &&
                compromissoSelecionado.status !== 'Pago' &&
                compromissoSelecionado.status !== 'Recebido' && (
                  <button
                    type="button"
                    disabled={salvando}
                    onClick={() => handleAlterarStatusPendente('pendente')}
                    className="w-full bg-[#1f2937] hover:bg-gray-700 text-gray-200 font-medium py-2 px-3.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    Marcar como Pendente
                  </button>
                )}

              {compromissoSelecionado.fonte === 'transaction' && compromissoSelecionado.tx && (
                <>
                  {compromissoSelecionado.tx.recurring_rule_id && (
                    <div className="bg-[#1f2937]/40 border border-gray-800 rounded-xl p-2.5 text-[11px] space-y-1.5">
                      <span className="text-gray-400 block">Ao excluir recorrência:</span>
                      <div className="flex gap-3">
                        <label className="flex items-center gap-1.5 cursor-pointer text-gray-200">
                          <input
                            type="radio"
                            checked={escopoExclusao === 'este'}
                            onChange={() => setEscopoExclusao('este')}
                          />
                          Só este mês
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer text-gray-200">
                          <input
                            type="radio"
                            checked={escopoExclusao === 'proximos'}
                            onChange={() => setEscopoExclusao('proximos')}
                          />
                          Cancelar este e próximos
                        </label>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={salvando}
                    onClick={handleExcluirCompromisso}
                    className="w-full bg-red-500/10 hover:bg-red-500/20 text-red-400 font-medium py-2 px-3.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {escopoExclusao === 'proximos'
                      ? 'Cancelar recorrência'
                      : 'Excluir compromisso'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NOVO COMPROMISSO */}
      {isModalNovoOpen && (
        <div
          onClick={() => setIsModalNovoOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">Novo compromisso</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Cadastre uma conta prevista ou recebimento (recorrente ou avulso).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalNovoOpen(false)}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Abas A pagar / A receber */}
            <div className="flex bg-[#1f2937] p-1 rounded-2xl mb-4">
              {(['A pagar', 'A receber'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => handleTrocarDirecaoModal(dir)}
                  className={`flex-1 py-2 text-xs font-medium rounded-xl transition-all cursor-pointer ${
                    novaDirecao === dir
                      ? 'bg-[#111827] text-white shadow-md'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  {dir}
                </button>
              ))}
            </div>

            <form onSubmit={handleSalvarNovoCompromisso} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome do compromisso
                </label>
                <input
                  type="text"
                  required
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  placeholder="Ex: Aluguel, Internet, Salário, Luz..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Valor (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={novoValor}
                    onChange={(e) => setNovoValor(e.target.value)}
                    placeholder="0,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Vencimento
                  </label>
                  <input
                    type="date"
                    required
                    value={novoVencimento}
                    onChange={(e) => setNovoVencimento(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {/* Recorrência */}
                <div className="relative" ref={modalOrigemRef}>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Frequência
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsModalOrigemOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span>{novaOrigem === 'Recorrente' ? 'Recorrente (mensal)' : 'Avulso (1x)'}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {isModalOrigemOpen && (
                    <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {(['Recorrente', 'Avulso'] as const).map((o) => (
                        <button
                          key={o}
                          type="button"
                          onClick={() => {
                            setNovaOrigem(o)
                            setIsModalOrigemOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                            novaOrigem === o
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          {o === 'Recorrente' ? 'Recorrente (mensal)' : 'Avulso (1x)'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Conta */}
                <div className="relative" ref={modalContaRef}>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    {novaDirecao === 'A receber' ? 'Conta de destino' : 'Conta de origem'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsModalContaOpen((prev) => !prev)}
                    className={`w-full bg-[#1f2937] border rounded-xl px-3.5 py-2 text-white text-xs flex items-center justify-between cursor-pointer transition-colors ${
                      novaDirecao === 'A pagar' &&
                      contaModalObj &&
                      parseValorBR(novoValor) > (saldosContas[contaModalObj.id] ?? 0)
                        ? 'border-amber-500/80 ring-1 ring-amber-500/35'
                        : 'border-gray-700/80 hover:border-gray-600'
                    }`}
                  >
                    <span className="truncate">
                      {contaModalObj
                        ? `${contaModalObj.name} (${formatarMoedaBR(
                            saldosContas[contaModalObj.id] ?? 0
                          )})`
                        : 'Selecione'}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>

                  {isModalContaOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {contas.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setNovaContaId(c.id)
                            setIsModalContaOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                            novaContaId === c.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                            {formatarMoedaBR(saldosContas[c.id] ?? 0)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Categoria / Linha do Orçamento */}
              <div className="relative" ref={modalCatRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Categoria / Linha do Orçamento
                </label>
                <button
                  type="button"
                  onClick={() => setIsModalCatOpen((prev) => !prev)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                >
                  <span className="truncate">{categoriaModalLabel}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                </button>
                {isModalCatOpen && (
                  <div className="absolute left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full">
                    {categoriasModal.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setNovaCategoriaId(opt.id)
                          setIsModalCatOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                          opt.isChild ? 'pl-6' : 'font-medium'
                        } ${
                          novaCategoriaId === opt.id
                            ? 'bg-blue-600/25 text-blue-400'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Status automático informativo */}
              <div className="bg-[#1f2937]/50 border border-gray-700/60 px-3.5 py-2.5 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-medium text-gray-300 block">
                    Status inicial (automático)
                  </span>
                  <span className="text-[10px] text-gray-500">
                    {novaOrigem === 'Recorrente'
                      ? 'Projeta 24 meses e renova automaticamente a cada mês.'
                      : 'Calculado pela data de vencimento.'}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium ${getStatusBadgeClasses(
                    statusAutomaticoPreview
                  )}`}
                >
                  {statusAutomaticoPreview}
                </span>
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalNovoOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar compromisso'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
