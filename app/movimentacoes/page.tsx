'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Sidebar from '@/app/components/Sidebar'
import ModalNovaMovimentacao from '@/app/components/ModalNovaMovimentacao'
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
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  isParcelaAnteriorCartao,
  isStatusEfetivado,
  ordenarTransacoesFatura,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit3,
  PiggyBank,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react'

function getTipoLabel(tx: DbTransaction): { label: string; colorClass: string } {
  if (tx.payment_method === 'credito' && tx.kind === 'despesa') {
    return { label: 'Crédito', colorClass: 'text-gray-300' }
  }
  switch (tx.kind) {
    case 'receita':
      return { label: 'Receita', colorClass: 'text-emerald-400' }
    case 'despesa':
      return { label: 'Despesa', colorClass: 'text-red-400' }
    case 'transferencia':
      return { label: 'Transferência', colorClass: 'text-blue-400' }
    case 'pagamento_fatura':
      return {
        label: tx.notes === 'adiantamento' ? 'Adiant. Fatura' : 'Pag. Fatura',
        colorClass: 'text-red-400',
      }
    case 'ajuste_saldo':
      return {
        label: 'Ajuste saldo',
        colorClass: tx.status === 'recebido' ? 'text-emerald-400' : 'text-red-400',
      }
    case 'aporte_reserva':
      return { label: 'Aporte reserva', colorClass: 'text-blue-400' }
    case 'resgate_reserva':
      return { label: 'Resgate reserva', colorClass: 'text-emerald-400' }
    case 'transferencia_reserva':
      return { label: 'Transf. reserva', colorClass: 'text-blue-400' }
    case 'rendimento_reserva':
      return { label: 'Rendimento', colorClass: 'text-emerald-400' }
    case 'investimento':
      return { label: 'Investimento', colorClass: 'text-purple-400' }
    case 'reembolso_terceiro':
      return { label: 'Reembolso', colorClass: 'text-sky-400' }
    case 'credito_fatura':
      return { label: 'Crédito fatura', colorClass: 'text-emerald-400' }
  }
}

function getStatusInfo(
  tx: DbTransaction,
  mapaFaturas: Record<string, DbCardInvoice>
): { label: string; colorClass: string } {
  if (tx.payment_method === 'credito' && tx.kind === 'despesa') {
    const inv = tx.invoice_id ? mapaFaturas[tx.invoice_id] : undefined
    if (inv?.status === 'paga') {
      return { label: 'Fatura paga', colorClass: 'text-emerald-400' }
    }
    return { label: 'Na fatura', colorClass: 'text-blue-400' }
  }

  switch (tx.status) {
    case 'pago':
      return { label: 'Pago', colorClass: 'text-emerald-400' }
    case 'recebido':
      return { label: 'Recebido', colorClass: 'text-emerald-400' }
    case 'concluida':
      return { label: 'Concluída', colorClass: 'text-blue-400' }
    case 'pendente':
      return { label: 'Pendente', colorClass: 'text-amber-400' }
    case 'a_vencer':
      return { label: 'A vencer', colorClass: 'text-amber-400' }
    case 'a_receber':
      return { label: 'A receber', colorClass: 'text-amber-400' }
    case 'atrasado':
      return { label: 'Atrasado', colorClass: 'text-red-400' }
  }
}

export default function MovimentacoesPage() {
  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [mesSelecionado, setMesSelecionado] = useState(0)
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [periodoInicializado, setPeriodoInicializado] = useState(false)
  const [filtrarTodosPeriodos, setFiltrarTodosPeriodos] = useState(false)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])
  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])
  const [reservas, setReservas] = useState<DbReserve[]>([])

  // Filtros acumuláveis (multi-seleção nas colunas)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [filtroAba, setFiltroAba] = useState<
    'Todos' | 'Receitas' | 'Despesas' | 'Transferências' | 'Cartões'
  >('Todos')
  const [busca, setBusca] = useState('')
  const [filtrosCategoriaIds, setFiltrosCategoriaIds] = useState<string[]>([])
  const [filtrosContaCartao, setFiltrosContaCartao] = useState<string[]>([])
  const [filtrosStatus, setFiltrosStatus] = useState<('na_fatura' | TransactionStatus)[]>([])
  const [ordemData, setOrdemData] = useState<'asc' | 'desc'>('asc')

  // Paginação real
  const [linhasPorPagina, setLinhasPorPagina] = useState(10)
  const [paginaAtual, setPaginaAtual] = useState(1)

  // Dropdowns abertos
  const [openDropdown, setOpenDropdown] = useState<string | null>(null)

  // Modal de edição / baixa / exclusão
  const [txSelecionada, setTxSelecionada] = useState<DbTransaction | null>(null)
  const [editDescricao, setEditDescricao] = useState('')
  const [editValor, setEditValor] = useState('')
  const [editData, setEditData] = useState('')
  const [editAccountId, setEditAccountId] = useState('')
  const [editCategoryId, setEditCategoryId] = useState('')
  const [editTrocarCartao, setEditTrocarCartao] = useState(false)
  const [editCardId, setEditCardId] = useState('')
  const [escopoAlteracao, setEscopoAlteracao] = useState<'este' | 'proximos'>('este')
  const [isCriandoCategoriaEdit, setIsCriandoCategoriaEdit] = useState(false)
  const [novaCatEditNome, setNovaCatEditNome] = useState('')
  const [novaCatEditPaiId, setNovaCatEditPaiId] = useState('')
  const [criandoCatEdit, setCriandoCatEdit] = useState(false)
  const [confirmandoBaixaNegativa, setConfirmandoBaixaNegativa] = useState(false)

  // Edição de compra de terceiro / divisão em compras no cartão já lançadas
  const [editTemTerceiro, setEditTemTerceiro] = useState(false)
  const [editTerceiroTotal, setEditTerceiroTotal] = useState(false)
  const [editValorTerceiro, setEditValorTerceiro] = useState('')
  const [editNomeTerceiro, setEditNomeTerceiro] = useState('')
  const [editGerarReembolso, setEditGerarReembolso] = useState(true)

  // Edição de provisão em compras no cartão já lançadas
  const [editTemProvisao, setEditTemProvisao] = useState(false)
  const [editProvisaoTotal, setEditProvisaoTotal] = useState(true)
  const [editValorProvisao, setEditValorProvisao] = useState('')
  const [editProvisaoTipo, setEditProvisaoTipo] = useState<'reserva' | 'conta'>('reserva')
  const [editProvisaoOrigemId, setEditProvisaoOrigemId] = useState('')
  const [editGerarCobertura, setEditGerarCobertura] = useState(true)

  const containerRef = useRef<HTMLDivElement>(null)

  // Define mês/ano atual somente no cliente (evita erro unstable new Date() do Next 16)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const agora = new Date()
      setMesSelecionado(agora.getMonth())
      setAnoSelecionado(agora.getFullYear())
      setPeriodoInicializado(true)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as HTMLElement
      if (!target.closest('[data-mov-dropdown="true"]')) {
        setOpenDropdown(null)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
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

    const [resTx, resContas, resCartoes, resFaturas, resCats, resRes] = await Promise.all([
      fetchAllTransactions(supabase, {
        orderBy: [
          { column: 'date', ascending: false },
          { column: 'created_at', ascending: false },
        ],
      }),
      supabase.from('accounts').select('*'),
      supabase.from('credit_cards').select('*'),
      supabase.from('card_invoices').select('*'),
      supabase
        .from('budget_categories')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase.from('reserves').select('*').eq('is_archived', false).order('created_at', { ascending: true }),
    ])

    if (resTx.error) setErroGeral(resTx.error.message)
    else setTransacoes((resTx.data as DbTransaction[]) ?? [])

    if (!resContas.error) setContas((resContas.data as DbAccount[]) ?? [])
    if (!resCartoes.error) setCartoes((resCartoes.data as DbCreditCard[]) ?? [])
    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])
    if (!resCats.error) setCategorias((resCats.data as DbBudgetCategory[]) ?? [])
    if (!resRes.error) setReservas((resRes.data as DbReserve[]) ?? [])

    setLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void carregarDados()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [carregarDados])

  // Atualiza dados sem recarregar a página quando o botão flutuante global (+) salva uma movimentação
  useEffect(() => {
    const onGlobalUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail
      void carregarDados()
      if (detail?.message) mostrarFeedback(detail.message)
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

  const saldosContas = useMemo(() => {
    const m: Record<string, number> = {}
    contas.forEach((c) => {
      m[c.id] = calcularSaldoRealConta(c, transacoes)
    })
    return m
  }, [contas, transacoes])

  const saldosReservas = useMemo(() => {
    const m: Record<string, number> = {}
    reservas.forEach((r) => {
      m[r.id] = calcularSaldoReserva(r.id, transacoes)
    })
    return m
  }, [reservas, transacoes])

  const mapaCartoes = useMemo(() => {
    const m: Record<string, string> = {}
    cartoes.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [cartoes])

  const mapaFaturas = useMemo(() => {
    const m: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      m[f.id] = f
    })
    return m
  }, [faturas])

  const mapaCategorias = useMemo(() => {
    const m: Record<string, string> = {}
    categorias.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [categorias])

  // Lista hierárquica (Grupo -> Sublinha) igual ao ModalNovaMovimentacao para o modal de edição
  const categoriasEdicao = useMemo(() => {
    const secao = txSelecionada?.kind === 'receita' ? 'receita' : 'despesa'
    const filtradas = categorias.filter(
      (c) => !c.is_archived && c.section === secao && c.system_key !== 'cards_total'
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
      const filhos = filhosPorPai[pai.id] ?? []
      opcoes.push({ id: pai.id, label: pai.name, isChild: false })
      filhos.forEach((f) => {
        opcoes.push({
          id: f.id,
          label: `${pai.name} → ${f.name}`,
          isChild: true,
        })
      })
    })

    return { opcoes, pais }
  }, [categorias, txSelecionada])

  // Transações do período selecionado
  const transacoesPeriodo = useMemo(() => {
    if (!periodoInicializado) return []
    if (filtrarTodosPeriodos) return transacoes
    const prefixo = `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
    return transacoes.filter((tx) => tx.date.startsWith(prefixo))
  }, [transacoes, periodoInicializado, filtrarTodosPeriodos, anoSelecionado, mesSelecionado])

  /**
   * KPIs do período (REGRA REAL DE CAIXA):
   * - Só conta valores EFETIVADOS (Pago / Recebido / Concluída).
   * - Compras no crédito NÃO entram em Saídas (ainda não saiu dinheiro da conta).
   * - Pagamento de fatura ENTRA em Saídas (saída real da conta bancária).
   * - Itens "A receber" ou "Pendente/A vencer" NÃO entram até serem efetivados.
   */
  const kpis = useMemo(() => {
    let entradas = 0
    let saidas = 0

    transacoesPeriodo.forEach((tx) => {
      if (!isStatusEfetivado(tx.status)) return
      const v = Number(tx.amount) || 0

      // Compra no crédito nunca é saída de conta (só o pagamento_fatura é saída)
      if (tx.payment_method === 'credito' && tx.kind === 'despesa') return

      if (tx.kind === 'receita' || tx.kind === 'reembolso_terceiro' || tx.kind === 'resgate_reserva') {
        entradas += v
      } else if (tx.kind === 'ajuste_saldo') {
        if (tx.status === 'recebido' || tx.notes === 'credito') entradas += v
        else saidas += v
      } else if (
        tx.kind === 'despesa' ||
        tx.kind === 'pagamento_fatura' ||
        tx.kind === 'investimento' ||
        tx.kind === 'aporte_reserva'
      ) {
        saidas += v
      }
    })

    return { entradas, saidas, saldo: entradas - saidas }
  }, [transacoesPeriodo])

  const toggleFiltroCategoria = (catId: string) => {
    setFiltrosCategoriaIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    )
    setPaginaAtual(1)
  }

  const toggleFiltroContaCartao = (key: string) => {
    setFiltrosContaCartao((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    )
    setPaginaAtual(1)
  }

  const toggleFiltroStatus = (st: 'na_fatura' | TransactionStatus) => {
    setFiltrosStatus((prev) =>
      prev.includes(st) ? prev.filter((s) => s !== st) : [...prev, st]
    )
    setPaginaAtual(1)
  }

  const temFiltroColunaAtivo =
    filtrosCategoriaIds.length > 0 ||
    filtrosContaCartao.length > 0 ||
    filtrosStatus.length > 0 ||
    Boolean(busca.trim())

  const transacoesFiltradas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const filtradas = transacoesPeriodo.filter((tx) => {
      const ehCompraCredito = tx.payment_method === 'credito' && tx.kind === 'despesa'

      if (filtroAba === 'Receitas') {
        const ehRec =
          tx.kind === 'receita' ||
          tx.kind === 'reembolso_terceiro' ||
          tx.kind === 'rendimento_reserva' ||
          (tx.kind === 'ajuste_saldo' && tx.status === 'recebido')
        if (!ehRec) return false
      } else if (filtroAba === 'Despesas') {
        // Exclui compras individuais no crédito (ficam em Cartões), mas mantém Pagamento de fatura e despesas de conta
        const ehDesp =
          (tx.kind === 'despesa' && !ehCompraCredito) ||
          tx.kind === 'pagamento_fatura' ||
          tx.kind === 'investimento' ||
          (tx.kind === 'ajuste_saldo' && tx.status === 'pago')
        if (!ehDesp) return false
      } else if (filtroAba === 'Transferências') {
        const ehTransf =
          tx.kind === 'transferencia' ||
          tx.kind === 'aporte_reserva' ||
          tx.kind === 'resgate_reserva' ||
          tx.kind === 'transferencia_reserva'
        if (!ehTransf) return false
      } else if (filtroAba === 'Cartões') {
        const ehCartao =
          ehCompraCredito ||
          tx.kind === 'pagamento_fatura' ||
          tx.kind === 'credito_fatura'
        if (!ehCartao) return false
      }

      if (filtrosCategoriaIds.length > 0) {
        if (!tx.category_id || !filtrosCategoriaIds.includes(tx.category_id)) {
          return false
        }
      }

      if (filtrosContaCartao.length > 0) {
        const bateContaCartao = filtrosContaCartao.some((sel) => {
          if (sel.startsWith('card:')) {
            return tx.card_id === sel.replace('card:', '')
          }
          if (sel.startsWith('acc:')) {
            const id = sel.replace('acc:', '')
            return tx.account_id === id || tx.destination_account_id === id
          }
          return false
        })
        if (!bateContaCartao) return false
      }

      if (filtrosStatus.length > 0) {
        const ehNaFatura = ehCompraCredito || tx.kind === 'credito_fatura'
        const bateStatus = filtrosStatus.some((st) => {
          if (st === 'na_fatura') return ehNaFatura
          if (st === 'a_vencer') return !ehNaFatura && tx.status === 'a_vencer'
          return !ehNaFatura && tx.status === st
        })
        if (!bateStatus) return false
      }

      if (termo) {
        const catNome = tx.category_id ? mapaCategorias[tx.category_id] || '' : ''
        const contaNome = tx.account_id ? mapaContas[tx.account_id] || '' : ''
        const cardNome = tx.card_id ? mapaCartoes[tx.card_id] || '' : ''
        const texto = `${tx.description} ${catNome} ${contaNome} ${cardNome} ${tx.notes || ''}`.toLowerCase()
        if (!texto.includes(termo)) return false
      }

      return true
    })

    // Padrão global em Movimentações: parcelas 2/N+ de cartão no início do mês e restante em ordem crescente (ou invertida)
    return ordenarTransacoesFatura(filtradas, ordemData)
  }, [
    transacoesPeriodo,
    filtroAba,
    filtrosCategoriaIds,
    filtrosContaCartao,
    filtrosStatus,
    busca,
    mapaCategorias,
    mapaContas,
    mapaCartoes,
    ordemData,
  ])

  const totalPaginas = Math.max(1, Math.ceil(transacoesFiltradas.length / linhasPorPagina))
  const paginaSegura = Math.min(paginaAtual, totalPaginas)
  const itensPagina = useMemo(() => {
    const ini = (paginaSegura - 1) * linhasPorPagina
    return transacoesFiltradas.slice(ini, ini + linhasPorPagina)
  }, [transacoesFiltradas, paginaSegura, linhasPorPagina])

  const abrirDetalhesTx = (tx: DbTransaction) => {
    setTxSelecionada(tx)
    setEditDescricao(tx.description)
    setEditValor(Number(tx.amount).toFixed(2).replace('.', ','))
    setEditData(tx.date)
    setEditAccountId(tx.account_id || '')
    setEditCategoryId(tx.category_id || '')
    setEditTrocarCartao(false)
    setEditCardId(tx.card_id || '')
    setEscopoAlteracao('este')
    setIsCriandoCategoriaEdit(false)
    setNovaCatEditNome('')
    setNovaCatEditPaiId('')
    setConfirmandoBaixaNegativa(false)

    // Carrega dados atuais de compra de terceiro / divisão se for compra no cartão
    const valorTotalTx = Number(tx.amount || 0)
    const tercVal = Number(tx.third_party_amount || 0)
    setEditTemTerceiro(tercVal > 0)
    setEditTerceiroTotal(tercVal > 0 && Math.abs(tercVal - valorTotalTx) < 0.01)
    setEditValorTerceiro(tercVal > 0 ? tercVal.toFixed(2).replace('.', ',') : '')
    setEditNomeTerceiro(tx.third_party_name || '')
    const temReembolsoExistente = transacoes.some(
      (t) => t.related_transaction_id === tx.id && t.kind === 'reembolso_terceiro'
    )
    setEditGerarReembolso(tercVal > 0 ? temReembolsoExistente : true)

    // Carrega dados atuais de provisão se for compra no cartão
    // Só marca "Total (100%)" quando a provisão cobre 100% do valor total da compra;
    // quando for parcial (mesmo completando o restante após terceiro), abre em "Parcial" exibindo o valor exato.
    const provVal = Number(tx.provision_amount || 0)
    setEditTemProvisao(provVal > 0)
    setEditProvisaoTotal(provVal <= 0 || Math.abs(provVal - valorTotalTx) < 0.01)
    setEditValorProvisao(provVal > 0 ? provVal.toFixed(2).replace('.', ',') : '')
    const tipoOrig = tx.provision_source_type === 'conta' ? 'conta' : 'reserva'
    setEditProvisaoTipo(tipoOrig)
    if (tipoOrig === 'reserva') {
      const resMatch = reservas.find((r) => r.name === tx.provision_source_name)
      setEditProvisaoOrigemId(resMatch?.id || reservas[0]?.id || '')
    } else {
      const accMatch = contas.find((c) => c.name === tx.provision_source_name)
      setEditProvisaoOrigemId(accMatch?.id || contas[0]?.id || '')
    }
    const temCoberturaExistente = transacoes.some(
      (t) => t.related_transaction_id === tx.id && t.notes === 'cobertura_fatura'
    )
    setEditGerarCobertura(provVal > 0 ? temCoberturaExistente : true)
  }

  const handleCriarCategoriaEdit = async () => {
    if (!supabase || !txSelecionada || !novaCatEditNome.trim()) return
    setCriandoCatEdit(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setCriandoCatEdit(false)
      return
    }

    const secao = txSelecionada.kind === 'receita' ? 'receita' : 'despesa'
    const { data, error } = await supabase
      .from('budget_categories')
      .insert({
        user_id: session.user.id,
        section: secao,
        name: novaCatEditNome.trim(),
        parent_id: novaCatEditPaiId || null,
        sort_order: 99,
      })
      .select('*')
      .single()

    setCriandoCatEdit(false)

    if (error || !data) {
      setErroGeral('Erro ao criar categoria: ' + (error?.message || ''))
      return
    }

    const nova = data as DbBudgetCategory
    setCategorias((prev) => [...prev, nova])
    setEditCategoryId(nova.id)
    setNovaCatEditNome('')
    setNovaCatEditPaiId('')
    setIsCriandoCategoriaEdit(false)
    mostrarFeedback(`Categoria "${nova.name}" criada e selecionada!`)
  }

  const handleSalvarEdicao = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !txSelecionada) return

    const valorNum = parseValorBR(editValor)
    if (!editDescricao.trim() || valorNum <= 0) return

    setSalvando(true)
    const ehCreditoCompra =
      txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa'

    const payloadComum: Record<string, unknown> = {
      description: editDescricao.trim(),
      amount: valorNum,
    }
    if (!ehCreditoCompra && editAccountId) {
      payloadComum.account_id = editAccountId
    }
    if (
      !ehCreditoCompra &&
      (txSelecionada.kind === 'despesa' || txSelecionada.kind === 'receita')
    ) {
      payloadComum.category_id = editCategoryId || null
    }

    // Cálculo de terceiro e provisão quando for compra no cartão de crédito
    let terceiroValorFinal = 0
    let terceiroNomeFinal: string | null = null
    let provisaoValorFinal = 0
    let provisaoTipoFinal: 'reserva' | 'conta' | null = null
    let provisaoNomeFinal: string | null = null
    const reservaProvObj =
      editProvisaoTipo === 'reserva'
        ? reservas.find((r) => r.id === editProvisaoOrigemId) ?? null
        : null
    const contaProvObj =
      editProvisaoTipo === 'conta'
        ? contas.find((c) => c.id === editProvisaoOrigemId) ?? null
        : null

    if (ehCreditoCompra) {
      if (editTemTerceiro) {
        terceiroValorFinal = editTerceiroTotal
          ? valorNum
          : Math.min(valorNum, parseValorBR(editValorTerceiro))
        if (terceiroValorFinal > 0) {
          terceiroNomeFinal = editNomeTerceiro.trim() || 'Terceiro'
        }
      }
      payloadComum.third_party_amount = terceiroValorFinal
      payloadComum.third_party_name = terceiroNomeFinal

      if (editTemProvisao) {
        const restante = Math.max(0, Number((valorNum - terceiroValorFinal).toFixed(2)))
        provisaoValorFinal = editProvisaoTotal
          ? restante
          : Math.min(restante, parseValorBR(editValorProvisao))
        if (provisaoValorFinal > 0) {
          provisaoTipoFinal = editProvisaoTipo
          provisaoNomeFinal =
            editProvisaoTipo === 'reserva'
              ? reservaProvObj?.name || 'Reserva'
              : contaProvObj?.name || 'Conta'
        }
      }
      payloadComum.provision_amount = provisaoValorFinal
      payloadComum.provision_source_type = provisaoTipoFinal
      payloadComum.provision_source_name = provisaoNomeFinal
    }

    // Verifica se o usuário pediu para trocar o cartão de crédito desta compra (ou recorrência/parcelas)
    const trocandoCartao =
      ehCreditoCompra &&
      editTrocarCartao &&
      Boolean(editCardId) &&
      editCardId !== txSelecionada.card_id
    const cartaoDestinoObj = trocandoCartao
      ? cartoes.find((c) => c.id === editCardId) ?? null
      : cartoes.find((c) => c.id === txSelecionada.card_id) ?? null

    // Descobre quais transações serão afetadas
    let afetadas: DbTransaction[] = [txSelecionada]
    if (escopoAlteracao === 'proximos' && txSelecionada.recurring_rule_id) {
      afetadas = transacoes.filter(
        (t) =>
          t.recurring_rule_id === txSelecionada.recurring_rule_id &&
          t.kind === txSelecionada.kind &&
          t.date >= txSelecionada.date
      )
    } else if (escopoAlteracao === 'proximos' && txSelecionada.installment_group_id) {
      afetadas = transacoes.filter(
        (t) =>
          t.installment_group_id === txSelecionada.installment_group_id &&
          t.date >= txSelecionada.date
      )
    }

    const mapaNovaFaturaPorTxId: Record<string, { invoiceId: string; vencIso: string }> = {}

    if (trocandoCartao && cartaoDestinoObj) {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!session) {
        setErroGeral('Sessão expirada. Faça login novamente.')
        setSalvando(false)
        return
      }

      // 1. Garante (upsert) cada fatura necessária no novo cartão respeitando seu dia de fechamento
      const periodosUnicos = new Map<string, { year: number; month: number }>()
      afetadas.forEach((txAfet) => {
        const dataRef =
          txAfet.id === txSelecionada.id && escopoAlteracao === 'este' ? editData : txAfet.date
        const per = calcularPeriodoFatura(dataRef, cartaoDestinoObj.closing_day)
        const chave = `${per.year}-${String(per.month).padStart(2, '0')}`
        if (!periodosUnicos.has(chave)) {
          periodosUnicos.set(chave, per)
        }
      })

      const mapaFaturaPorChave: Record<string, { id: string; due_date: string }> = {}
      try {
        await Promise.all(
          Array.from(periodosUnicos.entries()).map(async ([chave, per]) => {
            const datasFat = getDatasFatura(
              per.year,
              per.month,
              cartaoDestinoObj.closing_day,
              cartaoDestinoObj.due_day
            )
            const { data: invData, error: errInv } = await supabase!
              .from('card_invoices')
              .upsert(
                {
                  user_id: session.user.id,
                  card_id: cartaoDestinoObj.id,
                  reference_year: per.year,
                  reference_month: per.month,
                  closing_date: datasFat.fechamentoIso,
                  due_date: datasFat.vencimentoIso,
                  status: 'aberta',
                },
                { onConflict: 'card_id,reference_year,reference_month' }
              )
              .select('id, due_date')
              .single()

            if (errInv || !invData) {
              throw new Error(errInv?.message || 'Falha ao localizar/criar fatura no cartão destino.')
            }
            mapaFaturaPorChave[chave] = {
              id: invData.id as string,
              due_date: (invData.due_date as string) || datasFat.vencimentoIso,
            }
          })
        )
      } catch (err) {
        setErroGeral(
          'Erro ao preparar faturas no novo cartão: ' +
            (err instanceof Error ? err.message : 'erro inesperado')
        )
        setSalvando(false)
        return
      }

      // 2. Atualiza cada lançamento afetado apontando para o novo cartão e sua fatura correta
      const resultados = await Promise.all(
        afetadas.map((txAfet) => {
          const dataRef =
            txAfet.id === txSelecionada.id && escopoAlteracao === 'este' ? editData : txAfet.date
          const per = calcularPeriodoFatura(dataRef, cartaoDestinoObj.closing_day)
          const chave = `${per.year}-${String(per.month).padStart(2, '0')}`
          const fatDestino = mapaFaturaPorChave[chave]
          mapaNovaFaturaPorTxId[txAfet.id] = {
            invoiceId: fatDestino.id,
            vencIso: fatDestino.due_date,
          }

          return supabase!
            .from('transactions')
            .update({
              ...payloadComum,
              ...(txAfet.id === txSelecionada.id && escopoAlteracao === 'este'
                ? { date: editData }
                : {}),
              card_id: cartaoDestinoObj.id,
              invoice_id: fatDestino.id,
            })
            .eq('id', txAfet.id)
        })
      )

      const primeiroErro = resultados.find((r) => r.error)?.error
      if (primeiroErro) {
        setErroGeral('Erro ao mover movimentações para o novo cartão: ' + primeiroErro.message)
        setSalvando(false)
        return
      }
    } else if (escopoAlteracao === 'proximos' && txSelecionada.recurring_rule_id) {
      const { error } = await supabase
        .from('transactions')
        .update(payloadComum)
        .eq('recurring_rule_id', txSelecionada.recurring_rule_id)
        .eq('kind', txSelecionada.kind)
        .gte('date', txSelecionada.date)

      if (error) {
        setErroGeral('Erro ao atualizar recorrência: ' + error.message)
        setSalvando(false)
        return
      }
    } else if (escopoAlteracao === 'proximos' && txSelecionada.installment_group_id) {
      const { error } = await supabase
        .from('transactions')
        .update(payloadComum)
        .eq('installment_group_id', txSelecionada.installment_group_id)
        .gte('date', txSelecionada.date)

      if (error) {
        setErroGeral('Erro ao atualizar parcelas: ' + error.message)
        setSalvando(false)
        return
      }
    } else {
      const { error } = await supabase
        .from('transactions')
        .update({
          ...payloadComum,
          date: editData,
        })
        .eq('id', txSelecionada.id)

      if (error) {
        setErroGeral('Erro ao atualizar movimentação: ' + error.message)
        setSalvando(false)
        return
      }
    }

    // Sincroniza transações vinculadas de reembolso de terceiro e cobertura de fatura
    // (remove somente pendências não efetivadas e recria com os novos valores/cartão/fatura)
    if (ehCreditoCompra && (cartaoDestinoObj || txSelecionada.card_id)) {
      const cardObj = cartaoDestinoObj ?? cartoes.find((c) => c.id === txSelecionada.card_id)
      const idsAfetados = afetadas.map((t) => t.id)
      const statusPendentes: TransactionStatus[] = ['pendente', 'a_vencer', 'a_receber', 'atrasado']

      const idsComReembolsoEfetivado = new Set(
        transacoes
          .filter(
            (t) =>
              t.related_transaction_id &&
              idsAfetados.includes(t.related_transaction_id) &&
              t.kind === 'reembolso_terceiro' &&
              isStatusEfetivado(t.status)
          )
          .map((t) => t.related_transaction_id as string)
      )
      const idsComCoberturaEfetivada = new Set(
        transacoes
          .filter(
            (t) =>
              t.related_transaction_id &&
              idsAfetados.includes(t.related_transaction_id) &&
              t.notes === 'cobertura_fatura' &&
              isStatusEfetivado(t.status)
          )
          .map((t) => t.related_transaction_id as string)
      )

      if (idsAfetados.length > 0) {
        await Promise.all([
          supabase
            .from('transactions')
            .delete()
            .in('related_transaction_id', idsAfetados)
            .eq('kind', 'reembolso_terceiro')
            .in('status', statusPendentes),
          supabase
            .from('transactions')
            .delete()
            .in('related_transaction_id', idsAfetados)
            .eq('notes', 'cobertura_fatura')
            .in('status', statusPendentes),
        ])
      }

      if (
        cardObj &&
        ((terceiroValorFinal > 0 && editGerarReembolso) ||
          (provisaoValorFinal > 0 && editGerarCobertura))
      ) {
        const {
          data: { session },
        } = await supabase.auth.getSession()
        if (session) {
          const faturaMap: Record<string, DbCardInvoice> = {}
          faturas.forEach((f) => {
            faturaMap[f.id] = f
          })

          const novasVinculadas: Record<string, unknown>[] = []
          afetadas.forEach((txAfet) => {
            const novaFatInfo = mapaNovaFaturaPorTxId[txAfet.id]
            const inv = !novaFatInfo && txAfet.invoice_id ? faturaMap[txAfet.invoice_id] : null
            const dataRef = txAfet.id === txSelecionada.id ? editData : txAfet.date
            const per = inv
              ? { year: inv.reference_year, month: inv.reference_month }
              : calcularPeriodoFatura(dataRef, cardObj.closing_day)
            const invoiceIdEfetivo = novaFatInfo?.invoiceId ?? txAfet.invoice_id
            const vencIso =
              novaFatInfo?.vencIso ||
              inv?.due_date ||
              getDatasFatura(per.year, per.month, cardObj.closing_day, cardObj.due_day)
                .vencimentoIso
            const suf =
              txAfet.installment_total && txAfet.installment_total > 1
                ? ` (${txAfet.installment_number ?? 1}/${txAfet.installment_total})`
                : ''

            if (
              terceiroValorFinal > 0 &&
              editGerarReembolso &&
              !idsComReembolsoEfetivado.has(txAfet.id)
            ) {
              novasVinculadas.push({
                user_id: session.user.id,
                kind: 'reembolso_terceiro',
                description: `Reembolso ${terceiroNomeFinal || 'terceiro'} • ${editDescricao.trim()}${suf}`,
                amount: terceiroValorFinal,
                date: vencIso,
                paid_date: null,
                status: 'a_receber',
                payment_method: 'pix',
                account_id: cardObj.linked_account_id,
                card_id: cardObj.id,
                invoice_id: invoiceIdEfetivo,
                recurring_rule_id: txAfet.recurring_rule_id,
                third_party_name: terceiroNomeFinal || 'Terceiro',
                related_transaction_id: txAfet.id,
                show_in_planning: true,
                notes: 'Reembolso de compra compartilhada no cartão (não conta como receita no Orçamento)',
              })
            }

            if (
              provisaoValorFinal > 0 &&
              editGerarCobertura &&
              !idsComCoberturaEfetivada.has(txAfet.id)
            ) {
              if (editProvisaoTipo === 'reserva' && reservaProvObj) {
                novasVinculadas.push({
                  user_id: session.user.id,
                  kind: 'resgate_reserva',
                  description: `Cobertura ${cardObj.name} (${reservaProvObj.name}) • ${editDescricao.trim()}${suf}`,
                  amount: provisaoValorFinal,
                  date: vencIso,
                  paid_date: null,
                  status: 'a_receber',
                  payment_method: 'transferencia',
                  account_id: cardObj.linked_account_id,
                  reserve_id: reservaProvObj.id,
                  card_id: cardObj.id,
                  invoice_id: invoiceIdEfetivo,
                  recurring_rule_id: txAfet.recurring_rule_id,
                  related_transaction_id: txAfet.id,
                  show_in_planning: true,
                  notes: 'cobertura_fatura',
                })
              } else if (
                editProvisaoTipo === 'conta' &&
                contaProvObj &&
                contaProvObj.id !== cardObj.linked_account_id
              ) {
                novasVinculadas.push({
                  user_id: session.user.id,
                  kind: 'transferencia',
                  description: `Transferência cobertura ${cardObj.name} • ${editDescricao.trim()}${suf}`,
                  amount: provisaoValorFinal,
                  date: vencIso,
                  paid_date: null,
                  status: 'pendente',
                  payment_method: 'transferencia',
                  account_id: contaProvObj.id,
                  destination_account_id: cardObj.linked_account_id,
                  card_id: cardObj.id,
                  invoice_id: invoiceIdEfetivo,
                  recurring_rule_id: txAfet.recurring_rule_id,
                  related_transaction_id: txAfet.id,
                  show_in_planning: true,
                  notes: 'cobertura_fatura',
                })
              }
            }
          })

          if (novasVinculadas.length > 0) {
            await supabase.from('transactions').insert(novasVinculadas)
          }
        }
      }
    }

    setSalvando(false)
    setTxSelecionada(null)
    if (trocandoCartao && cartaoDestinoObj) {
      mostrarFeedback(
        escopoAlteracao === 'proximos'
          ? `Lançamentos movidos para o cartão ${cartaoDestinoObj.name} (${afetadas.length} meses) e atualizados!`
          : `Movimentação movida para o cartão ${cartaoDestinoObj.name} com sucesso!`
      )
    } else {
      mostrarFeedback(
        escopoAlteracao === 'proximos'
          ? 'Movimentação atualizada para este e os próximos meses!'
          : 'Movimentação atualizada com sucesso!'
      )
    }
    await carregarDados()
  }

  const handleConfirmarBaixa = async (ignorarAlertaSaldo = false) => {
    if (!supabase || !txSelecionada) return

    const valorNum = parseValorBR(editValor)
    const valorEfetivo = valorNum > 0 ? valorNum : Number(txSelecionada.amount) || 0
    const contaAlvoId = editAccountId || txSelecionada.account_id || ''
    const ehSaidaDeConta =
      txSelecionada.kind === 'despesa' ||
      txSelecionada.kind === 'investimento' ||
      txSelecionada.kind === 'transferencia' ||
      txSelecionada.kind === 'aporte_reserva'
    const saldoContaAlvo = contaAlvoId ? saldosContas[contaAlvoId] ?? 0 : 0

    if (
      !ignorarAlertaSaldo &&
      ehSaidaDeConta &&
      contaAlvoId &&
      valorEfetivo > saldoContaAlvo
    ) {
      setConfirmandoBaixaNegativa(true)
      return
    }

    setConfirmandoBaixaNegativa(false)
    setSalvando(true)
    const novoStatus: TransactionStatus =
      txSelecionada.kind === 'receita' || txSelecionada.kind === 'reembolso_terceiro'
        ? 'recebido'
        : txSelecionada.kind === 'transferencia' ||
          txSelecionada.kind === 'aporte_reserva' ||
          txSelecionada.kind === 'resgate_reserva'
        ? 'concluida'
        : 'pago'

    const hojeIso = getHojeISO()
    // Ao dar baixa (Pago/Recebido), atualiza a data para a data efetiva do pagamento (hoje, salvo se o usuário alterou manualmente o campo Data)
    const dataEfetiva =
      editData && editData !== txSelecionada.date ? editData : hojeIso
    const updatePayload: Record<string, unknown> = {
      status: novoStatus,
      paid_date: dataEfetiva,
      description: editDescricao.trim() || txSelecionada.description,
      date: dataEfetiva,
    }
    if (valorNum > 0) updatePayload.amount = valorNum
    if (editAccountId) updatePayload.account_id = editAccountId
    if (txSelecionada.kind === 'despesa' || txSelecionada.kind === 'receita') {
      updatePayload.category_id = editCategoryId || null
    }

    const { error } = await supabase
      .from('transactions')
      .update(updatePayload)
      .eq('id', txSelecionada.id)

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao confirmar baixa: ' + error.message)
      return
    }
    setTxSelecionada(null)
    mostrarFeedback('Movimentação efetivada e saldo da conta atualizado!')
    await carregarDados()
  }

  const handleEstornarParaPendente = async () => {
    if (!supabase || !txSelecionada) return
    setSalvando(true)
    const statusReverso: TransactionStatus =
      txSelecionada.kind === 'receita' ||
      txSelecionada.kind === 'reembolso_terceiro' ||
      txSelecionada.kind === 'resgate_reserva'
        ? 'a_receber'
        : txSelecionada.kind === 'aporte_reserva'
        ? 'a_vencer'
        : 'pendente'

    const { error } = await supabase
      .from('transactions')
      .update({
        status: statusReverso,
        paid_date: null,
      })
      .eq('id', txSelecionada.id)

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao estornar movimentação: ' + error.message)
      return
    }

    setTxSelecionada(null)
    mostrarFeedback(
      statusReverso === 'a_receber'
        ? 'Recebimento estornado para "A receber" • saldo da conta atualizado!'
        : 'Pagamento estornado para "Pendente" • saldo devolvido à conta!'
    )
    await carregarDados()
  }

  const handleExcluirTx = async () => {
    if (!supabase || !txSelecionada) return
    setSalvando(true)

    let error = null
    if (escopoAlteracao === 'proximos' && txSelecionada.recurring_rule_id) {
      const [resDel, resRule] = await Promise.all([
        supabase
          .from('transactions')
          .delete()
          .eq('recurring_rule_id', txSelecionada.recurring_rule_id)
          .gte('date', txSelecionada.date),
        supabase
          .from('recurring_rules')
          .update({
            is_active: false,
            end_date: txSelecionada.date,
          })
          .eq('id', txSelecionada.recurring_rule_id),
      ])
      error = resDel.error || resRule.error
    } else if (escopoAlteracao === 'proximos' && txSelecionada.installment_group_id) {
      const res = await supabase
        .from('transactions')
        .delete()
        .eq('installment_group_id', txSelecionada.installment_group_id)
        .gte('date', txSelecionada.date)
      error = res.error
    } else {
      const res = await supabase.from('transactions').delete().eq('id', txSelecionada.id)
      error = res.error
    }

    if (error) {
      setSalvando(false)
      setErroGeral('Erro ao excluir movimentação: ' + error.message)
      return
    }

    // Se excluiu um pagamento/adiantamento de fatura, ressincroniza card_invoices no banco
    if (txSelecionada.kind === 'pagamento_fatura' && txSelecionada.invoice_id) {
      const { data: restantes } = await supabase
        .from('transactions')
        .select('amount, notes')
        .eq('invoice_id', txSelecionada.invoice_id)
        .eq('kind', 'pagamento_fatura')

      const totalPagoRestante = (restantes ?? [])
        .filter((r) => r.notes !== 'adiantamento')
        .reduce((acc, r) => acc + Number(r.amount || 0), 0)

      await supabase
        .from('card_invoices')
        .update({
          paid_amount: totalPagoRestante,
          status: totalPagoRestante > 0 ? 'parcial' : 'aberta',
          paid_at: totalPagoRestante > 0 ? getHojeISO() : null,
        })
        .eq('id', txSelecionada.invoice_id)
    }

    setSalvando(false)
    setTxSelecionada(null)
    mostrarFeedback('Movimentação excluída do banco com sucesso!')
    await carregarDados()
  }

  const getLabelContaOuCartao = (tx: DbTransaction): string => {
    if (tx.payment_method === 'credito' && tx.card_id) {
      return `${mapaCartoes[tx.card_id] || 'Cartão'} • Crédito`
    }
    if (tx.kind === 'transferencia' && tx.account_id && tx.destination_account_id) {
      return `${mapaContas[tx.account_id] || 'Conta'} → ${
        mapaContas[tx.destination_account_id] || 'Conta'
      }`
    }
    if (tx.account_id) {
      return `${mapaContas[tx.account_id] || 'Conta'} • Conta`
    }
    if (tx.card_id) {
      return mapaCartoes[tx.card_id] || 'Cartão'
    }
    return '—'
  }

  const inicioContagem =
    transacoesFiltradas.length === 0 ? 0 : (paginaSegura - 1) * linhasPorPagina + 1
  const fimContagem = Math.min(paginaSegura * linhasPorPagina, transacoesFiltradas.length)

  return (
    <div ref={containerRef} className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      {/* Sidebar Flutuante / Nav Mobile */}
      <Sidebar />

      {/* Conteúdo Principal */}
      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 mb-3 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Movimentações</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Acompanhe tudo que entrou, saiu ou foi transferido.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
            >
              + Nova movimentação
            </button>
          </header>

          {erroGeral && (
            <div className="mb-3 bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2 rounded-xl text-xs flex items-center justify-between shrink-0">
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

          {/* Cards de Resumo Superiores (somente movimentações efetivadas no caixa) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 mb-3 shrink-0">
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Entradas (recebidas)
              </span>
              <h3 className="text-lg font-bold text-emerald-400 mt-0.5 tabular-nums">
                {formatarMoedaBR(kpis.entradas)}
              </h3>
            </div>
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Saídas (pagas)
              </span>
              <h3 className="text-lg font-bold text-red-400 mt-0.5 tabular-nums">
                {formatarMoedaBR(kpis.saidas)}
              </h3>
            </div>
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Saldo do período
              </span>
              <h3
                className={`text-lg font-bold mt-0.5 tabular-nums ${
                  kpis.saldo >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {kpis.saldo >= 0 ? '+ ' : '- '}
                {formatarMoedaBR(Math.abs(kpis.saldo))}
              </h3>
            </div>
          </div>

          {/* Barra de Filtros */}
          <div className="bg-[#111827] border border-gray-800/80 p-2.5 rounded-2xl flex items-center justify-between gap-3 mb-3 shrink-0">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="flex flex-wrap bg-[#1f2937]/60 p-1 rounded-xl shrink-0">
                {(
                  ['Todos', 'Receitas', 'Despesas', 'Transferências', 'Cartões'] as const
                ).map((aba) => (
                  <button
                    key={aba}
                    type="button"
                    onClick={() => {
                      setFiltroAba(aba)
                      setPaginaAtual(1)
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-lg transition-all cursor-pointer ${
                      filtroAba === aba
                        ? 'bg-blue-600 text-white shadow-md'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    {aba}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => {
                    setBusca(e.target.value)
                    setPaginaAtual(1)
                  }}
                  placeholder="Buscar movimentação..."
                  className="w-full bg-[#1f2937]/60 border border-gray-700/60 rounded-xl px-3 py-1.5 pl-8 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {temFiltroColunaAtivo && (
                <button
                  type="button"
                  onClick={() => {
                    setFiltrosCategoriaIds([])
                    setFiltrosContaCartao([])
                    setFiltrosStatus([])
                    setBusca('')
                    setPaginaAtual(1)
                  }}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-gray-800/80 hover:bg-gray-700 border border-gray-700 text-gray-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" /> Limpar filtros
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setOrdemData((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                  setPaginaAtual(1)
                }}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-[#1f2937]/60 hover:bg-gray-700 border border-gray-700/60 text-gray-300 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Inverter ordem das datas"
              >
                <ArrowUpDown className="w-3 h-3 text-blue-400" />
                {ordemData === 'asc' ? 'Parcelas + Crescente ↑' : 'Mais recentes ↓'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setFiltrarTodosPeriodos((prev) => !prev)
                  setPaginaAtual(1)
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                  filtrarTodosPeriodos
                    ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                    : 'bg-[#1f2937]/60 border-gray-700/60 text-gray-400 hover:text-white'
                }`}
              >
                Todos os meses
              </button>

              {!filtrarTodosPeriodos && (
                <SeletorMesAno
                  mes={mesSelecionado}
                  ano={anoSelecionado}
                  onChange={(novoMes, novoAno) => {
                    setMesSelecionado(novoMes)
                    setAnoSelecionado(novoAno)
                    setPaginaAtual(1)
                  }}
                />
              )}
            </div>
          </div>

          {/* Bloco da Tabela */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col justify-between overflow-hidden">
            <div className="overflow-y-auto flex-1 min-h-0 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#111827] z-20 border-b border-gray-800">
                  <tr className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => {
                          setOrdemData((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                          setPaginaAtual(1)
                        }}
                        className="flex items-center gap-1 hover:text-white cursor-pointer"
                        title="Inverter ordem das datas"
                      >
                        Data
                        <ArrowUpDown className="w-3 h-3 text-blue-400" />
                      </button>
                    </th>
                    <th className="py-2.5 px-4">Descrição</th>

                    {/* Filtro Categoria (multi-seleção) */}
                    <th className="py-2.5 px-4 relative" data-mov-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'colCat' ? null : 'colCat')
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtrosCategoriaIds.length > 0 ? 'text-blue-400' : ''
                        }`}
                      >
                        Categoria
                        {filtrosCategoriaIds.length > 0 ? ` (${filtrosCategoriaIds.length})` : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>

                      {openDropdown === 'colCat' && (
                        <div className="absolute left-4 top-full mt-1 w-56 max-h-64 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 normal-case font-normal space-y-0.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full">
                          {filtrosCategoriaIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setFiltrosCategoriaIds([])
                                setPaginaAtual(1)
                              }}
                              className="w-full text-left px-2.5 py-1 text-[11px] text-blue-300 hover:bg-gray-700 rounded-lg cursor-pointer mb-1 border-b border-gray-700/80 pb-1.5"
                            >
                              Limpar seleção ({filtrosCategoriaIds.length})
                            </button>
                          )}
                          {categorias
                            .filter((c) => c.system_key !== 'cards_total')
                            .map((c) => {
                              const marcado = filtrosCategoriaIds.includes(c.id)
                              return (
                                <label
                                  key={c.id}
                                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                    marcado
                                      ? 'bg-blue-600/20 text-blue-300 font-medium'
                                      : 'text-gray-200 hover:bg-gray-700'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={marcado}
                                    onChange={() => toggleFiltroCategoria(c.id)}
                                    className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer shrink-0"
                                  />
                                  <span className="truncate">{c.name}</span>
                                </label>
                              )
                            })}
                        </div>
                      )}
                    </th>

                    {/* Filtro Conta / Cartão (multi-seleção) */}
                    <th className="py-2.5 px-4 relative" data-mov-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'colConta' ? null : 'colConta')
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtrosContaCartao.length > 0 ? 'text-blue-400' : ''
                        }`}
                      >
                        Conta / Cartão
                        {filtrosContaCartao.length > 0 ? ` (${filtrosContaCartao.length})` : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>

                      {openDropdown === 'colConta' && (
                        <div className="absolute left-4 top-full mt-1 w-56 max-h-64 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 normal-case font-normal space-y-0.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full">
                          {filtrosContaCartao.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setFiltrosContaCartao([])
                                setPaginaAtual(1)
                              }}
                              className="w-full text-left px-2.5 py-1 text-[11px] text-blue-300 hover:bg-gray-700 rounded-lg cursor-pointer mb-1 border-b border-gray-700/80 pb-1.5"
                            >
                              Limpar seleção ({filtrosContaCartao.length})
                            </button>
                          )}
                          {contas.map((c) => {
                            const key = `acc:${c.id}`
                            const marcado = filtrosContaCartao.includes(key)
                            return (
                              <label
                                key={key}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                  marcado
                                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() => toggleFiltroContaCartao(key)}
                                  className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer shrink-0"
                                />
                                <span className="truncate">Conta: {c.name}</span>
                              </label>
                            )
                          })}
                          {cartoes.map((c) => {
                            const key = `card:${c.id}`
                            const marcado = filtrosContaCartao.includes(key)
                            return (
                              <label
                                key={key}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                  marcado
                                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                                    : 'text-blue-300/90 hover:bg-gray-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() => toggleFiltroContaCartao(key)}
                                  className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer shrink-0"
                                />
                                <span className="truncate">Cartão: {c.name}</span>
                              </label>
                            )
                          })}
                        </div>
                      )}
                    </th>

                    {/* Filtro Tipo / Status (multi-seleção + atalhos Em aberto / Efetivados) */}
                    <th className="py-2.5 px-4 relative" data-mov-dropdown="true">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'colStatus' ? null : 'colStatus')
                        }
                        className={`flex items-center gap-1 cursor-pointer hover:text-white ${
                          filtrosStatus.length > 0 ? 'text-blue-400' : ''
                        }`}
                      >
                        Tipo / Status
                        {filtrosStatus.length > 0 ? ` (${filtrosStatus.length})` : ''}{' '}
                        <ChevronDown className="w-3 h-3" />
                      </button>

                      {openDropdown === 'colStatus' && (
                        <div className="absolute left-4 top-full mt-1 w-52 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-1.5 z-30 normal-case font-normal space-y-1">
                          <div className="grid grid-cols-2 gap-1 pb-1.5 border-b border-gray-700/80">
                            <button
                              type="button"
                              onClick={() => {
                                setFiltrosStatus(['pendente', 'a_vencer', 'a_receber', 'atrasado'])
                                setPaginaAtual(1)
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-medium cursor-pointer"
                            >
                              Em aberto
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFiltrosStatus(['pago', 'recebido', 'concluida'])
                                setPaginaAtual(1)
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-medium cursor-pointer"
                            >
                              Efetivados
                            </button>
                          </div>
                          {(
                            [
                              { v: 'atrasado', l: 'Atrasado' },
                              { v: 'pendente', l: 'Pendente' },
                              { v: 'a_vencer', l: 'A vencer' },
                              { v: 'a_receber', l: 'A receber' },
                              { v: 'na_fatura', l: 'Na fatura' },
                              { v: 'pago', l: 'Pago' },
                              { v: 'recebido', l: 'Recebido' },
                              { v: 'concluida', l: 'Concluída' },
                            ] as { v: 'na_fatura' | TransactionStatus; l: string }[]
                          ).map((st) => {
                            const marcado = filtrosStatus.includes(st.v)
                            return (
                              <label
                                key={st.v}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                                  marcado
                                    ? 'bg-blue-600/20 text-blue-300 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={marcado}
                                  onChange={() => toggleFiltroStatus(st.v)}
                                  className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer"
                                />
                                <span>{st.l}</span>
                              </label>
                            )
                          })}
                          {filtrosStatus.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setFiltrosStatus([])
                                setPaginaAtual(1)
                              }}
                              className="w-full mt-1 pt-1.5 border-t border-gray-700/80 text-center text-[11px] text-gray-400 hover:text-white cursor-pointer"
                            >
                              Limpar status
                            </button>
                          )}
                        </div>
                      )}
                    </th>

                    <th className="py-2.5 px-4 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/50 text-xs">
                  {loading || !periodoInicializado ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-gray-500">
                        Carregando movimentações do Supabase...
                      </td>
                    </tr>
                  ) : itensPagina.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-14 text-center text-gray-500">
                        <p className="text-xs font-medium text-gray-400">
                          Nenhuma movimentação encontrada para{' '}
                          {filtrarTodosPeriodos
                            ? 'os filtros selecionados'
                            : `${MESES_PT[mesSelecionado]} de ${anoSelecionado}`}
                          .
                        </p>
                        <p className="text-[11px] text-gray-500 mt-1">
                          Clique em &ldquo;+ Nova movimentação&rdquo; para lançar seu primeiro registro real.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    itensPagina.map((tx) => {
                      const ehCreditoCompra =
                        tx.payment_method === 'credito' && tx.kind === 'despesa'
                      const tipoInfo = getTipoLabel(tx)
                      const statusInfo = getStatusInfo(tx, mapaFaturas)
                      const efetivado = isStatusEfetivado(tx.status)

                      // Regras visuais de cor:
                      // - Compra no crédito: BRANCO (não saiu da conta ainda)
                      // - Pagamento de fatura / Despesa paga / Investimento pago: VERMELHO (- R$)
                      // - Receita recebida / Reembolso recebido / Resgate / Ajuste positivo: VERDE (+ R$)
                      // - Pendente / A receber / Transferência neutra: BRANCO / CINZA suave
                      const ehSaidaCaixa =
                        !ehCreditoCompra &&
                        (tx.kind === 'despesa' ||
                          tx.kind === 'pagamento_fatura' ||
                          tx.kind === 'investimento' ||
                          tx.kind === 'aporte_reserva' ||
                          (tx.kind === 'ajuste_saldo' && tx.status === 'pago'))

                      const ehEntradaCaixa =
                        tx.kind === 'receita' ||
                        tx.kind === 'reembolso_terceiro' ||
                        tx.kind === 'resgate_reserva' ||
                        tx.kind === 'rendimento_reserva' ||
                        (tx.kind === 'ajuste_saldo' && tx.status === 'recebido')

                      let corValor = 'text-white'
                      let prefixo = ''
                      if (ehCreditoCompra) {
                        corValor = 'text-white'
                        prefixo = ''
                      } else if (ehSaidaCaixa) {
                        corValor = efetivado ? 'text-red-400' : 'text-gray-300'
                        prefixo = '- '
                      } else if (ehEntradaCaixa) {
                        corValor = efetivado ? 'text-emerald-400' : 'text-gray-300'
                        prefixo = '+ '
                      }

                      const categoriaExibida =
                        ehCreditoCompra || tx.kind === 'pagamento_fatura'
                          ? 'Cartão / Fatura'
                          : tx.category_id
                          ? mapaCategorias[tx.category_id] || '—'
                          : '—'

                      return (
                        <tr
                          key={tx.id}
                          onClick={() => abrirDetalhesTx(tx)}
                          className="hover:bg-gray-800/40 transition-colors cursor-pointer"
                        >
                          <td className="py-2.5 px-4 text-gray-400 tabular-nums whitespace-nowrap">
                            {formatarDataCurtaBR(tx.date)}
                            {isParcelaAnteriorCartao(tx) && (
                              <span
                                title="Parcela vinda de compra parcelada anterior (posicionada no início do mês)"
                                className="ml-1.5 text-[9px] font-medium text-sky-400 bg-sky-500/10 border border-sky-500/25 px-1 py-0.5 rounded"
                              >
                                Parc.
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-white">
                            {tx.description}
                            {tx.installment_total && tx.installment_total > 1 && (
                              <span className="ml-2 text-[10px] text-gray-400 bg-gray-800 px-1.5 py-0.5 rounded">
                                {tx.installment_number}/{tx.installment_total}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-gray-300">{categoriaExibida}</td>
                          <td className="py-2.5 px-4 text-gray-300">
                            {getLabelContaOuCartao(tx)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className={tipoInfo.colorClass}>{tipoInfo.label}</span>
                            <span className="text-gray-500"> • </span>
                            <span className={`${statusInfo.colorClass} font-medium`}>
                              {statusInfo.label}
                            </span>
                          </td>
                          <td className={`py-2.5 px-4 text-right font-semibold tabular-nums ${corValor}`}>
                            {prefixo}
                            {formatarMoedaBR(Number(tx.amount))}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Rodapé da Tabela */}
            <footer className="px-4 py-2.5 bg-[#111827] border-t border-gray-800/80 flex justify-between items-center text-xs text-gray-400 shrink-0">
              <div>
                <span>Verde: entrou na conta • Vermelho: saiu da conta • Branco: crédito/neutro ou pendente</span>
              </div>

              <div className="flex items-center gap-5">
                <div className="relative" data-mov-dropdown="true">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenDropdown(openDropdown === 'linhas' ? null : 'linhas')
                    }
                    className="flex items-center gap-2 bg-[#1f2937]/50 px-3 py-1 rounded-xl border border-gray-700/50 text-gray-300 hover:border-gray-500 transition-colors cursor-pointer"
                  >
                    <span>Linhas por página: {linhasPorPagina}</span>
                    <ChevronDown className="w-3 h-3 text-gray-400" />
                  </button>

                  {openDropdown === 'linhas' && (
                    <div className="absolute bottom-full mb-1 right-0 w-36 bg-[#1f2937] border border-gray-700 rounded-xl shadow-xl overflow-hidden z-20">
                      {[10, 20, 30, 50].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => {
                            setLinhasPorPagina(num)
                            setPaginaAtual(1)
                            setOpenDropdown(null)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs hover:bg-gray-700 transition-colors cursor-pointer ${
                            linhasPorPagina === num
                              ? 'bg-blue-600/30 text-blue-400 font-medium'
                              : 'text-gray-300'
                          }`}
                        >
                          {num} linhas
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <span className="tabular-nums">
                  {inicioContagem}–{fimContagem} de {transacoesFiltradas.length}
                </span>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={paginaSegura <= 1}
                    onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                    className="p-1 rounded-lg hover:bg-gray-800 text-gray-400 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2.5 py-0.5 bg-blue-600 text-white rounded-lg font-medium tabular-nums">
                    {paginaSegura} / {totalPaginas}
                  </span>
                  <button
                    type="button"
                    disabled={paginaSegura >= totalPaginas}
                    onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                    className="p-1 rounded-lg hover:bg-gray-800 text-gray-300 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </footer>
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

      {/* Modal de Nova Movimentação */}
      <ModalNovaMovimentacao
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={(msg) => {
          mostrarFeedback(msg || 'Movimentação salva!')
          carregarDados()
        }}
      />

      {/* Modal de Detalhes / Editar / Baixa / Excluir */}
      {txSelecionada && (
        <div
          onClick={() => setTxSelecionada(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 shadow-2xl [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-blue-400" />
                  Editar movimentação
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {getTipoLabel(txSelecionada).label} •{' '}
                  {getStatusInfo(txSelecionada, mapaFaturas).label}
                  {txSelecionada.card_id && mapaCartoes[txSelecionada.card_id]
                    ? ` • ${mapaCartoes[txSelecionada.card_id]}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTxSelecionada(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarEdicao} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  required
                  value={editDescricao}
                  onChange={(e) => setEditDescricao(e.target.value)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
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
                    value={editValor}
                    onChange={(e) => setEditValor(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={editData}
                    onChange={(e) => setEditData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Permite trocar a Conta Bancária usada (exceto compras no crédito) */}
              {!(txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa') &&
                txSelecionada.account_id !== null && (
                  <div className="relative" data-mov-dropdown="true">
                    <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Conta bancária
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenDropdown(openDropdown === 'editAcc' ? null : 'editAcc')
                      }
                      className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                    >
                      <span className="truncate">
                        {editAccountId
                          ? `${mapaContas[editAccountId] || 'Conta'} (Saldo: ${formatarMoedaBR(
                              saldosContas[editAccountId] ?? 0
                            )})`
                          : 'Selecione a conta'}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                    </button>

                    {openDropdown === 'editAcc' && (
                      <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                        {contas
                          .filter((c) => !c.is_archived)
                          .map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setEditAccountId(c.id)
                                setConfirmandoBaixaNegativa(false)
                                setOpenDropdown(null)
                              }}
                              className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                                editAccountId === c.id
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
                )}

              {/* Permite trocar a Categoria / Linha do Orçamento (Despesa não-crédito ou Receita) */}
              {!(txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa') &&
                (txSelecionada.kind === 'despesa' || txSelecionada.kind === 'receita') && (
                  <div data-mov-dropdown="true">
                    <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Categoria / Linha do Orçamento
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenDropdown(openDropdown === 'editCat' ? null : 'editCat')
                          }
                          className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                        >
                          <span className="truncate">
                            {categoriasEdicao.opcoes.find((o) => o.id === editCategoryId)?.label ||
                              (editCategoryId
                                ? mapaCategorias[editCategoryId] || 'Selecione'
                                : 'Sem categoria')}
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        </button>

                        {openDropdown === 'editCat' && (
                          <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full">
                            {categoriasEdicao.opcoes.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  setEditCategoryId(opt.id)
                                  setOpenDropdown(null)
                                }}
                                className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                                  opt.isChild ? 'pl-6' : 'font-medium'
                                } ${
                                  editCategoryId === opt.id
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

                      <button
                        type="button"
                        onClick={() => setIsCriandoCategoriaEdit((prev) => !prev)}
                        className="bg-gray-800 hover:bg-gray-700 text-blue-400 px-3 rounded-xl text-xs font-medium border border-gray-700 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" /> Nova
                      </button>
                    </div>

                    {isCriandoCategoriaEdit && (
                      <div className="mt-2 bg-[#0d1322] border border-blue-500/30 rounded-xl p-3 space-y-2">
                        <p className="text-[11px] font-semibold text-blue-300">
                          Criar nova linha/sublinha no Orçamento (
                          {txSelecionada.kind === 'receita' ? 'Receita' : 'Despesa'})
                        </p>
                        <input
                          type="text"
                          value={novaCatEditNome}
                          onChange={(e) => setNovaCatEditNome(e.target.value)}
                          placeholder="Nome (ex: Copasa, Pets, Bônus...)"
                          className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                        />
                        <div className="relative" data-mov-dropdown="true">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenDropdown(
                                openDropdown === 'editNovaCatPai' ? null : 'editNovaCatPai'
                              )
                            }
                            className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-gray-200 flex items-center justify-between cursor-pointer"
                          >
                            <span className="truncate">
                              {novaCatEditPaiId
                                ? `Sublinha de: ${
                                    categoriasEdicao.pais.find((p) => p.id === novaCatEditPaiId)
                                      ?.name
                                  }`
                                : 'Linha principal (sem grupo pai)'}
                            </span>
                            <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                          </button>
                          {openDropdown === 'editNovaCatPai' && (
                            <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-lg shadow-xl py-1 z-40">
                              <button
                                type="button"
                                onClick={() => {
                                  setNovaCatEditPaiId('')
                                  setOpenDropdown(null)
                                }}
                                className="w-full text-left px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700 cursor-pointer"
                              >
                                Linha principal (sem grupo pai)
                              </button>
                              {categoriasEdicao.pais.map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => {
                                    setNovaCatEditPaiId(p.id)
                                    setOpenDropdown(null)
                                  }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700 cursor-pointer"
                                >
                                  Sublinha de: {p.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setIsCriandoCategoriaEdit(false)
                              setNovaCatEditNome('')
                              setNovaCatEditPaiId('')
                            }}
                            className="px-2.5 py-1 text-[11px] text-gray-400 hover:text-white cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={criandoCatEdit || !novaCatEditNome.trim()}
                            onClick={handleCriarCategoriaEdit}
                            className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white px-3 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                          >
                            {criandoCatEdit ? 'Criando...' : 'Adicionar'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {/* Trocar cartão + Compra de terceiro + Provisão / Cobertura em compras no cartão já lançadas */}
              {txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa' && (() => {
                const cartoesAtivos = cartoes.filter((c) => !c.is_archived)
                const cardOriginal = cartoes.find((c) => c.id === txSelecionada.card_id) ?? null
                const cardObj =
                  editTrocarCartao && editCardId
                    ? cartoes.find((c) => c.id === editCardId) ?? cardOriginal
                    : cardOriginal
                const mudandoDeCartao =
                  editTrocarCartao && Boolean(cardObj) && cardObj?.id !== txSelecionada.card_id
                const periodoNovoPreview =
                  mudandoDeCartao && cardObj && editData
                    ? calcularPeriodoFatura(editData, cardObj.closing_day)
                    : null
                const mesmaContaCartao =
                  editProvisaoTipo === 'conta' &&
                  Boolean(cardObj) &&
                  editProvisaoOrigemId === cardObj?.linked_account_id
                const valorCompraNum = parseValorBR(editValor)
                const terceiroPreview = editTemTerceiro
                  ? editTerceiroTotal
                    ? valorCompraNum
                    : Math.min(valorCompraNum, parseValorBR(editValorTerceiro))
                  : 0
                const restanteAposTerceiro = Math.max(
                  0,
                  Number((valorCompraNum - terceiroPreview).toFixed(2))
                )
                const provisaoPreview = editTemProvisao
                  ? editProvisaoTotal
                    ? restanteAposTerceiro
                    : Math.min(restanteAposTerceiro, parseValorBR(editValorProvisao))
                  : 0
                const suaPartePreview = Math.max(
                  0,
                  Number((valorCompraNum - terceiroPreview - provisaoPreview).toFixed(2))
                )
                return (
                  <div className="space-y-3">
                    {/* Bloco 0: Trocar cartão da fatura (com alerta de confirmação) */}
                    {cartoesAtivos.length > 1 && (
                      <div
                        className={`border p-3 rounded-xl space-y-2.5 text-xs transition-colors ${
                          mudandoDeCartao
                            ? 'bg-amber-500/10 border-amber-500/40'
                            : 'bg-[#1f2937]/40 border-gray-700/60'
                        }`}
                      >
                        <label className="flex items-center gap-2 text-gray-200 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            checked={editTrocarCartao}
                            onChange={(e) => {
                              const c = e.target.checked
                              setEditTrocarCartao(c)
                              if (c) {
                                const outro = cartoesAtivos.find(
                                  (card) => card.id !== txSelecionada.card_id
                                )
                                setEditCardId(outro?.id || txSelecionada.card_id || '')
                              } else {
                                setEditCardId(txSelecionada.card_id || '')
                              }
                            }}
                            className="rounded bg-gray-800 border-gray-600 text-amber-500 cursor-pointer"
                          />
                          <CreditCard className="w-3.5 h-3.5 text-amber-400" />
                          <span>
                            Trocar cartão da fatura{' '}
                            <span className="text-gray-400 font-normal">
                              (atual: {cardOriginal?.name || 'Cartão'})
                            </span>
                          </span>
                        </label>

                        {editTrocarCartao && (
                          <div className="pl-5 space-y-2">
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-1">
                                Novo cartão de crédito
                              </label>
                              <select
                                value={editCardId}
                                onChange={(e) => setEditCardId(e.target.value)}
                                className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500"
                              >
                                {cartoesAtivos.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name} (fecha dia {String(c.closing_day).padStart(2, '0')} • vence dia{' '}
                                    {String(c.due_day).padStart(2, '0')})
                                    {c.id === txSelecionada.card_id ? ' — atual' : ''}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {mudandoDeCartao && cardObj && (
                              <div className="bg-amber-500/15 border border-amber-500/35 rounded-lg p-2.5 text-[11px] text-amber-200 flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                                <p className="leading-snug">
                                  <strong>Atenção:</strong> você vai mover{' '}
                                  {escopoAlteracao === 'proximos' &&
                                  (txSelecionada.recurring_rule_id ||
                                    txSelecionada.installment_group_id)
                                    ? 'este e os próximos meses'
                                    : 'este lançamento'}{' '}
                                  de <strong>{cardOriginal?.name || 'Cartão atual'}</strong> para{' '}
                                  <strong>{cardObj.name}</strong>
                                  {periodoNovoPreview
                                    ? ` (este mês entra na fatura ${MESES_PT[periodoNovoPreview.month - 1]}/${periodoNovoPreview.year})`
                                    : ''}
                                  . As faturas e limites dos dois cartões serão recalculados
                                  automaticamente.
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Bloco 1: Compra de terceiro / dividir valor */}
                    <div className="bg-[#1f2937]/40 border border-gray-700/60 p-3 rounded-xl space-y-2.5 text-xs">
                      <label className="flex items-center gap-2 text-gray-200 cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={editTemTerceiro}
                          onChange={(e) => {
                            const c = e.target.checked
                            setEditTemTerceiro(c)
                            if (c && !editValorTerceiro && !editTerceiroTotal) {
                              setEditTerceiroTotal(false)
                            }
                          }}
                          className="rounded bg-gray-800 border-gray-600 text-sky-500 cursor-pointer"
                        />
                        <Users className="w-3.5 h-3.5 text-sky-400" />
                        <span>Compra de terceiro / dividir valor</span>
                      </label>

                      {editTemTerceiro && (
                        <div className="pl-5 space-y-2">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setEditTerceiroTotal(true)}
                              className={`flex-1 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                editTerceiroTotal
                                  ? 'bg-sky-600/20 border-sky-500/40 text-sky-300'
                                  : 'bg-[#111827] border-gray-700 text-gray-400'
                              }`}
                            >
                              Total (100%)
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditTerceiroTotal(false)}
                              className={`flex-1 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                !editTerceiroTotal
                                  ? 'bg-sky-600/20 border-sky-500/40 text-sky-300'
                                  : 'bg-[#111827] border-gray-700 text-gray-400'
                              }`}
                            >
                              Parcial
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {!editTerceiroTotal && (
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-1">
                                  Valor do terceiro (R$)
                                </label>
                                <input
                                  type="text"
                                  value={editValorTerceiro}
                                  onChange={(e) => setEditValorTerceiro(e.target.value)}
                                  placeholder="0,00"
                                  className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                />
                              </div>
                            )}
                            <div className={editTerceiroTotal ? 'col-span-2' : ''}>
                              <label className="block text-[10px] text-gray-400 mb-1">
                                Quem vai pagar
                              </label>
                              <input
                                type="text"
                                value={editNomeTerceiro}
                                onChange={(e) => setEditNomeTerceiro(e.target.value)}
                                placeholder="Ex: Mãe, Namorada, Amigo..."
                                className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                          </div>

                          <label className="flex items-center gap-2 text-gray-300 cursor-pointer text-[11px]">
                            <input
                              type="checkbox"
                              checked={editGerarReembolso}
                              onChange={(e) => setEditGerarReembolso(e.target.checked)}
                              className="rounded bg-gray-800 border-gray-600 text-sky-500 cursor-pointer"
                            />
                            <span>Sincronizar &quot;A receber&quot; no Planejamento</span>
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Bloco 2: Provisão / Cobertura */}
                    <div className="bg-[#1f2937]/40 border border-gray-700/60 p-3 rounded-xl space-y-2.5 text-xs">
                      <label className="flex items-center gap-2 text-gray-200 cursor-pointer font-medium">
                        <input
                          type="checkbox"
                          checked={editTemProvisao}
                          onChange={(e) => {
                            const c = e.target.checked
                            setEditTemProvisao(c)
                            if (c && !editProvisaoOrigemId) {
                              if (reservas.length > 0) {
                                setEditProvisaoTipo('reserva')
                                setEditProvisaoOrigemId(reservas[0].id)
                              } else if (contas.length > 0) {
                                setEditProvisaoTipo('conta')
                                setEditProvisaoOrigemId(contas[0].id)
                              }
                            }
                          }}
                          className="rounded bg-gray-800 border-gray-600 text-violet-500 cursor-pointer"
                        />
                        <PiggyBank className="w-3.5 h-3.5 text-violet-400" />
                        <span>Abater com provisão / reserva (já separado)</span>
                      </label>

                      {editTemProvisao && (
                        <div className="pl-5 space-y-2">
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setEditProvisaoTotal(true)}
                              className={`flex-1 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                editProvisaoTotal
                                  ? 'bg-violet-600/20 border-violet-500/40 text-violet-300'
                                  : 'bg-[#111827] border-gray-700 text-gray-400'
                              }`}
                            >
                              {terceiroPreview > 0
                                ? `Restante (${formatarMoedaBR(restanteAposTerceiro)})`
                                : 'Total (100%)'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditProvisaoTotal(false)}
                              className={`flex-1 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                !editProvisaoTotal
                                  ? 'bg-violet-600/20 border-violet-500/40 text-violet-300'
                                  : 'bg-[#111827] border-gray-700 text-gray-400'
                              }`}
                            >
                              Parcial
                            </button>
                          </div>

                          {!editProvisaoTotal && (
                            <div>
                              <label className="block text-[10px] text-gray-400 mb-1">
                                Valor abatido (R$)
                              </label>
                              <input
                                type="text"
                                value={editValorProvisao}
                                onChange={(e) => setEditValorProvisao(e.target.value)}
                                placeholder="0,00"
                                className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2">
                            <div className="flex bg-[#111827] p-0.5 rounded-lg border border-gray-700 text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditProvisaoTipo('reserva')
                                  setEditProvisaoOrigemId(reservas[0]?.id || '')
                                }}
                                className={`flex-1 py-1 rounded-md font-medium cursor-pointer ${
                                  editProvisaoTipo === 'reserva'
                                    ? 'bg-violet-600/30 text-violet-200'
                                    : 'text-gray-400 hover:text-white'
                                }`}
                              >
                                Reserva
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditProvisaoTipo('conta')
                                  setEditProvisaoOrigemId(contas[0]?.id || '')
                                }}
                                className={`flex-1 py-1 rounded-md font-medium cursor-pointer ${
                                  editProvisaoTipo === 'conta'
                                    ? 'bg-violet-600/30 text-violet-200'
                                    : 'text-gray-400 hover:text-white'
                                }`}
                              >
                                Conta
                              </button>
                            </div>

                            <select
                              value={editProvisaoOrigemId}
                              onChange={(e) => setEditProvisaoOrigemId(e.target.value)}
                              className="w-full bg-[#111827] border border-gray-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-violet-500"
                            >
                              {editProvisaoTipo === 'reserva' ? (
                                reservas.length === 0 ? (
                                  <option value="">Sem reservas</option>
                                ) : (
                                  reservas.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name} ({formatarMoedaBR(saldosReservas[r.id] ?? 0)})
                                    </option>
                                  ))
                                )
                              ) : (
                                contas
                                  .filter((c) => !c.is_archived)
                                  .map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name} ({formatarMoedaBR(saldosContas[c.id] ?? 0)})
                                    </option>
                                  ))
                              )}
                            </select>
                          </div>

                          {mesmaContaCartao ? (
                            <p className="text-[10px] text-gray-400">
                              Dinheiro já está na conta vinculada ao cartão — apenas abate da sua parte estimada.
                            </p>
                          ) : (
                            <label className="flex items-center gap-2 text-gray-300 cursor-pointer text-[11px]">
                              <input
                                type="checkbox"
                                checked={editGerarCobertura}
                                onChange={(e) => setEditGerarCobertura(e.target.checked)}
                                className="rounded bg-gray-800 border-gray-600 text-violet-500 cursor-pointer"
                              />
                              <span>
                                {editProvisaoTipo === 'reserva'
                                  ? 'Sincronizar resgate de cobertura no Planejamento'
                                  : 'Sincronizar transferência prevista no Planejamento'}
                              </span>
                            </label>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Resumo em tempo real da divisão da compra */}
                    {(terceiroPreview > 0 || provisaoPreview > 0) && (
                      <div className="bg-[#0d1322] border border-gray-800 rounded-xl px-3 py-2 text-[11px] space-y-1">
                        <div className="flex justify-between text-gray-400">
                          <span>Total da compra</span>
                          <span className="tabular-nums text-white font-medium">
                            {formatarMoedaBR(valorCompraNum)}
                          </span>
                        </div>
                        {terceiroPreview > 0 && (
                          <div className="flex justify-between text-sky-400">
                            <span>Terceiro ({editNomeTerceiro.trim() || 'Terceiro'})</span>
                            <span className="tabular-nums">- {formatarMoedaBR(terceiroPreview)}</span>
                          </div>
                        )}
                        {provisaoPreview > 0 && (
                          <div className="flex justify-between text-violet-400">
                            <span>Provisão ({editProvisaoTipo === 'reserva' ? 'Reserva' : 'Conta'})</span>
                            <span className="tabular-nums">- {formatarMoedaBR(provisaoPreview)}</span>
                          </div>
                        )}
                        <div className="flex justify-between pt-1 border-t border-gray-800 text-amber-300 font-semibold">
                          <span>Sua parte líquida na fatura</span>
                          <span className="tabular-nums">{formatarMoedaBR(suaPartePreview)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })()}

              {(txSelecionada.recurring_rule_id || txSelecionada.installment_group_id) && (
                <div className="bg-[#1f2937]/50 border border-gray-700/60 p-3 rounded-xl space-y-1.5 text-xs">
                  <span className="text-[11px] font-medium text-gray-300 block">
                    Aplicar alteração/exclusão em:
                  </span>
                  <div className="flex gap-4">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={escopoAlteracao === 'este'}
                        onChange={() => setEscopoAlteracao('este')}
                      />
                      <span>Só este mês</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={escopoAlteracao === 'proximos'}
                        onChange={() => setEscopoAlteracao('proximos')}
                      />
                      <span>Este e os próximos</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Baixa rápida OU Estorno para Pendente / A receber */}
              {!(txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa') &&
                !isStatusEfetivado(txSelecionada.status) && (
                  <>
                    {confirmandoBaixaNegativa ? (
                      <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-200 space-y-2">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          <p className="text-[11px]">
                            A conta <strong>{mapaContas[editAccountId] || 'selecionada'}</strong> tem saldo de{' '}
                            <strong>{formatarMoedaBR(saldosContas[editAccountId] ?? 0)}</strong> e ficará negativa ao confirmar este pagamento. Deseja prosseguir mesmo assim?
                          </p>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmandoBaixaNegativa(false)}
                            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-[11px] cursor-pointer"
                          >
                            Voltar
                          </button>
                          <button
                            type="button"
                            disabled={salvando}
                            onClick={() => handleConfirmarBaixa(true)}
                            className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-gray-950 font-bold rounded-lg text-[11px] cursor-pointer"
                          >
                            Confirmar mesmo assim
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={salvando}
                        onClick={() => handleConfirmarBaixa(false)}
                        className="w-full bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-emerald-400 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Marcar como{' '}
                        {txSelecionada.kind === 'receita' ||
                        txSelecionada.kind === 'reembolso_terceiro'
                          ? 'Recebido'
                          : 'Pago'}
                      </button>
                    )}
                  </>
                )}

              {!(txSelecionada.payment_method === 'credito' && txSelecionada.kind === 'despesa') &&
                isStatusEfetivado(txSelecionada.status) &&
                (txSelecionada.kind === 'despesa' ||
                  txSelecionada.kind === 'receita' ||
                  txSelecionada.kind === 'reembolso_terceiro' ||
                  txSelecionada.kind === 'investimento' ||
                  txSelecionada.kind === 'transferencia') && (
                  <button
                    type="button"
                    disabled={salvando}
                    onClick={handleEstornarParaPendente}
                    className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {txSelecionada.kind === 'receita' ||
                    txSelecionada.kind === 'reembolso_terceiro'
                      ? 'Estornar (voltar para A receber)'
                      : 'Estornar (voltar para Pendente)'}
                  </button>
                )}

              <div className="flex gap-2.5 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  disabled={salvando}
                  onClick={handleExcluirTx}
                  className="px-3.5 py-2.5 bg-red-500/15 hover:bg-red-500/25 text-red-400 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Excluir
                </button>
                <button
                  type="button"
                  onClick={() => setTxSelecionada(null)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
