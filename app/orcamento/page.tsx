'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Sidebar from '@/app/components/Sidebar'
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
  calcularSaldoReserva,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  isResgateCoberturaFatura,
  isStatusEfetivado,
  montarDataDiaNoMes,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderPlus,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'

const MESES_SIGLA = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
]

// Grid compartilhado com espaço confortável para 2 casas decimais (ex: 1.234,56) + pontinho de pendência
const MATRIX_GRID = 'grid grid-cols-[215px_repeat(12,minmax(66px,1fr))] items-center'

interface DbMonthlyEstimate {
  id: string
  user_id: string
  category_id: string
  reference_year: number
  reference_month: number // 1..12
  estimated_amount: number
}

interface CardMesDetalhe {
  card: DbCreditCard
  refYear: number
  refMonth: number
  faturaDb?: DbCardInvoice
  fechamentoIso: string
  vencimentoIso: string
  compras: number
  estornos: number
  adiantamentos: number
  pagamentos: number
  faturaAtual: number
  terceiros: number
  suaParteEstimada: number
  saldoAPagar: number
  temPendencia: boolean
  ehAntesDoFechamento: boolean
}

interface SubItemMatriz {
  id: string
  nome: string
  valores: number[] // 12 meses (0..11)
  txValores: number[]
  estValores: number[]
  pendenteMes: boolean[] // 12 meses: true se há algo a pagar/receber pendente
  cartaoLink?: string
  ehAdiantamento?: boolean
  cardDetalhesMes?: CardMesDetalhe[]
  categoriaDb?: DbBudgetCategory
}

interface LinhaMatriz {
  id: string
  nome: string
  systemKey: string | null
  valores: number[]
  txValores: number[]
  estValores: number[]
  pendenteMes: boolean[]
  ehAdiantamento?: boolean
  subitens: SubItemMatriz[]
  categoriaDb?: DbBudgetCategory
}

function formatarNumeroCelula(valor: number): string {
  if (Math.abs(valor) < 0.005) return '0,00'
  return valor.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function formatarMoedaKpi(valor: number): string {
  return Math.abs(valor).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export default function OrcamentoPage() {
  const router = useRouter()

  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [hojeIso, setHojeIso] = useState('')
  const [anoCorrenteReal, setAnoCorrenteReal] = useState(2026)
  const [mesCorrenteIdxReal, setMesCorrenteIdxReal] = useState(-1)
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [isAnoDropdownOpen, setIsAnoDropdownOpen] = useState(false)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [contas, setContas] = useState<DbAccount[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])
  const [estimativas, setEstimativas] = useState<DbMonthlyEstimate[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [reservas, setReservas] = useState<DbReserve[]>([])

  // Grupos expandidos
  const [gruposExpandidos, setGruposExpandidos] = useState<Record<string, boolean>>({})

  // MODAL 1: Nova linha / Adicionar subitem
  const [isModalLinhaOpen, setIsModalLinhaOpen] = useState(false)
  const [modalSecao, setModalSecao] = useState<'despesa' | 'receita'>('despesa')
  const [modalModo, setModalModo] = useState<'categoria' | 'subitem'>('categoria')
  const [modalCategoriaPaiId, setModalCategoriaPaiId] = useState<string>('')
  const [modalNome, setModalNome] = useState('')
  const [modalValorMensal, setModalValorMensal] = useState('')
  const [isModalPaiOpen, setIsModalPaiOpen] = useState(false)

  // MODAL 2: Ação na Célula (Lançar Previsão/Recorrência sincronizada com Planejamento + Pagar Pendentes + Teto)
  const [celulaSelecionada, setCelulaSelecionada] = useState<{
    categoryId: string
    categoryName: string
    section: 'receita' | 'despesa' | 'aporte_reserva' | 'resgate_reserva'
    reserveId?: string
    mesIdx: number // 0..11
    txValor: number
    estAtual: number
  } | null>(null)
  const [abaModalCelula, setAbaModalCelula] = useState<'lancar' | 'teto'>('lancar')
  // Campos da aba "Lançar previsão / recorrência"
  const [lancDescricao, setLancDescricao] = useState('')
  const [lancValor, setLancValor] = useState('')
  const [lancData, setLancData] = useState('')
  const [lancContaId, setLancContaId] = useState('')
  const [lancFrequencia, setLancFrequencia] = useState<'unico' | 'ateDez' | 'qtd' | 'continuo'>('unico')
  const [lancQtdMeses, setLancQtdMeses] = useState('6')
  const [isLancContaOpen, setIsLancContaOpen] = useState(false)
  // Campos da aba "Teto / meta"
  const [editEstValor, setEditEstValor] = useState('')
  const [aplicarRestoAno, setAplicarRestoAno] = useState(false)
  // Confirmação de baixa com escolha de conta, valor, data e alerta de saldo insuficiente
  const [txParaBaixarCelula, setTxParaBaixarCelula] = useState<DbTransaction | null>(null)
  const [baixaCelulaContaId, setBaixaCelulaContaId] = useState('')
  const [baixaCelulaData, setBaixaCelulaData] = useState('')
  const [baixaCelulaValor, setBaixaCelulaValor] = useState('')
  const [isBaixaCelulaContaOpen, setIsBaixaCelulaContaOpen] = useState(false)

  // MODAL 3: Ação rápida de Pagamento/Adiantamento de Fatura de Cartão ao clicar na célula de Cartões
  const [faturaCelulaModal, setFaturaCelulaModal] = useState<{
    mesIdx: number
    detalhe: CardMesDetalhe
  } | null>(null)
  const [pagarCardContaId, setPagarCardContaId] = useState('')
  const [pagarCardValor, setPagarCardValor] = useState('')
  const [pagarCardData, setPagarCardData] = useState('')
  const [isPagarCardContaOpen, setIsPagarCardContaOpen] = useState(false)

  // MODAL 4: Editar / Arquivar categoria
  const [catParaEditar, setCatParaEditar] = useState<DbBudgetCategory | null>(null)
  const [editCatNome, setEditCatNome] = useState('')

  const anoDropdownRef = useRef<HTMLDivElement>(null)
  const modalPaiRef = useRef<HTMLDivElement>(null)
  const lancContaRef = useRef<HTMLDivElement>(null)
  const pagarCardContaRef = useRef<HTMLDivElement>(null)
  const baixaCelulaContaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const agora = new Date()
    const ano = agora.getFullYear()
    setHojeIso(getHojeISO())
    setAnoCorrenteReal(ano)
    setMesCorrenteIdxReal(agora.getMonth())
    setAnoSelecionado(ano)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (anoDropdownRef.current && !anoDropdownRef.current.contains(target)) {
        setIsAnoDropdownOpen(false)
      }
      if (modalPaiRef.current && !modalPaiRef.current.contains(target)) {
        setIsModalPaiOpen(false)
      }
      if (lancContaRef.current && !lancContaRef.current.contains(target)) {
        setIsLancContaOpen(false)
      }
      if (pagarCardContaRef.current && !pagarCardContaRef.current.contains(target)) {
        setIsPagarCardContaOpen(false)
      }
      if (baixaCelulaContaRef.current && !baixaCelulaContaRef.current.contains(target)) {
        setIsBaixaCelulaContaOpen(false)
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

    const [resContas, resCats, resEst, resTx, resCards, resInv, resRes] = await Promise.all([
      supabase
        .from('accounts')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase
        .from('budget_categories')
        .select('*')
        .eq('is_archived', false)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('monthly_budget_estimates')
        .select('*')
        .eq('reference_year', anoSelecionado),
      fetchAllTransactions(supabase),
      supabase
        .from('credit_cards')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase.from('card_invoices').select('*'),
      supabase
        .from('reserves')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
    ])

    if (!resContas.error) setContas((resContas.data as DbAccount[]) ?? [])

    if (resCats.error) setErroGeral(resCats.error.message)
    else {
      const listaCats = (resCats.data as DbBudgetCategory[]) ?? []
      setCategorias(listaCats)
      setGruposExpandidos((prev) => {
        if (Object.keys(prev).length > 0) return prev
        const inicial: Record<string, boolean> = {
          'system-cards-advances': true,
        }
        listaCats.forEach((c) => {
          if (c.system_key === 'cards_total' || c.name.toLowerCase().includes('salár')) {
            inicial[c.id] = true
          }
        })
        return inicial
      })
    }

    if (!resEst.error) setEstimativas((resEst.data as DbMonthlyEstimate[]) ?? [])
    if (!resTx.error) setTransacoes((resTx.data as DbTransaction[]) ?? [])
    if (!resCards.error) setCartoes((resCards.data as DbCreditCard[]) ?? [])
    if (!resInv.error) setFaturas((resInv.data as DbCardInvoice[]) ?? [])
    if (!resRes.error) setReservas((resRes.data as DbReserve[]) ?? [])

    setLoading(false)
  }, [anoSelecionado])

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

  const anosDisponiveis = useMemo(
    () => [anoCorrenteReal - 1, anoCorrenteReal, anoCorrenteReal + 1, anoCorrenteReal + 2],
    [anoCorrenteReal]
  )

  const mesDestaqueIdx = anoSelecionado === anoCorrenteReal ? mesCorrenteIdxReal : -1

  const mapaFaturasPorId = useMemo(() => {
    const m: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      m[f.id] = f
    })
    return m
  }, [faturas])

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

  const mapaReservas = useMemo(() => {
    const m: Record<string, DbReserve> = {}
    reservas.forEach((r) => {
      m[r.id] = r
    })
    return m
  }, [reservas])

  const saldosReservas = useMemo(() => {
    const m: Record<string, number> = {}
    reservas.forEach((r) => {
      m[r.id] = calcularSaldoReserva(r.id, transacoes)
    })
    return m
  }, [reservas, transacoes])

  // Mapa de estimativas manuais: estMap[category_id][mesIdx 0..11] = valor
  const mapaEstimativas = useMemo(() => {
    const map: Record<string, number[]> = {}
    estimativas.forEach((e) => {
      if (e.reference_year !== anoSelecionado) return
      const idx = e.reference_month - 1
      if (idx < 0 || idx > 11) return
      if (!map[e.category_id]) map[e.category_id] = Array(12).fill(0)
      map[e.category_id][idx] = Number(e.estimated_amount) || 0
    })
    return map
  }, [estimativas, anoSelecionado])

  // Mapa de transações + pendências por categoria no ano selecionado (exclui compras no crédito e reembolso de terceiros!)
  const { mapaTxPorCategoria, mapaPendentePorCategoria } = useMemo(() => {
    const txMap: Record<string, number[]> = {}
    const pendMap: Record<string, boolean[]> = {}
    const prefixoAno = `${anoSelecionado}-`

    transacoes.forEach((tx) => {
      if (!tx.date.startsWith(prefixoAno)) return
      if (!tx.category_id) return
      if (tx.kind !== 'receita' && tx.kind !== 'despesa') return
      if (tx.kind === 'despesa' && tx.payment_method === 'credito') return

      const mesIdx = Number(tx.date.split('-')[1]) - 1
      if (mesIdx < 0 || mesIdx > 11) return

      if (!txMap[tx.category_id]) txMap[tx.category_id] = Array(12).fill(0)
      if (!pendMap[tx.category_id]) pendMap[tx.category_id] = Array(12).fill(false)

      txMap[tx.category_id][mesIdx] += Number(tx.amount) || 0
      if (!isStatusEfetivado(tx.status)) {
        pendMap[tx.category_id][mesIdx] = true
      }
    })

    return { mapaTxPorCategoria: txMap, mapaPendentePorCategoria: pendMap }
  }, [transacoes, anoSelecionado])

  /**
   * 1. CARTÕES — TOTAL DE FATURAS (o que efetivamente vai mandar para o banco naquele mês):
   *    - No mês M (ex: DEZ/2026), entra a fatura que VENCE em M (fatura de referência M-1, ex: NOV/2026).
   *    - `faturaAtual = max(0, compras - estornos - adiantamentosDaFatura)`
   *    - `suaParteEstimada = max(0, faturaAtual - terceiros)` (idêntico à tela /cartoes!)
   *    - Mostra pontinho amarelo se `saldoAPagar > 0.009` (fatura ainda não quitada).
   *
   * 2. CARTÕES — ADIANTAMENTOS DE FATURAS (logo abaixo):
   *    - Soma todos os adiantamentos (`pagamento_fatura` com `notes === 'adiantamento'` ou feito antes do fechamento)
   *      pela data real do adiantamento (`tx.date` dentro do mês M de `anoSelecionado`).
   *    - Nunca mostra pontinho amarelo porque adiantamento já foi pago!
   */
  const { subitensCartoesFaturas, subitensCartoesAdiantamentos } = useMemo(() => {
    const faturasSubs: SubItemMatriz[] = cartoes.map((card) => {
      const detalhesMes: CardMesDetalhe[] = Array.from({ length: 12 }, (_, mesIdx) => {
        const periodoRef = adicionarMeses(anoSelecionado, mesIdx + 1, -1)
        const faturaDb = faturas.find(
          (f) =>
            f.card_id === card.id &&
            f.reference_year === periodoRef.year &&
            f.reference_month === periodoRef.month
        )
        const datasCalc = getDatasFatura(
          periodoRef.year,
          periodoRef.month,
          card.closing_day,
          card.due_day
        )
        const fechamentoIso = faturaDb?.closing_date || datasCalc.fechamentoIso
        const vencimentoIso = faturaDb?.due_date || datasCalc.vencimentoIso

        let compras = 0
        let estornos = 0
        let terceiros = 0
        let adiantamentos = 0
        let pagamentos = 0

        transacoes.forEach((tx) => {
          if (tx.card_id !== card.id) return

          if (tx.kind === 'despesa' || tx.kind === 'credito_fatura') {
            const periodo =
              tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
                ? {
                    year: mapaFaturasPorId[tx.invoice_id].reference_year,
                    month: mapaFaturasPorId[tx.invoice_id].reference_month,
                  }
                : calcularPeriodoFatura(tx.date, card.closing_day)

            if (periodo.year !== periodoRef.year || periodo.month !== periodoRef.month) return

            if (tx.kind === 'despesa') {
              compras += Number(tx.amount) || 0
              terceiros +=
                (Number(tx.third_party_amount) || 0) + (Number(tx.provision_amount) || 0)
            } else {
              estornos += Number(tx.amount) || 0
            }
          } else if (tx.kind === 'pagamento_fatura') {
            const pertence =
              (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) ||
              (tx.invoice_id &&
                mapaFaturasPorId[tx.invoice_id] &&
                mapaFaturasPorId[tx.invoice_id].reference_year === periodoRef.year &&
                mapaFaturasPorId[tx.invoice_id].reference_month === periodoRef.month)

            if (!pertence) return

            const val = Number(tx.amount) || 0
            if (tx.notes === 'adiantamento' || tx.date < fechamentoIso) {
              adiantamentos += val
            } else {
              pagamentos += val
            }
          }
        })

        const faturaAtual = Math.max(0, compras - estornos - adiantamentos)
        const suaParteEstimada = Math.max(0, faturaAtual - terceiros)
        const saldoAPagar = Math.max(0, faturaAtual - pagamentos)
        const ehAntesDoFechamento = Boolean(hojeIso && hojeIso < fechamentoIso)
        const temPendencia = faturaAtual > 0.009 && saldoAPagar > 0.009

        return {
          card,
          refYear: periodoRef.year,
          refMonth: periodoRef.month,
          faturaDb,
          fechamentoIso,
          vencimentoIso,
          compras,
          estornos,
          adiantamentos,
          pagamentos,
          faturaAtual,
          terceiros,
          suaParteEstimada,
          saldoAPagar,
          temPendencia,
          ehAntesDoFechamento,
        }
      })

      const valores = detalhesMes.map((d) => d.suaParteEstimada)
      const pendenteMes = detalhesMes.map((d) => d.temPendencia)

      return {
        id: `card-${card.id}`,
        nome: `${card.name} (sua parte)`,
        valores,
        txValores: valores,
        estValores: Array(12).fill(0),
        pendenteMes,
        cartaoLink: card.id,
        cardDetalhesMes: detalhesMes,
      }
    })

    // Linha 2: Adiantamentos realizados em cada mês (pela data efetiva do pagamento adiantado)
    const prefixoAno = `${anoSelecionado}-`
    const adiantSubs: SubItemMatriz[] = cartoes.map((card) => {
      const valores = Array(12).fill(0)

      transacoes.forEach((tx) => {
        if (tx.kind !== 'pagamento_fatura' || tx.card_id !== card.id) return
        if (!tx.date.startsWith(prefixoAno)) return

        const inv = tx.invoice_id ? mapaFaturasPorId[tx.invoice_id] : undefined
        const fechamentoIso = inv?.closing_date
        const ehAdiant =
          tx.notes === 'adiantamento' || (fechamentoIso ? tx.date < fechamentoIso : false)
        if (!ehAdiant) return

        const mIdx = Number(tx.date.split('-')[1]) - 1
        if (mIdx >= 0 && mIdx <= 11) {
          valores[mIdx] += Number(tx.amount) || 0
        }
      })

      return {
        id: `card-adv-${card.id}`,
        nome: `${card.name} (adiant.)`,
        valores,
        txValores: valores,
        estValores: Array(12).fill(0),
        pendenteMes: Array(12).fill(false),
        cartaoLink: card.id,
        ehAdiantamento: true,
      }
    })

    return { subitensCartoesFaturas: faturasSubs, subitensCartoesAdiantamentos: adiantSubs }
  }, [cartoes, faturas, transacoes, mapaFaturasPorId, anoSelecionado, hojeIso])

  const combinarCelulas = useCallback(
    (
      catId: string
    ): {
      valores: number[]
      txValores: number[]
      estValores: number[]
      pendenteMes: boolean[]
    } => {
      const txArr = mapaTxPorCategoria[catId] ?? Array(12).fill(0)
      const estArr = mapaEstimativas[catId] ?? Array(12).fill(0)
      const pendArr = mapaPendentePorCategoria[catId] ?? Array(12).fill(false)

      const valores = Array.from({ length: 12 }, (_, mIdx) => {
        const ehMesPassado =
          anoSelecionado < anoCorrenteReal ||
          (anoSelecionado === anoCorrenteReal &&
            mesCorrenteIdxReal >= 0 &&
            mIdx < mesCorrenteIdxReal)
        if (ehMesPassado) {
          return txArr[mIdx] > 0 ? txArr[mIdx] : estArr[mIdx]
        }
        return Math.max(txArr[mIdx], estArr[mIdx])
      })

      return { valores, txValores: txArr, estValores: estArr, pendenteMes: pendArr }
    },
    [
      mapaTxPorCategoria,
      mapaEstimativas,
      mapaPendentePorCategoria,
      anoSelecionado,
      anoCorrenteReal,
      mesCorrenteIdxReal,
    ]
  )

  // Monta as matrizes completas de Receitas, Despesas (com Cartões + Adiantamentos) e Reservas
  const matriz = useMemo(() => {
    const montarLinhaAdiantamentos = (): LinhaMatriz => {
      const somaAdiant = Array.from({ length: 12 }, (_, m) =>
        subitensCartoesAdiantamentos.reduce((acc, sub) => acc + (sub.valores[m] || 0), 0)
      )
      return {
        id: 'system-cards-advances',
        nome: 'Cartões — adiantamentos',
        systemKey: 'cards_advances',
        valores: somaAdiant,
        txValores: somaAdiant,
        estValores: Array(12).fill(0),
        pendenteMes: Array(12).fill(false),
        ehAdiantamento: true,
        subitens: subitensCartoesAdiantamentos,
      }
    }

    const montarSecao = (secao: 'receita' | 'despesa'): LinhaMatriz[] => {
      const daSecao = categorias.filter((c) => c.section === secao)
      const pais = daSecao.filter((c) => !c.parent_id)
      const filhosPorPai: Record<string, DbBudgetCategory[]> = {}
      daSecao.forEach((c) => {
        if (c.parent_id) {
          if (!filhosPorPai[c.parent_id]) filhosPorPai[c.parent_id] = []
          filhosPorPai[c.parent_id].push(c)
        }
      })

      const linhas: LinhaMatriz[] = []
      let inseriuCartoes = false

      pais.forEach((pai) => {
        if (pai.system_key === 'cards_total') {
          const somaCartoes = Array.from({ length: 12 }, (_, m) =>
            subitensCartoesFaturas.reduce((acc, sub) => acc + (sub.valores[m] || 0), 0)
          )
          const pendCartoes = Array.from({ length: 12 }, (_, m) =>
            subitensCartoesFaturas.some((sub) => sub.pendenteMes[m])
          )
          linhas.push({
            id: pai.id,
            nome: pai.name,
            systemKey: pai.system_key,
            valores: somaCartoes,
            txValores: somaCartoes,
            estValores: Array(12).fill(0),
            pendenteMes: pendCartoes,
            subitens: subitensCartoesFaturas,
            categoriaDb: pai,
          })
          // Logo abaixo de "Cartões — total de faturas", adiciona a linha de adiantamentos!
          if (cartoes.length > 0) {
            linhas.push(montarLinhaAdiantamentos())
          }
          inseriuCartoes = true
          return
        }

        const proprio = combinarCelulas(pai.id)
        const filhosDb = filhosPorPai[pai.id] ?? []
        const subitens: SubItemMatriz[] = filhosDb.map((f) => {
          const c = combinarCelulas(f.id)
          return {
            id: f.id,
            nome: f.name,
            valores: c.valores,
            txValores: c.txValores,
            estValores: c.estValores,
            pendenteMes: c.pendenteMes,
            categoriaDb: f,
          }
        })

        const valoresTotais =
          subitens.length > 0
            ? Array.from({ length: 12 }, (_, m) =>
                proprio.valores[m] + subitens.reduce((acc, s) => acc + s.valores[m], 0)
              )
            : proprio.valores

        const pendenteTotal =
          subitens.length > 0
            ? Array.from(
                { length: 12 },
                (_, m) => proprio.pendenteMes[m] || subitens.some((s) => s.pendenteMes[m])
              )
            : proprio.pendenteMes

        linhas.push({
          id: pai.id,
          nome: pai.name,
          systemKey: pai.system_key,
          valores: valoresTotais,
          txValores: proprio.txValores,
          estValores: proprio.estValores,
          pendenteMes: pendenteTotal,
          subitens,
          categoriaDb: pai,
        })
      })

      if (secao === 'despesa' && !inseriuCartoes && cartoes.length > 0) {
        const somaCartoes = Array.from({ length: 12 }, (_, m) =>
          subitensCartoesFaturas.reduce((acc, sub) => acc + (sub.valores[m] || 0), 0)
        )
        const pendCartoes = Array.from({ length: 12 }, (_, m) =>
          subitensCartoesFaturas.some((sub) => sub.pendenteMes[m])
        )
        linhas.push({
          id: 'system-cards-fallback',
          nome: 'Cartões — total de faturas',
          systemKey: 'cards_total',
          valores: somaCartoes,
          txValores: somaCartoes,
          estValores: Array(12).fill(0),
          pendenteMes: pendCartoes,
          subitens: subitensCartoesFaturas,
        })
        linhas.push(montarLinhaAdiantamentos())
      }

      return linhas
    }

    const receitas = montarSecao('receita')
    const despesas = montarSecao('despesa')

    // Reservas & Investimentos reais + previstos do ano selecionado, com sublinhas por reserva
    const aportes = Array(12).fill(0)
    const aportesPendenteMes = Array(12).fill(false)
    const resgates = Array(12).fill(0)
    const resgatesPendenteMes = Array(12).fill(false)
    const investimentos = Array(12).fill(0)

    const aportesPorReserva: Record<string, { valores: number[]; pendenteMes: boolean[] }> = {}
    const resgatesPorReserva: Record<string, { valores: number[]; pendenteMes: boolean[] }> = {}
    reservas.forEach((r) => {
      aportesPorReserva[r.id] = { valores: Array(12).fill(0), pendenteMes: Array(12).fill(false) }
      resgatesPorReserva[r.id] = { valores: Array(12).fill(0), pendenteMes: Array(12).fill(false) }
    })

    const prefixoAno = `${anoSelecionado}-`

    transacoes.forEach((tx) => {
      if (!tx.date.startsWith(prefixoAno)) return
      const mIdx = Number(tx.date.split('-')[1]) - 1
      if (mIdx < 0 || mIdx > 11) return
      const val = Number(tx.amount) || 0
      const ehPend = !isStatusEfetivado(tx.status)

      if (tx.kind === 'aporte_reserva') {
        aportes[mIdx] += val
        if (ehPend) aportesPendenteMes[mIdx] = true
        if (tx.reserve_id && aportesPorReserva[tx.reserve_id]) {
          aportesPorReserva[tx.reserve_id].valores[mIdx] += val
          if (ehPend) aportesPorReserva[tx.reserve_id].pendenteMes[mIdx] = true
        }
      } else if (tx.kind === 'resgate_reserva') {
        // Resgates de cobertura de fatura já foram abatidos em Cartões — não duplicam no Orçamento!
        if (isResgateCoberturaFatura(tx)) return
        resgates[mIdx] += val
        if (ehPend) resgatesPendenteMes[mIdx] = true
        if (tx.reserve_id && resgatesPorReserva[tx.reserve_id]) {
          resgatesPorReserva[tx.reserve_id].valores[mIdx] += val
          if (ehPend) resgatesPorReserva[tx.reserve_id].pendenteMes[mIdx] = true
        }
      } else if (tx.kind === 'investimento') {
        investimentos[mIdx] += val
      }
    })

    const aportesSubitens = reservas.map((r) => ({
      reserve: r,
      valores: aportesPorReserva[r.id]?.valores || Array(12).fill(0),
      pendenteMes: aportesPorReserva[r.id]?.pendenteMes || Array(12).fill(false),
    }))
    const resgatesSubitens = reservas.map((r) => ({
      reserve: r,
      valores: resgatesPorReserva[r.id]?.valores || Array(12).fill(0),
      pendenteMes: resgatesPorReserva[r.id]?.pendenteMes || Array(12).fill(false),
    }))

    const totalReceitasMes = Array.from({ length: 12 }, (_, m) =>
      receitas.reduce((acc, l) => acc + (l.valores[m] || 0), 0)
    )
    const totalDespesasMes = Array.from({ length: 12 }, (_, m) =>
      despesas.reduce((acc, l) => acc + (l.valores[m] || 0), 0)
    )

    // FÓRMULA TRAVADA: Saldo do mês = Receitas - Despesas - Aportes - Investimentos + Resgates
    const saldoMes = Array.from({ length: 12 }, (_, m) => {
      return (
        totalReceitasMes[m] -
        totalDespesasMes[m] -
        aportes[m] -
        investimentos[m] +
        resgates[m]
      )
    })

    const receitasAno = totalReceitasMes.reduce((a, b) => a + b, 0)
    const despesasAno = totalDespesasMes.reduce((a, b) => a + b, 0)
    const saldoAcumulado = saldoMes.reduce((a, b) => a + b, 0)
    const mediaPoupada =
      receitasAno > 0 ? ((receitasAno - despesasAno) / receitasAno) * 100 : 0

    return {
      receitas,
      despesas,
      reservas: {
        aportes,
        aportesPendenteMes,
        aportesSubitens,
        resgates,
        resgatesPendenteMes,
        resgatesSubitens,
        investimentos,
      },
      totalReceitasMes,
      totalDespesasMes,
      saldoMes,
      receitasAno,
      despesasAno,
      saldoAcumulado,
      mediaPoupada,
    }
  }, [
    categorias,
    cartoes.length,
    subitensCartoesFaturas,
    subitensCartoesAdiantamentos,
    combinarCelulas,
    transacoes,
    reservas,
    anoSelecionado,
  ])

  const toggleGrupo = (id: string) => {
    setGruposExpandidos((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  // Transações pendentes dentro da célula clicada (para baixa rápida direta no modal!)
  const pendentesDaCelulaSelecionada = useMemo(() => {
    if (!celulaSelecionada) return []
    const prefixo = `${anoSelecionado}-${String(celulaSelecionada.mesIdx + 1).padStart(2, '0')}`
    if (
      celulaSelecionada.section === 'aporte_reserva' ||
      celulaSelecionada.section === 'resgate_reserva'
    ) {
      return transacoes.filter(
        (tx) =>
          tx.kind === celulaSelecionada.section &&
          tx.reserve_id === celulaSelecionada.reserveId &&
          tx.date.startsWith(prefixo) &&
          !isStatusEfetivado(tx.status)
      )
    }
    return transacoes.filter(
      (tx) =>
        tx.category_id === celulaSelecionada.categoryId &&
        tx.date.startsWith(prefixo) &&
        !(tx.kind === 'despesa' && tx.payment_method === 'credito') &&
        !isStatusEfetivado(tx.status)
    )
  }, [celulaSelecionada, anoSelecionado, transacoes])

  const categoriasElegiveisPai = useMemo(() => {
    return categorias.filter(
      (c) => !c.parent_id && c.section === modalSecao && c.system_key !== 'cards_total'
    )
  }, [categorias, modalSecao])

  const abrirModalLinha = (
    secao: 'despesa' | 'receita' = 'despesa',
    modo: 'categoria' | 'subitem' = 'categoria',
    categoriaPaiId?: string
  ) => {
    const elegiveis = categorias.filter(
      (c) => !c.parent_id && c.section === secao && c.system_key !== 'cards_total'
    )
    setModalSecao(secao)
    setModalModo(modo)
    setModalCategoriaPaiId(categoriaPaiId || elegiveis[0]?.id || '')
    setModalNome('')
    setModalValorMensal('')
    setIsModalLinhaOpen(true)
  }

  const handleTrocarSecaoModal = (secao: 'despesa' | 'receita') => {
    setModalSecao(secao)
    const elegiveis = categorias.filter(
      (c) => !c.parent_id && c.section === secao && c.system_key !== 'cards_total'
    )
    setModalCategoriaPaiId(elegiveis[0]?.id || '')
  }

  const handleSalvarLinha = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !modalNome.trim()) return
    if (modalModo === 'subitem' && !modalCategoriaPaiId) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const { data: novaCat, error } = await supabase
      .from('budget_categories')
      .insert({
        user_id: session.user.id,
        section: modalSecao,
        name: modalNome.trim(),
        parent_id: modalModo === 'subitem' ? modalCategoriaPaiId : null,
        sort_order: 80,
      })
      .select('*')
      .single()

    if (error || !novaCat) {
      setSalvando(false)
      setErroGeral('Erro ao salvar linha no orçamento: ' + (error?.message || ''))
      return
    }

    const valorNum = parseValorBR(modalValorMensal)
    if (valorNum > 0) {
      const linhasEst = Array.from({ length: 12 }, (_, idx) => ({
        user_id: session.user.id,
        category_id: novaCat.id,
        reference_year: anoSelecionado,
        reference_month: idx + 1,
        estimated_amount: valorNum,
      }))
      await supabase
        .from('monthly_budget_estimates')
        .upsert(linhasEst, { onConflict: 'user_id,category_id,reference_year,reference_month' })
    }

    setSalvando(false)
    if (modalModo === 'subitem' && modalCategoriaPaiId) {
      setGruposExpandidos((prev) => ({ ...prev, [modalCategoriaPaiId]: true }))
    }
    setIsModalLinhaOpen(false)
    mostrarFeedback(`"${modalNome.trim()}" adicionado ao Orçamento Mensal!`)
    await carregarDados()
  }

  // Abre o modal unificado ao clicar em qualquer célula de categoria
  const abrirEditorCelula = (
    categoryId: string,
    categoryName: string,
    section: 'receita' | 'despesa',
    mesIdx: number,
    txValor: number,
    estAtual: number
  ) => {
    const diaPadrao =
      anoSelecionado === anoCorrenteReal && mesIdx === mesCorrenteIdxReal && hojeIso
        ? Number(hojeIso.split('-')[2])
        : 10
    setCelulaSelecionada({ categoryId, categoryName, section, mesIdx, txValor, estAtual })
    setAbaModalCelula('lancar')
    setLancDescricao(categoryName)
    setLancValor('')
    setLancData(montarDataDiaNoMes(anoSelecionado, mesIdx + 1, diaPadrao))
    setLancContaId(contas[0]?.id || '')
    setLancFrequencia('unico')
    setLancQtdMeses('6')
    setEditEstValor(estAtual > 0 ? estAtual.toFixed(2).replace('.', ',') : '')
    setAplicarRestoAno(false)
    setIsLancContaOpen(false)
    setTxParaBaixarCelula(null)
    setIsBaixaCelulaContaOpen(false)
  }

  // Abre modal de lançamento/efetivação ao clicar em célula de Aporte ou Resgate de uma reserva específica
  const abrirModalCelulaReserva = (
    reserve: DbReserve,
    section: 'aporte_reserva' | 'resgate_reserva',
    mesIdx: number,
    txValor: number
  ) => {
    const diaPadrao =
      anoSelecionado === anoCorrenteReal && mesIdx === mesCorrenteIdxReal && hojeIso
        ? Number(hojeIso.split('-')[2])
        : 10
    setCelulaSelecionada({
      categoryId: reserve.id,
      categoryName: reserve.name,
      section,
      reserveId: reserve.id,
      mesIdx,
      txValor,
      estAtual: 0,
    })
    setAbaModalCelula('lancar')
    setLancDescricao(
      section === 'aporte_reserva' ? `Aporte • ${reserve.name}` : `Resgate • ${reserve.name}`
    )
    setLancValor('')
    setLancData(montarDataDiaNoMes(anoSelecionado, mesIdx + 1, diaPadrao))
    setLancContaId(reserve.linked_account_id || contas[0]?.id || '')
    setLancFrequencia('unico')
    setLancQtdMeses('6')
    setEditEstValor('')
    setAplicarRestoAno(false)
    setIsLancContaOpen(false)
    setTxParaBaixarCelula(null)
    setIsBaixaCelulaContaOpen(false)
  }

  // Abre modal de pagamento/adiantamento ao clicar em célula de Cartões — total de faturas
  const abrirModalFaturaCelula = (mesIdx: number, detalhe: CardMesDetalhe) => {
    setFaturaCelulaModal({ mesIdx, detalhe })
    setPagarCardContaId(detalhe.card.linked_account_id || contas[0]?.id || '')
    setPagarCardValor(
      (detalhe.saldoAPagar > 0 ? detalhe.saldoAPagar : detalhe.faturaAtual)
        .toFixed(2)
        .replace('.', ',')
    )
    setPagarCardData(getHojeISO())
    setIsPagarCardContaOpen(false)
  }

  // Inicia a confirmação de baixa (permite escolher banco, valor, data e alerta de saldo insuficiente)
  const iniciarBaixaPendenteDaCelula = (tx: DbTransaction) => {
    setTxParaBaixarCelula(tx)
    setBaixaCelulaContaId(tx.account_id || contas[0]?.id || '')
    setBaixaCelulaData(getHojeISO())
    setBaixaCelulaValor(Number(tx.amount || 0).toFixed(2).replace('.', ','))
    setIsBaixaCelulaContaOpen(false)
  }

  // Confirma a baixa de uma transação pendente direto do modal da célula do Orçamento!
  const handleConfirmarBaixaCelula = async () => {
    if (!supabase || !txParaBaixarCelula) return
    const valorNum = parseValorBR(baixaCelulaValor)
    const valorFinal = valorNum > 0 ? valorNum : Number(txParaBaixarCelula.amount)
    setSalvando(true)
    const tx = txParaBaixarCelula
    const dataEfetiva = baixaCelulaData || getHojeISO()
    const novoStatus: TransactionStatus =
      tx.kind === 'aporte_reserva' || tx.kind === 'resgate_reserva'
        ? 'concluida'
        : tx.kind === 'receita'
        ? 'recebido'
        : 'pago'
    const { error } = await supabase
      .from('transactions')
      .update({
        status: novoStatus,
        amount: valorFinal,
        date: dataEfetiva,
        paid_date: dataEfetiva,
        account_id: baixaCelulaContaId || tx.account_id,
      })
      .eq('id', tx.id)

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao confirmar baixa: ' + error.message)
      return
    }
    setTxParaBaixarCelula(null)
    const acaoLabel =
      tx.kind === 'aporte_reserva'
        ? 'efetivado na reserva'
        : tx.kind === 'resgate_reserva'
        ? 'resgatado para a conta'
        : novoStatus === 'recebido'
        ? 'marcado como Recebido'
        : 'marcado como Pago'
    mostrarFeedback(
      `"${tx.description}" ${acaoLabel} em ${formatarDataCurtaBR(dataEfetiva)} • saldos atualizados!`
    )
    await carregarDados()
  }

  // Exclui uma pendência (somente esta ou esta e as próximas se for recorrência) direto do modal da célula
  const handleExcluirPendenteDaCelula = async (
    tx: DbTransaction,
    escopo: 'unico' | 'proximos'
  ) => {
    if (!supabase) return
    setSalvando(true)
    let errMsg: string | null = null

    if (escopo === 'proximos' && tx.recurring_rule_id) {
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
      if (resDel.error) errMsg = resDel.error.message
      else if (resRule.error) errMsg = resRule.error.message
    } else {
      const { error } = await supabase.from('transactions').delete().eq('id', tx.id)
      if (error) errMsg = error.message
    }

    setSalvando(false)
    if (errMsg) {
      setErroGeral('Erro ao excluir pendência: ' + errMsg)
      return
    }
    if (txParaBaixarCelula?.id === tx.id) setTxParaBaixarCelula(null)
    mostrarFeedback(
      escopo === 'proximos'
        ? `Recorrência "${tx.description}" cancelada a partir de ${formatarDataCurtaBR(tx.date)}.`
        : `"${tx.description}" removido do orçamento.`
    )
    await carregarDados()
  }

  // Cria lançamento/recorrência REAL sincronizado com Movimentações, Planejamento, Contas e Reservas!
  const handleLancarPrevisaoReal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !celulaSelecionada || !lancContaId) return
    const valorNum = parseValorBR(lancValor)
    if (valorNum <= 0 || !lancData) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const userId = session.user.id
    const kindDb = celulaSelecionada.section
    const ehReserva = kindDb === 'aporte_reserva' || kindDb === 'resgate_reserva'
    const ehEntradaConta = kindDb === 'receita' || kindDb === 'resgate_reserva'
    const [anoIni, mesIni, diaIni] = lancData.split('-').map(Number)
    const qtdCustom = Math.min(60, Math.max(2, parseInt(lancQtdMeses, 10) || 2))
    const totalMeses =
      lancFrequencia === 'continuo'
        ? 24
        : lancFrequencia === 'ateDez'
        ? Math.max(1, 12 - celulaSelecionada.mesIdx)
        : lancFrequencia === 'qtd'
        ? qtdCustom
        : 1

    let recurringRuleId: string | null = null
    if (lancFrequencia !== 'unico') {
      const { data: rule, error: errRule } = await supabase
        .from('recurring_rules')
        .insert({
          user_id: userId,
          description: lancDescricao.trim() || celulaSelecionada.categoryName,
          direction: ehEntradaConta ? 'receita' : 'despesa',
          default_amount: valorNum,
          day_of_month: diaIni || 10,
          category_id: ehReserva ? null : celulaSelecionada.categoryId,
          account_id: lancContaId,
          is_fixed: true,
          total_occurrences: lancFrequencia === 'continuo' ? null : totalMeses,
          start_date: lancData,
        })
        .select('id')
        .single()

      if (errRule) {
        setSalvando(false)
        setErroGeral('Erro ao criar recorrência: ' + errRule.message)
        return
      }
      recurringRuleId = rule?.id || null
    }

    const hojeAtual = getHojeISO()
    const registros = Array.from({ length: totalMeses }, (_, idx) => {
      const p = adicionarMeses(anoIni, mesIni, idx)
      const dataOc = idx === 0 ? lancData : montarDataDiaNoMes(p.year, p.month, diaIni || 10)
      const statusDb: TransactionStatus = ehEntradaConta
        ? dataOc < hojeAtual
          ? 'pendente'
          : 'a_receber'
        : dataOc < hojeAtual
        ? 'atrasado'
        : 'a_vencer'

      return {
        user_id: userId,
        kind: kindDb,
        description: lancDescricao.trim() || celulaSelecionada.categoryName,
        amount: valorNum,
        date: dataOc,
        paid_date: null,
        status: statusDb,
        payment_method: 'transferencia',
        account_id: lancContaId,
        category_id: ehReserva ? null : celulaSelecionada.categoryId,
        reserve_id: ehReserva ? celulaSelecionada.reserveId || null : null,
        recurring_rule_id: recurringRuleId,
        show_in_planning: true,
        notes: 'Criado via Orçamento Mensal',
      }
    })

    const { error } = await supabase.from('transactions').insert(registros)
    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao lançar previsão: ' + error.message)
      return
    }

    setCelulaSelecionada(null)
    mostrarFeedback(
      totalMeses > 1
        ? `Previsão lançada em ${totalMeses} meses (sincronizada com Planejamento e Movimentações)!`
        : 'Lançamento criado no Orçamento, Planejamento e Movimentações!'
    )
    await carregarDados()
  }

  // Salva apenas teto/meta em `monthly_budget_estimates`
  const handleSalvarEstimativaCelula = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !celulaSelecionada) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const valorNum = Math.max(0, parseValorBR(editEstValor))
    const mesesAlvo = aplicarRestoAno
      ? Array.from({ length: 12 - celulaSelecionada.mesIdx }, (_, i) => celulaSelecionada.mesIdx + i + 1)
      : [celulaSelecionada.mesIdx + 1]

    const payload = mesesAlvo.map((mes1To12) => ({
      user_id: session.user.id,
      category_id: celulaSelecionada.categoryId,
      reference_year: anoSelecionado,
      reference_month: mes1To12,
      estimated_amount: valorNum,
    }))

    const { error } = await supabase
      .from('monthly_budget_estimates')
      .upsert(payload, { onConflict: 'user_id,category_id,reference_year,reference_month' })

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao salvar teto/meta: ' + error.message)
      return
    }

    setCelulaSelecionada(null)
    mostrarFeedback('Teto/meta de referência atualizado no Orçamento!')
    await carregarDados()
  }

  // Pagar / Adiantar fatura direto do modal do Orçamento
  const handleConfirmarPagamentoFaturaOrcamento = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !faturaCelulaModal) return
    const valorNum = parseValorBR(pagarCardValor)
    if (valorNum <= 0 || !pagarCardContaId) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const { detalhe } = faturaCelulaModal
    const dataOp = pagarCardData || getHojeISO()
    let invoiceId = detalhe.faturaDb?.id || null

    if (!invoiceId) {
      const { data: invData, error: errInv } = await supabase
        .from('card_invoices')
        .upsert(
          {
            user_id: session.user.id,
            card_id: detalhe.card.id,
            reference_year: detalhe.refYear,
            reference_month: detalhe.refMonth,
            closing_date: detalhe.fechamentoIso,
            due_date: detalhe.vencimentoIso,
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

    const ehAdiant = detalhe.ehAntesDoFechamento
    const novoPago = detalhe.pagamentos + (ehAdiant ? 0 : valorNum)
    const quitou = !ehAdiant && valorNum + 0.01 >= detalhe.saldoAPagar
    const sigla = MESES_SIGLA[detalhe.refMonth - 1]
    const ano2 = String(detalhe.refYear).slice(2)

    const [resInv, resTx] = await Promise.all([
      supabase
        .from('card_invoices')
        .update({
          status: ehAdiant ? 'aberta' : quitou ? 'paga' : 'parcial',
          paid_amount: novoPago,
          paid_at: ehAdiant ? null : dataOp,
          paid_from_account_id: pagarCardContaId,
        })
        .eq('id', invoiceId),
      supabase.from('transactions').insert({
        user_id: session.user.id,
        kind: 'pagamento_fatura',
        description: `${ehAdiant ? 'Adiantamento' : 'Pagamento'} fatura ${detalhe.card.name} (${sigla}/${ano2})`,
        amount: valorNum,
        date: dataOp,
        paid_date: dataOp,
        status: 'pago',
        payment_method: 'transferencia',
        account_id: pagarCardContaId,
        card_id: detalhe.card.id,
        invoice_id: invoiceId,
        show_in_planning: false,
        notes: ehAdiant ? 'adiantamento' : 'pagamento',
      }),
    ])

    setSalvando(false)
    if (resInv.error || resTx.error) {
      setErroGeral(
        'Erro ao registrar pagamento: ' + (resInv.error?.message || resTx.error?.message)
      )
      return
    }

    setFaturaCelulaModal(null)
    mostrarFeedback(
      ehAdiant
        ? `Adiantamento de ${formatarMoedaBR(valorNum)} movido para Cartões — adiantamentos!`
        : `Pagamento de ${formatarMoedaBR(valorNum)} registrado na fatura ${detalhe.card.name}!`
    )
    await carregarDados()
  }

  const handleSalvarNomeCategoria = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !catParaEditar || !editCatNome.trim()) return
    setSalvando(true)
    const { error } = await supabase
      .from('budget_categories')
      .update({ name: editCatNome.trim() })
      .eq('id', catParaEditar.id)
    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao renomear categoria: ' + error.message)
      return
    }
    setCatParaEditar(null)
    mostrarFeedback('Categoria atualizada!')
    await carregarDados()
  }

  const handleArquivarCategoria = async () => {
    if (!supabase || !catParaEditar) return
    setSalvando(true)
    const { error } = await supabase
      .from('budget_categories')
      .update({ is_archived: true })
      .eq('id', catParaEditar.id)
    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao arquivar categoria: ' + error.message)
      return
    }
    setCatParaEditar(null)
    mostrarFeedback(`Categoria "${catParaEditar.name}" removida do orçamento (histórico preservado).`)
    await carregarDados()
  }

  const renderLinhaSecao = (linha: LinhaMatriz, secao: 'receita' | 'despesa') => {
    const ehCartoes = linha.systemKey === 'cards_total'
    const ehAdiantamento = Boolean(linha.ehAdiantamento)
    const temSubitens = linha.subitens.length > 0
    const isExpandido = Boolean(gruposExpandidos[linha.id])
    const podeEditarCelulaPai =
      !ehCartoes && !ehAdiantamento && !temSubitens && Boolean(linha.categoriaDb)

    return (
      <div key={linha.id}>
        <div
          onClick={() => {
            if (temSubitens) toggleGrupo(linha.id)
          }}
          className={`${MATRIX_GRID} pl-4 pr-4 py-1.5 text-[11px] hover:bg-gray-800/35 transition-colors group border-b border-gray-800/40 ${
            temSubitens ? 'cursor-pointer' : ''
          }`}
        >
          <div className="flex items-center justify-between pr-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              {temSubitens ? (
                isExpandido ? (
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                )
              ) : (
                <span className="w-3.5 shrink-0" />
              )}
              <span
                className={`truncate ${
                  temSubitens ? 'font-semibold text-white' : 'text-gray-200'
                }`}
                title={linha.nome}
              >
                {linha.nome}
              </span>
            </div>

            {!ehCartoes && !ehAdiantamento && linha.categoriaDb && (
              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setCatParaEditar(linha.categoriaDb!)
                    setEditCatNome(linha.categoriaDb!.name)
                  }}
                  title={`Editar ${linha.nome}`}
                  className="text-gray-400 hover:text-white p-0.5 rounded cursor-pointer"
                >
                  <Edit3 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    abrirModalLinha(secao, 'subitem', linha.id)
                  }}
                  title={`Adicionar subitem em ${linha.nome}`}
                  className="text-gray-400 hover:text-blue-400 p-0.5 rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {linha.valores.map((val, mIdx) => {
            const isMesAtual = mIdx === mesDestaqueIdx
            const txV = linha.txValores[mIdx] || 0
            const estV = linha.estValores[mIdx] || 0
            // Regra inteligente do pontinho amarelo:
            // - Grupo com sublinhas COLAPSADO (!isExpandido): mostra o pontinho na linha principal se houver pendência dentro dele.
            // - Grupo com sublinhas EXPANDIDO (isExpandido): esconde da linha principal (fica só na sublinha exata a pagar!).
            // - Linha simples sem sublinhas: mostra normalmente se pendente.
            const temPend =
              !ehAdiantamento &&
              linha.pendenteMes[mIdx] &&
              (!temSubitens || !isExpandido)
            const ehPagoFolha = !ehAdiantamento && !temSubitens && txV > 0.009 && !temPend
            const tooltip = ehAdiantamento
              ? `Adiantamentos pagos em ${MESES_SIGLA[mIdx]}/${anoSelecionado}: ${formatarMoedaBR(val)}`
              : ehCartoes
              ? `Total de cartões (sua parte) vencendo em ${MESES_SIGLA[mIdx]}/${anoSelecionado}: ${formatarMoedaBR(val)}${
                  linha.pendenteMes[mIdx] ? ' • Possui fatura pendente' : ''
                }`
              : `Lançado: ${formatarMoedaBR(txV)} • Teto/meta: ${formatarMoedaBR(estV)}${
                  linha.pendenteMes[mIdx]
                    ? ' • Pendente (expanda ou clique para pagar)'
                    : ehPagoFolha
                    ? ' • Pago/Recebido'
                    : ''
                }${podeEditarCelulaPai ? ' (clique para lançar ou pagar)' : ''}`

            return (
              <div
                key={mIdx}
                title={tooltip}
                onClick={(e) => {
                  if (!podeEditarCelulaPai || !linha.categoriaDb) return
                  e.stopPropagation()
                  abrirEditorCelula(linha.categoriaDb.id, linha.nome, secao, mIdx, txV, estV)
                }}
                className={`text-right tabular-nums px-1 py-0.5 rounded flex items-center justify-end gap-1 ${
                  isMesAtual ? 'bg-blue-500/[0.07]' : ''
                } ${
                  Math.abs(val) < 0.005
                    ? 'text-gray-600'
                    : temSubitens
                    ? 'text-white font-bold'
                    : ehPagoFolha
                    ? 'text-emerald-400/95 font-medium'
                    : 'text-gray-200 font-medium'
                } ${podeEditarCelulaPai ? 'hover:bg-blue-500/20 cursor-pointer' : ''}`}
              >
                {temPend && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0 shadow-[0_0_6px_rgba(251,191,36,0.8)]"
                    title="Possui pendência (a pagar / a receber)"
                  />
                )}
                <span>{formatarNumeroCelula(val)}</span>
              </div>
            )
          })}
        </div>

        {/* Subitens expandidos — alinhados à direita, fonte mais leve e fundo distinto da linha principal em negrito */}
        {temSubitens && isExpandido && (
          <div className="bg-[#0d1322]/75">
            {linha.subitens.map((sub) => (
              <div
                key={sub.id}
                className={`${MATRIX_GRID} pl-4 pr-4 py-1 text-[10.5px] hover:bg-gray-800/30 transition-colors border-b border-gray-800/30 group/sub`}
              >
                <div className="pl-5 pr-2 flex items-center justify-between gap-1 min-w-0">
                  {sub.cartaoLink ? (
                    <button
                      type="button"
                      onClick={() => router.push('/cartoes')}
                      className="text-blue-400 hover:text-blue-300 hover:underline inline-flex items-center gap-1 font-normal cursor-pointer truncate"
                    >
                      <span className="text-gray-600 shrink-0">↳</span>
                      <span className="truncate">{sub.nome}</span>
                      <ArrowUpRight className="w-3 h-3 shrink-0" />
                    </button>
                  ) : (
                    <>
                      <span
                        className="text-gray-400 truncate flex items-center gap-1"
                        title={sub.nome}
                      >
                        <span className="text-gray-600 shrink-0">↳</span>
                        <span className="truncate">{sub.nome}</span>
                      </span>
                      {sub.categoriaDb && (
                        <button
                          type="button"
                          onClick={() => {
                            setCatParaEditar(sub.categoriaDb!)
                            setEditCatNome(sub.categoriaDb!.name)
                          }}
                          title={`Editar ${sub.nome}`}
                          className="opacity-0 group-hover/sub:opacity-100 text-gray-500 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                      )}
                    </>
                  )}
                </div>

                {sub.valores.map((val, mIdx) => {
                  const isMesAtual = mIdx === mesDestaqueIdx
                  const txV = sub.txValores[mIdx] || 0
                  const estV = sub.estValores[mIdx] || 0
                  const temPend = !sub.ehAdiantamento && sub.pendenteMes[mIdx]
                  const detalheCard = sub.cardDetalhesMes?.[mIdx]
                  const ehPagoSub = sub.ehAdiantamento
                    ? val > 0.009
                    : detalheCard
                    ? detalheCard.faturaAtual > 0.009 && !detalheCard.temPendencia
                    : txV > 0.009 && !temPend
                  const podeClicarCard = Boolean(
                    !sub.ehAdiantamento && detalheCard && detalheCard.faturaAtual > 0.009
                  )
                  const podeEditarSub = !sub.cartaoLink && Boolean(sub.categoriaDb)

                  return (
                    <div
                      key={mIdx}
                      title={
                        sub.ehAdiantamento
                          ? `Adiantamentos de ${sub.nome} em ${MESES_SIGLA[mIdx]}/${anoSelecionado}: ${formatarMoedaBR(val)}`
                          : detalheCard
                          ? `Fatura ${MESES_SIGLA[detalheCard.refMonth - 1]}/${String(
                              detalheCard.refYear
                            ).slice(2)} • Fatura atual: ${formatarMoedaBR(
                              detalheCard.faturaAtual
                            )} • Terceiros: ${formatarMoedaBR(
                              detalheCard.terceiros
                            )} • Sua parte: ${formatarMoedaBR(detalheCard.suaParteEstimada)}${
                              detalheCard.temPendencia ? ' • Clique para pagar/adiantar' : ' • Paga'
                            }`
                          : `Lançado: ${formatarMoedaBR(txV)} • Teto/meta: ${formatarMoedaBR(estV)}${
                              temPend
                                ? ' • Pendente (clique para pagar ou editar)'
                                : ehPagoSub
                                ? ' • Pago/Recebido'
                                : ' (clique para lançar)'
                            }`
                      }
                      onClick={() => {
                        if (podeClicarCard && detalheCard) {
                          abrirModalFaturaCelula(mIdx, detalheCard)
                          return
                        }
                        if (podeEditarSub && sub.categoriaDb) {
                          abrirEditorCelula(sub.categoriaDb.id, sub.nome, secao, mIdx, txV, estV)
                        }
                      }}
                      className={`text-right tabular-nums px-1 py-0.5 rounded flex items-center justify-end gap-1 font-normal ${
                        isMesAtual ? 'bg-blue-500/[0.06]' : ''
                      } ${
                        Math.abs(val) < 0.005
                          ? 'text-gray-600'
                          : temPend
                          ? 'text-amber-200/95'
                          : ehPagoSub
                          ? 'text-emerald-400/90'
                          : 'text-gray-400'
                      } ${
                        podeEditarSub || podeClicarCard ? 'hover:bg-blue-500/20 cursor-pointer' : ''
                      }`}
                    >
                      {temPend && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0 shadow-[0_0_6px_rgba(251,191,36,0.8)]"
                          title="Pendente — clique para pagar/confirmar"
                        />
                      )}
                      <span>{formatarNumeroCelula(val)}</span>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  const categoriaPaiSelecionada = categoriasElegiveisPai.find((c) => c.id === modalCategoriaPaiId)

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      <Sidebar />

      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full gap-2.5">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Orçamento Mensal</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Visão consolidada de 12 meses sincronizada com Movimentações, Cartões e Planejamento.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Dropdown de Ano */}
              <div className="relative" ref={anoDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsAnoDropdownOpen((prev) => !prev)}
                  className="bg-[#111827] border border-gray-800/80 hover:border-gray-700 px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-3 transition-colors shadow-sm cursor-pointer min-w-[104px] justify-between"
                >
                  <span>{anoSelecionado}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                </button>

                {isAnoDropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-32 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-40 overflow-hidden">
                    {anosDisponiveis.map((ano) => (
                      <button
                        key={ano}
                        type="button"
                        onClick={() => {
                          setAnoSelecionado(ano)
                          setIsAnoDropdownOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                          ano === anoSelecionado
                            ? 'bg-blue-600/25 text-blue-400 font-semibold'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {ano}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => abrirModalLinha('despesa', 'categoria')}
                className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Nova linha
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

          {/* 4 Cards de Resumo Anual (KPIs) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 shrink-0">
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Receitas no ano
              </span>
              <h3 className="text-lg font-bold text-emerald-400 mt-0.5 tabular-nums">
                {formatarMoedaKpi(matriz.receitasAno)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Despesas no ano
              </span>
              <h3 className="text-lg font-bold text-red-400 mt-0.5 tabular-nums">
                {formatarMoedaKpi(matriz.despesasAno)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Saldo acumulado
              </span>
              <h3
                className={`text-lg font-bold mt-0.5 tabular-nums ${
                  matriz.saldoAcumulado >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {matriz.saldoAcumulado >= 0 ? '+ ' : '- '}
                {formatarMoedaKpi(matriz.saldoAcumulado)}
              </h3>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 block">
                Média poupada
              </span>
              <h3 className="text-lg font-bold text-blue-400 mt-0.5 tabular-nums">
                {matriz.mediaPoupada.toFixed(1).replace('.', ',')}%
              </h3>
            </div>
          </div>

          {/* Cabeçalho Fixo do Balanço Mensal */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl pt-2.5 pb-2 shrink-0">
            <div className="px-4 flex items-center justify-between mb-2">
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="text-sm font-semibold text-white">Balanço mensal</h2>
                <span className="text-[11px] text-gray-500 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" />
                  Pontinho amarelo = pendente (clique na célula para pagar ou abrir Planejamento)
                </span>
              </div>
              {mesDestaqueIdx >= 0 && (
                <span className="text-[10px] font-medium text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-full">
                  Mês atual: {MESES_SIGLA[mesDestaqueIdx]}/{anoSelecionado}
                </span>
              )}
            </div>

            <div
              className={`${MATRIX_GRID} pl-4 pr-[22px] pt-1.5 border-t border-gray-800/70 text-[10px] font-semibold uppercase tracking-wider text-gray-400`}
            >
              <div>Categoria</div>
              {MESES_SIGLA.map((sigla, idx) => {
                const isMesAtual = idx === mesDestaqueIdx
                return (
                  <div
                    key={sigla}
                    className={`text-right px-1 py-0.5 rounded ${
                      isMesAtual ? 'text-blue-400 font-bold bg-blue-500/15' : 'text-gray-400'
                    }`}
                  >
                    {sigla}
                  </div>
                )
              })}
            </div>
          </div>

          {/* CARD 1: RECEITAS */}
          <section className="bg-[#111827] border border-gray-800/80 rounded-2xl overflow-hidden flex flex-col shrink-0">
            <div className="px-4 py-1.5 bg-[#161f33] border-b border-gray-800/80 flex items-center justify-between shrink-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                Receitas
              </span>
              <button
                type="button"
                onClick={() => abrirModalLinha('receita', 'categoria')}
                className="text-[10px] font-medium text-gray-400 hover:text-emerald-400 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Adicionar receita
              </button>
            </div>

            <div className="max-h-[126px] overflow-y-scroll [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              {loading ? (
                <p className="text-xs text-gray-500 text-center py-4">Carregando receitas...</p>
              ) : (
                matriz.receitas.map((linha) => renderLinhaSecao(linha, 'receita'))
              )}
            </div>

            <div
              className={`${MATRIX_GRID} pl-4 pr-[22px] py-1.5 bg-emerald-500/[0.07] border-t border-emerald-500/20 text-[11px] font-semibold text-emerald-400 shrink-0`}
            >
              <div>Total receitas</div>
              {matriz.totalReceitasMes.map((val, idx) => (
                <div
                  key={idx}
                  className={`text-right tabular-nums px-1 rounded ${
                    idx === mesDestaqueIdx ? 'bg-blue-500/10' : ''
                  }`}
                >
                  {formatarNumeroCelula(val)}
                </div>
              ))}
            </div>
          </section>

          {/* CARD 2: DESPESAS */}
          <section className="bg-[#111827] border border-gray-800/80 rounded-2xl overflow-hidden flex flex-col flex-1 min-h-0">
            <div className="px-4 py-1.5 bg-[#161f33] border-b border-gray-800/80 flex items-center justify-between shrink-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-red-400">
                Despesas
              </span>
              <button
                type="button"
                onClick={() => abrirModalLinha('despesa', 'categoria')}
                className="text-[10px] font-medium text-gray-400 hover:text-blue-400 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Adicionar despesa
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-scroll [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              {loading ? (
                <p className="text-xs text-gray-500 text-center py-6">Carregando despesas...</p>
              ) : (
                matriz.despesas.map((linha) => renderLinhaSecao(linha, 'despesa'))
              )}
            </div>

            <div
              className={`${MATRIX_GRID} pl-4 pr-[22px] py-1.5 bg-red-500/[0.07] border-t border-red-500/20 text-[11px] font-semibold text-red-400 shrink-0`}
            >
              <div>Total despesas</div>
              {matriz.totalDespesasMes.map((val, idx) => (
                <div
                  key={idx}
                  className={`text-right tabular-nums px-1 rounded ${
                    idx === mesDestaqueIdx ? 'bg-blue-500/10' : ''
                  }`}
                >
                  {formatarNumeroCelula(val)}
                </div>
              ))}
            </div>
          </section>

          {/* CARD 3: RESERVAS & INVESTIMENTOS (Aportes e Resgates expansíveis por reserva!) */}
          <section className="bg-[#111827] border border-gray-800/80 rounded-2xl overflow-hidden shrink-0">
            <div className="px-4 py-1.5 bg-[#161f33] border-b border-gray-800/80 flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400">
                Reservas & Investimentos
              </span>
              <span className="text-[10px] text-gray-500 truncate">
                Expanda Aportes ou Resgates para programar ou efetivar por reserva • Resgates somam e aportes abatem do saldo
              </span>
            </div>

            <div className="overflow-x-auto max-h-[210px] overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              <div className="divide-y divide-gray-800/40 text-[11px] min-w-[990px]">
                {/* Aportes em reservas (expansível) */}
                <div>
                  <div
                    className={`${MATRIX_GRID} pl-4 pr-[22px] py-1.5 hover:bg-gray-800/30 transition-colors font-semibold`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleGrupo('system-reservas-aportes')}
                      className="flex items-center gap-1.5 text-left text-gray-100 hover:text-white truncate pr-2 cursor-pointer"
                    >
                      {gruposExpandidos['system-reservas-aportes'] ? (
                        <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      )}
                      <span className="truncate">Aportes em reservas</span>
                    </button>
                    {matriz.reservas.aportes.map((val, idx) => {
                      const mostrarPontoPai =
                        !gruposExpandidos['system-reservas-aportes'] &&
                        matriz.reservas.aportesPendenteMes[idx]
                      return (
                        <div
                          key={idx}
                          className={`text-right tabular-nums px-1 rounded flex items-center justify-end gap-1 ${
                            Math.abs(val) < 0.005 ? 'text-gray-600' : 'text-gray-100'
                          } ${idx === mesDestaqueIdx ? 'bg-blue-500/[0.07]' : ''}`}
                        >
                          {mostrarPontoPai && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                              title="Existem aportes previstos pendentes neste mês"
                            />
                          )}
                          <span>{formatarNumeroCelula(val)}</span>
                        </div>
                      )
                    })}
                  </div>

                  {gruposExpandidos['system-reservas-aportes'] && (
                    <div className="bg-[#0d1322]/60 divide-y divide-gray-800/30">
                      {matriz.reservas.aportesSubitens.length === 0 ? (
                        <div className="px-8 py-2 text-[11px] text-gray-500 flex items-center justify-between">
                          <span>Nenhuma reserva criada ainda.</span>
                          <button
                            type="button"
                            onClick={() => router.push('/reservas')}
                            className="text-blue-400 hover:underline cursor-pointer"
                          >
                            Criar em Reservas & Metas →
                          </button>
                        </div>
                      ) : (
                        matriz.reservas.aportesSubitens.map((sub) => (
                          <div
                            key={`ap-${sub.reserve.id}`}
                            className={`${MATRIX_GRID} pl-4 pr-[22px] py-1 hover:bg-gray-800/25 transition-colors font-normal`}
                          >
                            <div
                              className="pl-5 text-gray-300 truncate pr-2 flex items-center gap-1"
                              title={`${sub.reserve.name} • Saldo atual: ${formatarMoedaBR(
                                saldosReservas[sub.reserve.id] ?? 0
                              )}`}
                            >
                              <span className="text-gray-600 shrink-0">↳</span>
                              <span className="truncate">{sub.reserve.name}</span>
                            </div>
                            {sub.valores.map((val, idx) => {
                              const temValor = Math.abs(val) >= 0.005
                              const temPendencia = sub.pendenteMes[idx]
                              const efetivado = temValor && !temPendencia
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    abrirModalCelulaReserva(
                                      sub.reserve,
                                      'aporte_reserva',
                                      idx,
                                      val
                                    )
                                  }
                                  title={
                                    temPendencia
                                      ? 'Aporte previsto pendente • clique para efetivar ou editar'
                                      : 'Clique para programar aporte nesta reserva'
                                  }
                                  className={`text-right tabular-nums px-1 py-0.5 rounded flex items-center justify-end gap-1 hover:bg-blue-500/15 transition-colors cursor-pointer ${
                                    !temValor
                                      ? 'text-gray-600'
                                      : temPendencia
                                      ? 'text-amber-300'
                                      : efetivado
                                      ? 'text-emerald-400'
                                      : 'text-gray-300'
                                  } ${idx === mesDestaqueIdx ? 'bg-blue-500/[0.07]' : ''}`}
                                >
                                  {temPendencia && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                                  )}
                                  <span>{formatarNumeroCelula(val)}</span>
                                </button>
                              )
                            })}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Resgates de reservas (expansível) */}
                <div>
                  <div
                    className={`${MATRIX_GRID} pl-4 pr-[22px] py-1.5 hover:bg-gray-800/30 transition-colors font-semibold`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleGrupo('system-reservas-resgates')}
                      className="flex items-center gap-1.5 text-left text-gray-100 hover:text-white truncate pr-2 cursor-pointer"
                    >
                      {gruposExpandidos['system-reservas-resgates'] ? (
                        <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                      )}
                      <span className="truncate">Resgates de reservas</span>
                    </button>
                    {matriz.reservas.resgates.map((val, idx) => {
                      const mostrarPontoPai =
                        !gruposExpandidos['system-reservas-resgates'] &&
                        matriz.reservas.resgatesPendenteMes[idx]
                      return (
                        <div
                          key={idx}
                          className={`text-right tabular-nums px-1 rounded flex items-center justify-end gap-1 ${
                            Math.abs(val) < 0.005 ? 'text-gray-600' : 'text-emerald-400'
                          } ${idx === mesDestaqueIdx ? 'bg-blue-500/[0.07]' : ''}`}
                        >
                          {mostrarPontoPai && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                              title="Existem resgates previstos pendentes neste mês"
                            />
                          )}
                          <span>{formatarNumeroCelula(val)}</span>
                        </div>
                      )
                    })}
                  </div>

                  {gruposExpandidos['system-reservas-resgates'] && (
                    <div className="bg-[#0d1322]/60 divide-y divide-gray-800/30">
                      {matriz.reservas.resgatesSubitens.length === 0 ? (
                        <div className="px-8 py-2 text-[11px] text-gray-500 flex items-center justify-between">
                          <span>Nenhuma reserva criada ainda.</span>
                          <button
                            type="button"
                            onClick={() => router.push('/reservas')}
                            className="text-blue-400 hover:underline cursor-pointer"
                          >
                            Criar em Reservas & Metas →
                          </button>
                        </div>
                      ) : (
                        matriz.reservas.resgatesSubitens.map((sub) => (
                          <div
                            key={`re-${sub.reserve.id}`}
                            className={`${MATRIX_GRID} pl-4 pr-[22px] py-1 hover:bg-gray-800/25 transition-colors font-normal`}
                          >
                            <div
                              className="pl-5 text-gray-300 truncate pr-2 flex items-center gap-1"
                              title={`${sub.reserve.name} • Saldo atual: ${formatarMoedaBR(
                                saldosReservas[sub.reserve.id] ?? 0
                              )}`}
                            >
                              <span className="text-gray-600 shrink-0">↳</span>
                              <span className="truncate">{sub.reserve.name}</span>
                            </div>
                            {sub.valores.map((val, idx) => {
                              const temValor = Math.abs(val) >= 0.005
                              const temPendencia = sub.pendenteMes[idx]
                              const efetivado = temValor && !temPendencia
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    abrirModalCelulaReserva(
                                      sub.reserve,
                                      'resgate_reserva',
                                      idx,
                                      val
                                    )
                                  }
                                  title={
                                    temPendencia
                                      ? 'Resgate previsto pendente • clique para efetivar ou editar'
                                      : 'Clique para programar resgate desta reserva'
                                  }
                                  className={`text-right tabular-nums px-1 py-0.5 rounded flex items-center justify-end gap-1 hover:bg-blue-500/15 transition-colors cursor-pointer ${
                                    !temValor
                                      ? 'text-gray-600'
                                      : temPendencia
                                      ? 'text-amber-300'
                                      : efetivado
                                      ? 'text-emerald-400'
                                      : 'text-gray-300'
                                  } ${idx === mesDestaqueIdx ? 'bg-blue-500/[0.07]' : ''}`}
                                >
                                  {temPendencia && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                                  )}
                                  <span>{formatarNumeroCelula(val)}</span>
                                </button>
                              )
                            })}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Investimentos (linha simples) */}
                <div
                  className={`${MATRIX_GRID} pl-4 pr-[22px] py-1.5 hover:bg-gray-800/30 transition-colors font-semibold`}
                >
                  <div className="text-gray-300 truncate pr-2">Investimentos</div>
                  {matriz.reservas.investimentos.map((val, idx) => (
                    <div
                      key={idx}
                      className={`text-right tabular-nums px-1 rounded ${
                        Math.abs(val) < 0.005 ? 'text-gray-600' : 'text-gray-300'
                      } ${idx === mesDestaqueIdx ? 'bg-blue-500/[0.07]' : ''}`}
                    >
                      {formatarNumeroCelula(val)}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* CARD 4: SALDO DO MÊS */}
          <footer className="bg-[#111827] border border-gray-800/80 rounded-2xl overflow-hidden shrink-0">
            <div
              className={`${MATRIX_GRID} pl-4 pr-[22px] py-2 bg-[#161f33]/80 text-[11px] font-bold`}
            >
              <div className="uppercase tracking-wider text-white">Saldo do mês</div>
              {matriz.saldoMes.map((val, idx) => {
                const isPositivo = val >= -0.005
                const isMesAtual = idx === mesDestaqueIdx
                return (
                  <div
                    key={idx}
                    className={`text-right tabular-nums px-1 py-0.5 rounded ${
                      isPositivo ? 'text-emerald-400' : 'text-red-400'
                    } ${isMesAtual ? 'bg-blue-500/15 ring-1 ring-blue-500/30' : ''}`}
                  >
                    {val > 0.005 ? `+${formatarNumeroCelula(val)}` : formatarNumeroCelula(val)}
                  </div>
                )
              })}
            </div>
            <div className="px-4 py-1.5 border-t border-gray-800/60 flex items-center justify-between text-[10px] text-gray-500">
              <span>Clique em qualquer célula para lançar recorrência sincronizada ou pagar pendências</span>
              <span>Saldo = Receitas − Despesas − Aportes − Investimentos + Resgates</span>
            </div>
          </footer>
        </div>
      </main>

      {/* Toast */}
      {feedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-emerald-500/40 text-gray-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* MODAL 1: NOVA LINHA OU SUBITEM NO ORÇAMENTO */}
      {isModalLinhaOpen && (
        <div
          onClick={() => setIsModalLinhaOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">
                  {modalModo === 'categoria' ? 'Nova linha no orçamento' : 'Adicionar subitem'}
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  As linhas criadas aqui também ficam disponíveis em Movimentações e Planejamento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalLinhaOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex bg-[#1f2937] p-1 rounded-2xl mb-3">
              {(
                [
                  { id: 'despesa', label: 'Despesa' },
                  { id: 'receita', label: 'Receita' },
                ] as const
              ).map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => handleTrocarSecaoModal(sec.id)}
                  className={`flex-1 py-2 text-xs font-medium rounded-xl transition-all cursor-pointer ${
                    modalSecao === sec.id
                      ? 'bg-[#111827] text-white shadow-md'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  {sec.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 mb-4">
              <button
                type="button"
                onClick={() => setModalModo('categoria')}
                className={`py-2 px-3 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                  modalModo === 'categoria'
                    ? 'bg-blue-600/15 border-blue-500/50 text-blue-300'
                    : 'bg-[#1f2937]/40 border-gray-800 text-gray-400 hover:text-white'
                }`}
              >
                Nova categoria
              </button>
              <button
                type="button"
                onClick={() => setModalModo('subitem')}
                className={`py-2 px-3 rounded-xl text-xs font-medium border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  modalModo === 'subitem'
                    ? 'bg-blue-600/15 border-blue-500/50 text-blue-300'
                    : 'bg-[#1f2937]/40 border-gray-800 text-gray-400 hover:text-white'
                }`}
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Agrupar subitem
              </button>
            </div>

            <form onSubmit={handleSalvarLinha} className="space-y-3.5">
              {modalModo === 'subitem' && (
                <div className="relative" ref={modalPaiRef}>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Categoria pai
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsModalPaiOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span className="truncate">
                      {categoriaPaiSelecionada?.name || 'Selecione uma categoria'}
                    </span>
                    <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                  </button>

                  {isModalPaiOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {categoriasElegiveisPai.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            setModalCategoriaPaiId(cat.id)
                            setIsModalPaiOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                            modalCategoriaPaiId === cat.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          {cat.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  {modalModo === 'categoria' ? 'Nome da linha / categoria' : 'Nome do subitem'}
                </label>
                <input
                  type="text"
                  required
                  value={modalNome}
                  onChange={(e) => setModalNome(e.target.value)}
                  placeholder={
                    modalModo === 'categoria'
                      ? modalSecao === 'receita'
                        ? 'Ex: Freelance, Dividendos...'
                        : 'Ex: Pets, Lazer, Impostos...'
                      : 'Ex: Copasa, Estacionamento, Bônus...'
                  }
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Teto mensal base (R$) — opcional
                </label>
                <input
                  type="text"
                  value={modalValorMensal}
                  onChange={(e) => setModalValorMensal(e.target.value)}
                  placeholder="Ex: 350,00 (ou deixe vazio)"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalLinhaOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar linha'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: AÇÃO NA CÉLULA (PAGAR PENDENTES + LANÇAR PREVISÃO/RECORRÊNCIA REAL + TETO) */}
      {celulaSelecionada && (
        <div
          onClick={() => setCelulaSelecionada(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-start mb-3">
              <div>
                <h2 className="text-base font-bold text-white">
                  {celulaSelecionada.categoryName}
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {MESES_SIGLA[celulaSelecionada.mesIdx]}/{anoSelecionado} • Lançado:{' '}
                  <strong className="text-white">
                    {formatarMoedaBR(celulaSelecionada.txValor)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCelulaSelecionada(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Pendências existentes nesta célula — baixa direta ou ir para Planejamento */}
            {pendentesDaCelulaSelecionada.length > 0 && (
              <div className="mb-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    {pendentesDaCelulaSelecionada.length} pendência(s) neste mês
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCelulaSelecionada(null)
                      router.push('/planejamento')
                    }}
                    className="text-[11px] text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Calendar className="w-3 h-3" /> Ir para Planejamento
                  </button>
                </div>

                {txParaBaixarCelula ? (() => {
                  const ehReceita = txParaBaixarCelula.kind === 'receita'
                  const ehAporte = txParaBaixarCelula.kind === 'aporte_reserva'
                  const ehResgate = txParaBaixarCelula.kind === 'resgate_reserva'
                  const ehEntradaConta = ehReceita || ehResgate
                  const valorDigitado = parseValorBR(baixaCelulaValor)
                  const valorTx =
                    valorDigitado > 0 ? valorDigitado : Number(txParaBaixarCelula.amount) || 0
                  const saldoContaBaixa = baixaCelulaContaId
                    ? saldosContas[baixaCelulaContaId] ?? 0
                    : 0
                  const saldoReservaOrigem =
                    ehResgate && txParaBaixarCelula.reserve_id
                      ? saldosReservas[txParaBaixarCelula.reserve_id] ?? 0
                      : 0
                  const ficaraNegativo =
                    !ehEntradaConta && Boolean(baixaCelulaContaId) && valorTx > saldoContaBaixa
                  const reservaInsuficiente =
                    ehResgate && Boolean(txParaBaixarCelula.reserve_id) && valorTx > saldoReservaOrigem

                  return (
                    <div className="bg-[#111827] border border-gray-700 rounded-xl p-3 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="font-semibold text-white">
                            {ehAporte
                              ? 'Efetivar aporte na reserva'
                              : ehResgate
                              ? 'Efetivar resgate da reserva'
                              : ehReceita
                              ? 'Confirmar recebimento'
                              : 'Confirmar pagamento'}
                            : {txParaBaixarCelula.description}
                          </p>
                          {(ehAporte || ehResgate) && txParaBaixarCelula.reserve_id && (
                            <p className="text-[11px] text-blue-300 mt-0.5">
                              {ehAporte ? 'Destino' : 'Origem'}:{' '}
                              <strong>
                                {mapaReservas[txParaBaixarCelula.reserve_id]?.name || 'Reserva'}
                              </strong>{' '}
                              (Saldo atual:{' '}
                              {formatarMoedaBR(
                                saldosReservas[txParaBaixarCelula.reserve_id] ?? 0
                              )}
                              )
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setTxParaBaixarCelula(null)}
                          className="text-gray-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="relative" ref={baixaCelulaContaRef}>
                        <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                          {ehResgate
                            ? 'Conta de destino (onde o dinheiro entra)'
                            : ehAporte
                            ? 'Conta de origem (de onde o dinheiro sai)'
                            : ehReceita
                            ? 'Receber na conta'
                            : 'Pagar usando a conta'}
                        </label>
                        <button
                          type="button"
                          onClick={() => setIsBaixaCelulaContaOpen((v) => !v)}
                          className={`w-full bg-[#1f2937] border rounded-xl px-3 py-2 text-white text-xs flex items-center justify-between cursor-pointer ${
                            ficaraNegativo
                              ? 'border-amber-500/80 ring-1 ring-amber-500/35'
                              : 'border-gray-700/80'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <Wallet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="truncate">
                              {baixaCelulaContaId
                                ? `${mapaContas[baixaCelulaContaId] || 'Conta'} (Saldo: ${formatarMoedaBR(
                                    saldoContaBaixa
                                  )})`
                                : 'Selecione a conta'}
                            </span>
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                        </button>
                        {isBaixaCelulaContaOpen && (
                          <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                            {contas.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setBaixaCelulaContaId(c.id)
                                  setIsBaixaCelulaContaOpen(false)
                                }}
                                className={`w-full text-left px-3 py-1.5 text-xs cursor-pointer flex justify-between gap-2 ${
                                  baixaCelulaContaId === c.id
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

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                            Valor efetivo (R$)
                          </label>
                          <input
                            type="text"
                            value={baixaCelulaValor}
                            onChange={(e) => setBaixaCelulaValor(e.target.value)}
                            className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-1.5 text-white text-xs focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                            Data efetiva
                          </label>
                          <input
                            type="date"
                            value={baixaCelulaData}
                            onChange={(e) => setBaixaCelulaData(e.target.value)}
                            className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-1.5 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                          />
                        </div>
                      </div>

                      {ficaraNegativo && (
                        <div className="bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>
                            Atenção: a conta <strong>{mapaContas[baixaCelulaContaId]}</strong> tem{' '}
                            <strong>{formatarMoedaBR(saldoContaBaixa)}</strong> e ficará negativa em{' '}
                            <strong>{formatarMoedaBR(saldoContaBaixa - valorTx)}</strong>. Você pode trocar a conta acima ou confirmar mesmo assim.
                          </span>
                        </div>
                      )}

                      {reservaInsuficiente && (
                        <div className="bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                          <span>
                            Atenção: o saldo atual desta reserva é{' '}
                            <strong>{formatarMoedaBR(saldoReservaOrigem)}</strong>, menor que o resgate de{' '}
                            <strong>{formatarMoedaBR(valorTx)}</strong>.
                          </span>
                        </div>
                      )}

                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setTxParaBaixarCelula(null)}
                          className="flex-1 bg-gray-800 hover:bg-gray-700 text-gray-200 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
                        >
                          Voltar
                        </button>
                        <button
                          type="button"
                          disabled={salvando}
                          onClick={handleConfirmarBaixaCelula}
                          className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer disabled:opacity-60 ${
                            ficaraNegativo || reservaInsuficiente
                              ? 'bg-amber-500 hover:bg-amber-400 text-gray-950'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          {salvando
                            ? 'Confirmando...'
                            : ficaraNegativo || reservaInsuficiente
                            ? 'Confirmar mesmo assim'
                            : ehAporte
                            ? 'Efetivar aporte'
                            : ehResgate
                            ? 'Efetivar resgate'
                            : ehReceita
                            ? 'Confirmar recebimento'
                            : 'Confirmar pagamento'}
                        </button>
                      </div>
                    </div>
                  )
                })() : (
                  <div className="space-y-1.5">
                    {pendentesDaCelulaSelecionada.map((tx) => (
                      <div
                        key={tx.id}
                        className="bg-[#111827]/80 border border-gray-800 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="text-white font-medium truncate">{tx.description}</p>
                          <p className="text-[10px] text-gray-400">
                            Previsto {formatarDataCurtaBR(tx.date)} • {formatarMoedaBR(Number(tx.amount))}
                            {tx.account_id ? ` • ${mapaContas[tx.account_id] || ''}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={salvando}
                            onClick={() => iniciarBaixaPendenteDaCelula(tx)}
                            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                          >
                            {tx.kind === 'aporte_reserva'
                              ? 'Efetivar'
                              : tx.kind === 'resgate_reserva'
                              ? 'Resgatar'
                              : tx.kind === 'receita'
                              ? 'Receber'
                              : 'Pagar'}
                          </button>
                          <button
                            type="button"
                            disabled={salvando}
                            title="Excluir somente este mês"
                            onClick={() => handleExcluirPendenteDaCelula(tx, 'unico')}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          {tx.recurring_rule_id && (
                            <button
                              type="button"
                              disabled={salvando}
                              title="Cancelar este e os próximos meses"
                              onClick={() => handleExcluirPendenteDaCelula(tx, 'proximos')}
                              className="px-2 py-1 rounded-lg text-[10px] text-red-300 hover:bg-red-500/15 border border-red-500/25 cursor-pointer"
                            >
                              Cancelar série
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Abas: Lançar previsão/recorrência real VS Apenas teto/meta (teto só para categorias) */}
            {celulaSelecionada.section === 'receita' || celulaSelecionada.section === 'despesa' ? (
              <div className="flex bg-[#1f2937] p-1 rounded-xl mb-4 text-xs">
                <button
                  type="button"
                  onClick={() => setAbaModalCelula('lancar')}
                  className={`flex-1 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                    abaModalCelula === 'lancar'
                      ? 'bg-[#111827] text-white shadow'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Lançar previsão / recorrência
                </button>
                <button
                  type="button"
                  onClick={() => setAbaModalCelula('teto')}
                  className={`flex-1 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                    abaModalCelula === 'teto'
                      ? 'bg-[#111827] text-white shadow'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Apenas teto / meta
                </button>
              </div>
            ) : (
              <div className="mb-3 bg-blue-500/10 border border-blue-500/25 rounded-xl px-3 py-2 text-[11px] text-blue-200">
                {celulaSelecionada.section === 'aporte_reserva' ? (
                  <>
                    <strong>Aporte previsto</strong> para a reserva{' '}
                    <strong>{celulaSelecionada.categoryName}</strong> (Saldo atual:{' '}
                    {formatarMoedaBR(saldosReservas[celulaSelecionada.reserveId || ''] ?? 0)}).
                  </>
                ) : (
                  <>
                    <strong>Resgate previsto</strong> saindo da reserva{' '}
                    <strong>{celulaSelecionada.categoryName}</strong> (Saldo atual:{' '}
                    {formatarMoedaBR(saldosReservas[celulaSelecionada.reserveId || ''] ?? 0)}).
                  </>
                )}
              </div>
            )}

            {abaModalCelula === 'lancar' ? (
              <form onSubmit={handleLancarPrevisaoReal} className="space-y-3">
                <p className="text-[11px] text-gray-400">
                  Cria um lançamento real pendente que aparece também em{' '}
                  <strong className="text-gray-200">Planejamento</strong>,{' '}
                  <strong className="text-gray-200">Movimentações</strong> e no{' '}
                  <strong className="text-gray-200">Saldo Projetado</strong> da conta.
                </p>

                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Descrição
                  </label>
                  <input
                    type="text"
                    required
                    value={lancDescricao}
                    onChange={(e) => setLancDescricao(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Valor (R$)
                    </label>
                    <input
                      type="text"
                      required
                      value={lancValor}
                      onChange={(e) => setLancValor(e.target.value)}
                      placeholder="0,00"
                      className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Vencimento / Data
                    </label>
                    <input
                      type="date"
                      required
                      value={lancData}
                      onChange={(e) => setLancData(e.target.value)}
                      className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Conta vinculada com saldo real */}
                <div className="relative" ref={lancContaRef}>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    {celulaSelecionada.section === 'receita' ||
                    celulaSelecionada.section === 'resgate_reserva'
                      ? 'Conta de destino'
                      : 'Conta de origem'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsLancContaOpen((v) => !v)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                  >
                    <span className="truncate">
                      {lancContaId
                        ? `${mapaContas[lancContaId] || 'Conta'} (Saldo: ${formatarMoedaBR(
                            saldosContas[lancContaId] ?? 0
                          )})`
                        : 'Selecione a conta'}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                  </button>
                  {isLancContaOpen && (
                    <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {contas.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setLancContaId(c.id)
                            setIsLancContaOpen(false)
                          }}
                          className={`w-full text-left px-3 py-1.5 text-xs cursor-pointer flex justify-between gap-2 ${
                            lancContaId === c.id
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

                {/* Frequência */}
                <div className="bg-[#1f2937]/40 border border-gray-800 rounded-xl p-2.5 space-y-1.5 text-xs">
                  <span className="text-[10px] uppercase tracking-wider text-gray-400 font-medium block">
                    Repetição
                  </span>
                  <div className="space-y-1">
                    <label className="flex items-center gap-2 cursor-pointer text-gray-200">
                      <input
                        type="radio"
                        checked={lancFrequencia === 'unico'}
                        onChange={() => setLancFrequencia('unico')}
                      />
                      <span>Somente {MESES_SIGLA[celulaSelecionada.mesIdx]}/{anoSelecionado} (1x)</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-gray-200">
                      <input
                        type="radio"
                        checked={lancFrequencia === 'ateDez'}
                        onChange={() => setLancFrequencia('ateDez')}
                      />
                      <span>
                        Repetir de {MESES_SIGLA[celulaSelecionada.mesIdx]} até DEZ/{anoSelecionado}
                      </span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-gray-200">
                      <input
                        type="radio"
                        checked={lancFrequencia === 'qtd'}
                        onChange={() => setLancFrequencia('qtd')}
                      />
                      <span>Definir quantidade:</span>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        value={lancQtdMeses}
                        onFocus={() => setLancFrequencia('qtd')}
                        onChange={(e) => {
                          setLancFrequencia('qtd')
                          setLancQtdMeses(e.target.value)
                        }}
                        className="w-14 bg-[#111827] border border-gray-700 rounded-lg px-2 py-0.5 text-xs text-white text-center focus:outline-none focus:border-blue-500"
                      />
                      <span className="text-gray-400">meses</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-gray-200">
                      <input
                        type="radio"
                        checked={lancFrequencia === 'continuo'}
                        onChange={() => setLancFrequencia('continuo')}
                      />
                      <span>Recorrente contínuo (Todo mês • janela 24 meses)</span>
                    </label>
                  </div>
                </div>

                <div className="flex gap-2.5 pt-2 border-t border-gray-800">
                  <button
                    type="button"
                    onClick={() => setCelulaSelecionada(null)}
                    className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={salvando}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                  >
                    {salvando ? 'Salvando...' : 'Lançar no orçamento'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSalvarEstimativaCelula} className="space-y-3.5">
                <p className="text-[11px] text-gray-400">
                  Define apenas um limite/teto de referência para categorias variáveis (não cria conta a pagar em Planejamento).
                </p>

                <div>
                  <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Teto / meta mensal (R$)
                  </label>
                  <input
                    type="text"
                    value={editEstValor}
                    onChange={(e) => setEditEstValor(e.target.value)}
                    placeholder="0,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aplicarRestoAno}
                    onChange={(e) => setAplicarRestoAno(e.target.checked)}
                    className="rounded bg-gray-800 border-gray-600 text-blue-600 cursor-pointer"
                  />
                  <span>
                    Aplicar de {MESES_SIGLA[celulaSelecionada.mesIdx]} até DEZ/{anoSelecionado}
                  </span>
                </label>

                <div className="flex gap-2.5 pt-2 border-t border-gray-800">
                  <button
                    type="button"
                    onClick={() => setCelulaSelecionada(null)}
                    className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={salvando}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                  >
                    {salvando ? 'Salvando...' : 'Salvar teto'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL 3: PAGAR / ADIANTAR FATURA DE CARTÃO DIRETO DA CÉLULA DO ORÇAMENTO */}
      {faturaCelulaModal && (() => {
        const { detalhe } = faturaCelulaModal
        const saldoConta = pagarCardContaId ? saldosContas[pagarCardContaId] ?? 0 : 0
        const valorPagar = parseValorBR(pagarCardValor)
        const ficaraNegativo = Boolean(pagarCardContaId && valorPagar > saldoConta)

        return (
          <div
            onClick={() => setFaturaCelulaModal(null)}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl"
            >
              <div className="flex justify-between items-start mb-3">
                <div>
                  <h2 className="text-base font-bold text-white">
                    Fatura {detalhe.card.name} ({MESES_SIGLA[detalhe.refMonth - 1]}/
                    {String(detalhe.refYear).slice(2)})
                  </h2>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    Vence em {formatarDataCurtaBR(detalhe.vencimentoIso)} •{' '}
                    {detalhe.temPendencia ? 'Pendente' : 'Quitada'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFaturaCelulaModal(null)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-[#1f2937]/50 border border-gray-800 rounded-2xl p-3 text-xs space-y-1.5 mb-4">
                <div className="flex justify-between">
                  <span className="text-gray-400">Fatura atual (após adiantamentos)</span>
                  <span className="text-white font-semibold tabular-nums">
                    {formatarMoedaBR(detalhe.faturaAtual)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-400">A receber de terceiros</span>
                  <span className="text-blue-400 font-medium tabular-nums">
                    - {formatarMoedaBR(detalhe.terceiros)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-gray-800 font-bold">
                  <span className="text-white">Sua parte estimada (nesta linha)</span>
                  <span className="text-emerald-400 tabular-nums">
                    {formatarMoedaBR(detalhe.suaParteEstimada)}
                  </span>
                </div>
              </div>

              {detalhe.temPendencia ? (
                <form onSubmit={handleConfirmarPagamentoFaturaOrcamento} className="space-y-3">
                  <div className="relative" ref={pagarCardContaRef}>
                    <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Conta de pagamento
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsPagarCardContaOpen((v) => !v)}
                      className={`w-full bg-[#1f2937] border rounded-xl px-3 py-2 text-white text-xs flex items-center justify-between cursor-pointer ${
                        ficaraNegativo
                          ? 'border-amber-500/80 ring-1 ring-amber-500/35'
                          : 'border-gray-700/80'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <Wallet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="truncate">
                          {pagarCardContaId
                            ? `${mapaContas[pagarCardContaId] || 'Conta'} (Saldo: ${formatarMoedaBR(
                                saldoConta
                              )})`
                            : 'Selecione a conta'}
                        </span>
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                    </button>
                    {isPagarCardContaOpen && (
                      <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                        {contas.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setPagarCardContaId(c.id)
                              setIsPagarCardContaOpen(false)
                            }}
                            className={`w-full text-left px-3 py-1.5 text-xs cursor-pointer flex justify-between gap-2 ${
                              pagarCardContaId === c.id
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

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        Valor a {detalhe.ehAntesDoFechamento ? 'adiantar' : 'pagar'} (R$)
                      </label>
                      <input
                        type="text"
                        required
                        value={pagarCardValor}
                        onChange={(e) => setPagarCardValor(e.target.value)}
                        className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        Data
                      </label>
                      <input
                        type="date"
                        required
                        value={pagarCardData}
                        onChange={(e) => setPagarCardData(e.target.value)}
                        className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  {ficaraNegativo && (
                    <div className="bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        Saldo insuficiente na conta <strong>{mapaContas[pagarCardContaId]}</strong>{' '}
                        (ficará em <strong>{formatarMoedaBR(saldoConta - valorPagar)}</strong>).
                      </span>
                    </div>
                  )}

                  <div className="flex gap-2.5 pt-2 border-t border-gray-800">
                    <button
                      type="button"
                      onClick={() => {
                        setFaturaCelulaModal(null)
                        router.push('/planejamento')
                      }}
                      className="px-3 py-2 bg-gray-800 hover:bg-gray-700 text-blue-400 font-medium rounded-xl text-xs cursor-pointer"
                    >
                      Planejamento →
                    </button>
                    <button
                      type="submit"
                      disabled={salvando}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                    >
                      {salvando
                        ? 'Salvando...'
                        : detalhe.ehAntesDoFechamento
                        ? 'Confirmar adiantamento'
                        : 'Confirmar pagamento'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFaturaCelulaModal(null)
                      router.push('/cartoes')
                    }}
                    className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    Ver fatura em Cartões →
                  </button>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* MODAL 4: EDITAR / ARQUIVAR CATEGORIA */}
      {catParaEditar && (
        <div
          onClick={() => setCatParaEditar(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-sm p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-blue-400" /> Editar categoria
              </h2>
              <button
                type="button"
                onClick={() => setCatParaEditar(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarNomeCategoria} className="space-y-4">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome da categoria
                </label>
                <input
                  type="text"
                  required
                  value={editCatNome}
                  onChange={(e) => setEditCatNome(e.target.value)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex gap-2 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  disabled={salvando}
                  onClick={handleArquivarCategoria}
                  className="px-3 py-2 bg-red-500/15 hover:bg-red-500/25 text-red-400 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remover
                </button>
                <button
                  type="button"
                  onClick={() => setCatParaEditar(null)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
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
