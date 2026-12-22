'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Sidebar from '@/app/components/Sidebar'
import SeletorMesAno, { MESES_PT } from '@/app/components/SeletorMesAno'
import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbBudgetCategory,
  DbCardInvoice,
  DbCreditCard,
  DbTransaction,
  adicionarMeses,
  calcularLimiteDisponivelCartao,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  isParcelaAnteriorCartao,
  ordenarTransacoesFatura,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowUpDown,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Edit3,
  MoreVertical,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'

const MESES_SIGLA = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ']

type StatusFaturaVisual =
  | 'nao_ativa'
  | 'aberta'
  | 'fechada_pagar'
  | 'fechada_zerada'
  | 'paga'

function getBadgeStatusFatura(status: StatusFaturaVisual): {
  label: string
  cardTextClass: string
  pillClass: string
  dotClass: string
} {
  switch (status) {
    case 'nao_ativa':
      return {
        label: 'Ainda não ativa',
        cardTextClass: 'text-gray-400',
        pillClass: 'text-gray-300 bg-gray-700/40',
        dotClass: 'bg-gray-400',
      }
    case 'aberta':
      return {
        label: 'Fatura aberta',
        cardTextClass: 'text-blue-400',
        pillClass: 'text-blue-300 bg-blue-500/15',
        dotClass: 'bg-blue-400',
      }
    case 'fechada_pagar':
      return {
        label: 'Fechada • A pagar',
        cardTextClass: 'text-amber-400',
        pillClass: 'text-amber-300 bg-amber-500/15',
        dotClass: 'bg-amber-400',
      }
    case 'fechada_zerada':
      return {
        label: 'Fechada • Sem valores',
        cardTextClass: 'text-gray-400',
        pillClass: 'text-gray-300 bg-gray-700/40',
        dotClass: 'bg-gray-400',
      }
    case 'paga':
      return {
        label: 'Paga',
        cardTextClass: 'text-emerald-400',
        pillClass: 'text-emerald-400 bg-emerald-500/15',
        dotClass: 'bg-emerald-400',
      }
  }
}

export default function CartoesPage() {
  const router = useRouter()

  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [hojeIso, setHojeIso] = useState('')
  const [mesCorrenteReal, setMesCorrenteReal] = useState(0)
  const [anoCorrenteReal, setAnoCorrenteReal] = useState(2026)
  const [mesSelecionado, setMesSelecionado] = useState(0) // 0..11
  const [anoSelecionado, setAnoSelecionado] = useState(2026)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])

  const [cartaoSelecionadoId, setCartaoSelecionadoId] = useState<string>('geral')
  const [ordemFatura, setOrdemFatura] = useState<'asc' | 'desc'>('asc')

  // Menus & dropdowns customizados
  const [isMenuCartaoOpen, setIsMenuCartaoOpen] = useState<string | null>(null)
  const [isContaVinculadaOpen, setIsContaVinculadaOpen] = useState(false)
  const [isContaPagamentoOpen, setIsContaPagamentoOpen] = useState(false)

  // MODAL 1: Novo Cartão
  const [isModalNovoCartaoOpen, setIsModalNovoCartaoOpen] = useState(false)
  const [nomeCartao, setNomeCartao] = useState('')
  const [limiteCartao, setLimiteCartao] = useState('')
  const [fechamentoCartao, setFechamentoCartao] = useState('04')
  const [vencimentoCartao, setVencimentoCartao] = useState('10')
  const [contaVinculadaId, setContaVinculadaId] = useState('')

  // MODAL 2: Pagar Fatura
  const [isModalPagarOpen, setIsModalPagarOpen] = useState(false)
  const [pagarContaId, setPagarContaId] = useState('')
  const [pagarValor, setPagarValor] = useState('')
  const [pagarData, setPagarData] = useState('')

  // MODAL 3: Crédito / Adiantamento / Estorno
  const [isModalCreditoOpen, setIsModalCreditoOpen] = useState(false)
  const [creditoDescricao, setCreditoDescricao] = useState('')
  const [creditoValor, setCreditoValor] = useState('')
  const [creditoData, setCreditoData] = useState('')

  // MODAL 4: Mover compra de fatura manualmente
  const [compraParaMoverFatura, setCompraParaMoverFatura] = useState<DbTransaction | null>(null)
  const [moverMes, setMoverMes] = useState(0)
  const [moverAno, setMoverAno] = useState(2026)

  // MODAL 5: Arquivar / Excluir cartão
  const [cartaoParaRemover, setCartaoParaRemover] = useState<{
    cartao: DbCreditCard
    temVinculos: boolean
    qtdVinculos: number
  } | null>(null)

  // MODAL 6: Editar cartão
  const [cartaoParaEditar, setCartaoParaEditar] = useState<DbCreditCard | null>(null)
  const [editCardNome, setEditCardNome] = useState('')
  const [editCardLimite, setEditCardLimite] = useState('')
  const [editCardFechamento, setEditCardFechamento] = useState('04')
  const [editCardVencimento, setEditCardVencimento] = useState('10')
  const [editCardContaId, setEditCardContaId] = useState('')
  const [isEditContaOpen, setIsEditContaOpen] = useState(false)

  // MINI-MODAL 7: Detalhamento clicável de "A receber de terceiros" ou "Coberto por provisões"
  const [detalheAbatimentoModal, setDetalheAbatimentoModal] = useState<
    'terceiros' | 'provisoes' | null
  >(null)

  const menuCartaoRef = useRef<HTMLDivElement>(null)
  const contaVinculadaRef = useRef<HTMLDivElement>(null)
  const contaPagamentoRef = useRef<HTMLDivElement>(null)
  const editContaRef = useRef<HTMLDivElement>(null)

  // Inicializa data real somente no cliente
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const agora = new Date()
      const iso = getHojeISO()
      setHojeIso(iso)
      setMesCorrenteReal(agora.getMonth())
      setAnoCorrenteReal(agora.getFullYear())
      setMesSelecionado(agora.getMonth())
      setAnoSelecionado(agora.getFullYear())
      setPagarData(iso)
      setCreditoData(iso)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (menuCartaoRef.current && !menuCartaoRef.current.contains(target)) {
        setIsMenuCartaoOpen(null)
      }
      if (contaVinculadaRef.current && !contaVinculadaRef.current.contains(target)) {
        setIsContaVinculadaOpen(false)
      }
      if (contaPagamentoRef.current && !contaPagamentoRef.current.contains(target)) {
        setIsContaPagamentoOpen(false)
      }
      if (editContaRef.current && !editContaRef.current.contains(target)) {
        setIsEditContaOpen(false)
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

    const [resContas, resCartoes, resFaturas, resTx, resCats] = await Promise.all([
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
          { column: 'date', ascending: false },
          { column: 'created_at', ascending: false },
        ],
      }),
      supabase.from('budget_categories').select('*'),
    ])

    if (resContas.error) setErroGeral(resContas.error.message)
    else setContas((resContas.data as DbAccount[]) ?? [])

    if (resCartoes.error) setErroGeral(resCartoes.error.message)
    else {
      const lista = (resCartoes.data as DbCreditCard[]) ?? []
      setCartoes(lista)
      setCartaoSelecionadoId((atual) => {
        if (atual === 'geral') {
          return lista.length > 0 ? lista[0].id : 'geral'
        }
        return lista.some((c) => c.id === atual) ? atual : lista[0]?.id || 'geral'
      })
    }

    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])
    if (!resTx.error) setTransacoes((resTx.data as DbTransaction[]) ?? [])
    if (!resCats.error) setCategorias((resCats.data as DbBudgetCategory[]) ?? [])

    setLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void carregarDados()
    }, 0)
    return () => window.clearTimeout(timer)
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

  const contasBancarias = useMemo(
    () => contas.filter((c) => c.account_type !== 'especie'),
    [contas]
  )

  const mapaCategorias = useMemo(() => {
    const map: Record<string, string> = {}
    categorias.forEach((c) => {
      map[c.id] = c.name
    })
    return map
  }, [categorias])

  const mapaFaturasPorId = useMemo(() => {
    const map: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      map[f.id] = f
    })
    return map
  }, [faturas])

  const getPeriodoTransacaoCartao = useCallback(
    (tx: DbTransaction, card: DbCreditCard): { year: number; month: number } => {
      if (tx.invoice_id && mapaFaturasPorId[tx.invoice_id]) {
        const inv = mapaFaturasPorId[tx.invoice_id]
        return { year: inv.reference_year, month: inv.reference_month }
      }
      return calcularPeriodoFatura(tx.date, card.closing_day)
    },
    [mapaFaturasPorId]
  )

  /**
   * Resumo completo calculado 100% a partir de `transactions` (Fonte Única de Verdade):
   * - Se uma movimentação de pagamento/adiantamento for excluída em /movimentacoes,
   *   o valor pago, o limite disponível e o status recalculam na hora (sem valor "fantasma"!).
   * - Adiantamentos (pagamento_fatura com notes === 'adiantamento' ou feitos antes do fechamento)
   *   somam em `Adiantamentos / créditos` (junto com estornos/cashbacks) e já abatem `Fatura atual`.
   * - Pagamentos após o fechamento quitam o saldo restante da fatura fechada -> status "Paga".
   */
  const calcularResumoCartaoMes = useCallback(
    (card: DbCreditCard, year: number, month1To12: number) => {
      const datasCalculadas = getDatasFatura(year, month1To12, card.closing_day, card.due_day)

      const faturaDb = faturas.find(
        (f) =>
          f.card_id === card.id &&
          f.reference_year === year &&
          f.reference_month === month1To12
      )

      // Se a fatura já está salva no banco (ex.: histórico de faturas passadas), preserva suas datas originais
      const datas =
        faturaDb && faturaDb.closing_date && faturaDb.due_date
          ? (() => {
              const [fy, fm, fd] = faturaDb.closing_date.split('-').map(Number)
              const prev = adicionarMeses(fy, fm, -1)
              const ultimoDiaPrev = new Date(prev.year, prev.month, 0).getDate()
              const diaSeguro = Math.min(Math.max(1, fd || card.closing_day), ultimoDiaPrev)
              const aberturaIso = `${prev.year}-${String(prev.month).padStart(2, '0')}-${String(
                diaSeguro
              ).padStart(2, '0')}`
              return {
                aberturaIso,
                fechamentoIso: faturaDb.closing_date,
                vencimentoIso: faturaDb.due_date,
                fechamentoLabel: formatarDataCurtaBR(faturaDb.closing_date),
                vencimentoLabel: formatarDataCurtaBR(faturaDb.due_date),
              }
            })()
          : datasCalculadas

      const txsFatura = transacoes.filter((tx) => {
        if (tx.card_id !== card.id) return false
        if (tx.kind !== 'despesa' && tx.kind !== 'credito_fatura') return false
        const periodo = getPeriodoTransacaoCartao(tx, card)
        return periodo.year === year && periodo.month === month1To12
      })

      // Pagamentos e adiantamentos reais vinculados a esta fatura
      const txsPagamentosFatura = transacoes.filter((tx) => {
        if (tx.kind !== 'pagamento_fatura' || tx.card_id !== card.id) return false
        if (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) return true
        if (tx.invoice_id && mapaFaturasPorId[tx.invoice_id]) {
          const inv = mapaFaturasPorId[tx.invoice_id]
          return inv.reference_year === year && inv.reference_month === month1To12
        }
        return false
      })

      const compras = txsFatura
        .filter((tx) => tx.kind === 'despesa')
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      const creditosEstorno = txsFatura
        .filter((tx) => tx.kind === 'credito_fatura')
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      // Adiantamentos feitos antes do fechamento (ou marcados como 'adiantamento')
      const adiantamentosDaConta = txsPagamentosFatura
        .filter((tx) => tx.notes === 'adiantamento' || tx.date < datas.fechamentoIso)
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      // Pagamentos feitos no fechamento ou após (quitação da fatura fechada)
      const pagamentosAposFechamento = txsPagamentosFatura
        .filter((tx) => tx.notes !== 'adiantamento' && tx.date >= datas.fechamentoIso)
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      const adiantamentos = creditosEstorno + adiantamentosDaConta
      const faturaAtual = Math.max(0, compras - adiantamentos)
      const valorPago = pagamentosAposFechamento
      const saldoAPagar = Math.max(0, faturaAtual - valorPago)

      const aReceberTerceiros = txsFatura
        .filter((tx) => tx.kind === 'despesa')
        .reduce((acc, tx) => acc + Number(tx.third_party_amount || 0), 0)
      const cobertoPorProvisoes = txsFatura
        .filter((tx) => tx.kind === 'despesa')
        .reduce((acc, tx) => acc + Number(tx.provision_amount || 0), 0)
      const suaParteEstimada = Math.max(
        0,
        faturaAtual - aReceberTerceiros - cobertoPorProvisoes
      )

      const ehAntesDoFechamento = Boolean(hojeIso && hojeIso < datas.fechamentoIso)

      let statusVisual: StatusFaturaVisual = 'aberta'
      if (hojeIso) {
        if (hojeIso < datas.aberturaIso) {
          statusVisual = 'nao_ativa'
        } else if (hojeIso < datas.fechamentoIso) {
          // Permanece aberta até a data de fechamento, mesmo que já tenha adiantado o valor total
          statusVisual = 'aberta'
        } else {
          // A partir da data de fechamento
          if (faturaAtual <= 0.009) {
            statusVisual = 'fechada_zerada'
          } else if (saldoAPagar <= 0.009) {
            statusVisual = 'paga'
          } else {
            statusVisual = 'fechada_pagar'
          }
        }
      }

      const estaPagaTotalmente =
        (faturaAtual > 0 && saldoAPagar <= 0.009) ||
        (compras > 0 && faturaAtual <= 0.009 && !ehAntesDoFechamento)

      return {
        datas,
        faturaDb,
        txsFatura,
        compras,
        adiantamentos,
        faturaAtual,
        valorPago,
        saldoAPagar,
        aReceberTerceiros,
        cobertoPorProvisoes,
        suaParteEstimada,
        statusVisual,
        estaPagaTotalmente,
        ehAntesDoFechamento,
      }
    },
    [faturas, transacoes, getPeriodoTransacaoCartao, hojeIso, mapaFaturasPorId]
  )

  const calcularLimiteDisponivel = useCallback(
    (card: DbCreditCard): number => {
      return calcularLimiteDisponivelCartao(card, transacoes, hojeIso || undefined)
    },
    [transacoes, hojeIso]
  )

  const mesRef1To12 = mesSelecionado + 1
  const periodoAnterior = useMemo(
    () => adicionarMeses(anoSelecionado, mesRef1To12, -1),
    [anoSelecionado, mesRef1To12]
  )

  const cartoesComResumo = useMemo(() => {
    return cartoes.map((card) => {
      const resumo = calcularResumoCartaoMes(card, anoSelecionado, mesRef1To12)
      const resumoAnterior = calcularResumoCartaoMes(
        card,
        periodoAnterior.year,
        periodoAnterior.month
      )
      const faturaAnteriorPendente =
        resumoAnterior.saldoAPagar > 0.009 && !resumoAnterior.estaPagaTotalmente

      const disponivel = calcularLimiteDisponivel(card)
      return {
        card,
        resumo,
        resumoAnterior,
        faturaAnteriorPendente,
        disponivel,
      }
    })
  }, [
    cartoes,
    anoSelecionado,
    mesRef1To12,
    periodoAnterior,
    calcularResumoCartaoMes,
    calcularLimiteDisponivel,
  ])

  const totalGeralFaturas = useMemo(
    () => cartoesComResumo.reduce((acc, item) => acc + item.resumo.faturaAtual, 0),
    [cartoesComResumo]
  )

  const cartaoAtivoInfo = useMemo(() => {
    if (cartaoSelecionadoId === 'geral') return null
    return cartoesComResumo.find((c) => c.card.id === cartaoSelecionadoId) ?? null
  }, [cartaoSelecionadoId, cartoesComResumo])

  const painelAtual = useMemo(() => {
    if (cartaoAtivoInfo) {
      return {
        titulo: cartaoAtivoInfo.card.name,
        txs: ordenarTransacoesFatura(cartaoAtivoInfo.resumo.txsFatura, ordemFatura),
        compras: cartaoAtivoInfo.resumo.compras,
        adiantamentos: cartaoAtivoInfo.resumo.adiantamentos,
        faturaAtual: cartaoAtivoInfo.resumo.faturaAtual,
        saldoAPagar: cartaoAtivoInfo.resumo.saldoAPagar,
        aReceberTerceiros: cartaoAtivoInfo.resumo.aReceberTerceiros,
        cobertoPorProvisoes: cartaoAtivoInfo.resumo.cobertoPorProvisoes,
        suaParteEstimada: cartaoAtivoInfo.resumo.suaParteEstimada,
        statusVisual: cartaoAtivoInfo.resumo.statusVisual,
        datas: cartaoAtivoInfo.resumo.datas,
        estaPagaTotalmente: cartaoAtivoInfo.resumo.estaPagaTotalmente,
      }
    }

    const txs = ordenarTransacoesFatura(
      cartoesComResumo.flatMap((c) => c.resumo.txsFatura),
      ordemFatura
    )
    const compras = cartoesComResumo.reduce((acc, c) => acc + c.resumo.compras, 0)
    const adiantamentos = cartoesComResumo.reduce((acc, c) => acc + c.resumo.adiantamentos, 0)
    const faturaAtual = cartoesComResumo.reduce((acc, c) => acc + c.resumo.faturaAtual, 0)
    const saldoAPagar = cartoesComResumo.reduce((acc, c) => acc + c.resumo.saldoAPagar, 0)
    const aReceberTerceiros = cartoesComResumo.reduce(
      (acc, c) => acc + c.resumo.aReceberTerceiros,
      0
    )
    const cobertoPorProvisoes = cartoesComResumo.reduce(
      (acc, c) => acc + c.resumo.cobertoPorProvisoes,
      0
    )
    const suaParteEstimada = Math.max(
      0,
      faturaAtual - aReceberTerceiros - cobertoPorProvisoes
    )

    return {
      titulo: 'Geral',
      txs,
      compras,
      adiantamentos,
      faturaAtual,
      saldoAPagar,
      aReceberTerceiros,
      cobertoPorProvisoes,
      suaParteEstimada,
      statusVisual: (faturaAtual === 0 ? 'fechada_zerada' : 'aberta') as StatusFaturaVisual,
      datas: null,
      estaPagaTotalmente: false,
    }
  }, [cartaoAtivoInfo, cartoesComResumo, ordemFatura])

  const proximasFaturas = useMemo(() => {
    return [1, 2, 3].map((delta) => {
      const p = adicionarMeses(anoSelecionado, mesRef1To12, delta)
      const valor = cartaoAtivoInfo
        ? calcularResumoCartaoMes(cartaoAtivoInfo.card, p.year, p.month).faturaAtual
        : cartoes.reduce(
            (acc, card) => acc + calcularResumoCartaoMes(card, p.year, p.month).faturaAtual,
            0
          )

      return {
        year: p.year,
        month0: p.month - 1,
        label: `${MESES_SIGLA[p.month - 1]}/${String(p.year).slice(2)}`,
        valor,
      }
    })
  }, [anoSelecionado, mesRef1To12, cartaoAtivoInfo, cartoes, calcularResumoCartaoMes])

  const parceladasAtivas = useMemo(() => {
    return painelAtual.txs
      .filter(
        (tx) =>
          tx.kind === 'despesa' &&
          tx.installment_total !== null &&
          tx.installment_total > 1
      )
      .map((tx) => {
        const atual = tx.installment_number ?? 1
        const total = tx.installment_total ?? 1
        const restantes = Math.max(0, total - atual)
        return {
          id: tx.id,
          descricao: tx.description,
          info: `${atual}/${total} • ${formatarMoedaBR(Number(tx.amount))}`,
          restantes:
            restantes === 0
              ? 'Última parcela'
              : restantes === 1
              ? '1 parcela restante'
              : `${restantes} parcelas restantes`,
        }
      })
  }, [painelAtual.txs])

  const garantirFaturaNoBanco = async (
    userId: string,
    card: DbCreditCard,
    year: number,
    month1To12: number
  ): Promise<string | null> => {
    if (!supabase) return null

    const existente = faturas.find(
      (f) =>
        f.card_id === card.id &&
        f.reference_year === year &&
        f.reference_month === month1To12
    )
    if (existente) return existente.id

    const datas = getDatasFatura(year, month1To12, card.closing_day, card.due_day)

    const { data, error } = await supabase
      .from('card_invoices')
      .upsert(
        {
          user_id: userId,
          card_id: card.id,
          reference_year: year,
          reference_month: month1To12,
          closing_date: datas.fechamentoIso,
          due_date: datas.vencimentoIso,
          status: 'aberta',
        },
        { onConflict: 'card_id,reference_year,reference_month' }
      )
      .select('id')
      .single()

    if (error || !data) {
      setErroGeral('Erro ao preparar fatura do cartão: ' + (error?.message || ''))
      return null
    }
    return data.id
  }

  const abrirModalNovoCartao = () => {
    setNomeCartao('')
    setLimiteCartao('')
    setFechamentoCartao('04')
    setVencimentoCartao('10')
    setContaVinculadaId(contasBancarias[0]?.id || '')
    setIsModalNovoCartaoOpen(true)
  }

  const handleCriarCartao = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !nomeCartao.trim() || !contaVinculadaId) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const { data, error } = await supabase
      .from('credit_cards')
      .insert({
        user_id: session.user.id,
        linked_account_id: contaVinculadaId,
        name: nomeCartao.trim(),
        credit_limit: parseValorBR(limiteCartao),
        closing_day: Math.min(31, Math.max(1, parseInt(fechamentoCartao) || 4)),
        due_day: Math.min(31, Math.max(1, parseInt(vencimentoCartao) || 10)),
      })
      .select('id')
      .single()

    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao cadastrar cartão: ' + error.message)
      return
    }

    setIsModalNovoCartaoOpen(false)
    if (data?.id) setCartaoSelecionadoId(data.id)
    mostrarFeedback(`Cartão "${nomeCartao.trim()}" cadastrado com sucesso!`)
    await carregarDados()
  }

  const abrirModalPagarFatura = () => {
    if (!cartaoAtivoInfo) return
    setPagarContaId(cartaoAtivoInfo.card.linked_account_id || contasBancarias[0]?.id || '')
    setPagarValor(cartaoAtivoInfo.resumo.saldoAPagar.toFixed(2).replace('.', ','))
    setPagarData(getHojeISO())
    setIsModalPagarOpen(true)
  }

  const contaPagamentoObj = contas.find((c) => c.id === pagarContaId) ?? null
  const saldoContaPagamento = contaPagamentoObj
    ? calcularSaldoRealConta(contaPagamentoObj, transacoes)
    : 0
  const valorPagarNum = parseValorBR(pagarValor)
  const saldoFicaraNegativo = Boolean(contaPagamentoObj && valorPagarNum > saldoContaPagamento)

  const handleConfirmarPagamentoFatura = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !cartaoAtivoInfo || !pagarContaId || valorPagarNum <= 0) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const invoiceId = await garantirFaturaNoBanco(
      session.user.id,
      cartaoAtivoInfo.card,
      anoSelecionado,
      mesRef1To12
    )
    if (!invoiceId) {
      setSalvando(false)
      return
    }

    const ehAdiantamento = cartaoAtivoInfo.resumo.ehAntesDoFechamento
    const novoTotalPago = cartaoAtivoInfo.resumo.valorPago + (ehAdiantamento ? 0 : valorPagarNum)
    const quitouFatura =
      !ehAdiantamento && novoTotalPago + 0.01 >= cartaoAtivoInfo.resumo.faturaAtual
    const prefixoDesc = ehAdiantamento ? 'Adiantamento fatura' : 'Pagamento fatura'

    const [resInv, resTx] = await Promise.all([
      supabase
        .from('card_invoices')
        .update({
          status: ehAdiantamento ? 'aberta' : quitouFatura ? 'paga' : 'parcial',
          paid_amount: novoTotalPago,
          paid_at: ehAdiantamento ? null : pagarData,
          paid_from_account_id: pagarContaId,
        })
        .eq('id', invoiceId),
      supabase.from('transactions').insert({
        user_id: session.user.id,
        kind: 'pagamento_fatura',
        description: `${prefixoDesc} ${cartaoAtivoInfo.card.name} (${MESES_SIGLA[mesSelecionado]}/${String(
          anoSelecionado
        ).slice(2)})`,
        amount: valorPagarNum,
        date: pagarData,
        paid_date: pagarData,
        status: 'pago',
        payment_method: 'transferencia',
        account_id: pagarContaId,
        card_id: cartaoAtivoInfo.card.id,
        invoice_id: invoiceId,
        show_in_planning: false,
        notes: ehAdiantamento ? 'adiantamento' : 'pagamento',
      }),
    ])

    setSalvando(false)

    if (resInv.error || resTx.error) {
      setErroGeral(
        'Erro ao registrar operação da fatura: ' +
          (resInv.error?.message || resTx.error?.message)
      )
      return
    }

    setIsModalPagarOpen(false)
    mostrarFeedback(
      ehAdiantamento
        ? `Adiantamento de ${formatarMoedaBR(valorPagarNum)} abatido da fatura ${cartaoAtivoInfo.card.name}!`
        : `Pagamento de ${formatarMoedaBR(valorPagarNum)} registrado na fatura ${cartaoAtivoInfo.card.name}!`
    )
    await carregarDados()
  }

  const handleConfirmarCreditoFatura = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !cartaoAtivoInfo) return
    const val = parseValorBR(creditoValor)
    if (val <= 0 || !creditoDescricao.trim()) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const invoiceId = await garantirFaturaNoBanco(
      session.user.id,
      cartaoAtivoInfo.card,
      anoSelecionado,
      mesRef1To12
    )
    if (!invoiceId) {
      setSalvando(false)
      return
    }

    const { error } = await supabase.from('transactions').insert({
      user_id: session.user.id,
      kind: 'credito_fatura',
      description: creditoDescricao.trim(),
      amount: val,
      date: creditoData,
      paid_date: creditoData,
      status: 'concluida',
      payment_method: 'credito',
      card_id: cartaoAtivoInfo.card.id,
      invoice_id: invoiceId,
      show_in_planning: false,
    })

    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao lançar crédito na fatura: ' + error.message)
      return
    }

    setIsModalCreditoOpen(false)
    setCreditoDescricao('')
    setCreditoValor('')
    mostrarFeedback(`Crédito/estorno de ${formatarMoedaBR(val)} lançado na fatura!`)
    await carregarDados()
  }

  const handleMoverCompraDeFatura = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !compraParaMoverFatura || !compraParaMoverFatura.card_id) return
    const card = cartoes.find((c) => c.id === compraParaMoverFatura.card_id)
    if (!card) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) {
      setSalvando(false)
      return
    }

    const novaInvoiceId = await garantirFaturaNoBanco(
      session.user.id,
      card,
      moverAno,
      moverMes + 1
    )
    if (!novaInvoiceId) {
      setSalvando(false)
      return
    }

    const { error } = await supabase
      .from('transactions')
      .update({ invoice_id: novaInvoiceId })
      .eq('id', compraParaMoverFatura.id)

    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao mover compra de fatura: ' + error.message)
      return
    }

    setCompraParaMoverFatura(null)
    mostrarFeedback(`Lançamento movido para a fatura ${MESES_PT[moverMes]}/${moverAno}.`)
    await carregarDados()
  }

  const iniciarRemocaoCartao = async (cartao: DbCreditCard) => {
    setIsMenuCartaoOpen(null)
    if (!supabase) return

    const { count } = await supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('card_id', cartao.id)

    const qtd = count ?? 0
    setCartaoParaRemover({
      cartao,
      temVinculos: qtd > 0,
      qtdVinculos: qtd,
    })
  }

  const abrirModalEditarCartao = (cartao: DbCreditCard) => {
    setIsMenuCartaoOpen(null)
    setCartaoParaEditar(cartao)
    setEditCardNome(cartao.name)
    setEditCardLimite(Number(cartao.credit_limit).toFixed(2).replace('.', ','))
    setEditCardFechamento(String(cartao.closing_day).padStart(2, '0'))
    setEditCardVencimento(String(cartao.due_day).padStart(2, '0'))
    setEditCardContaId(cartao.linked_account_id)
    setIsEditContaOpen(false)
  }

  const handleSalvarEdicaoCartao = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !cartaoParaEditar || !editCardNome.trim() || !editCardContaId) return

    setSalvando(true)

    const novoFechamento = Math.min(31, Math.max(1, parseInt(editCardFechamento) || cartaoParaEditar.closing_day))
    const novoVencimento = Math.min(31, Math.max(1, parseInt(editCardVencimento) || cartaoParaEditar.due_day))
    const novoLimite = parseValorBR(editCardLimite)
    const datasMudaram =
      novoFechamento !== cartaoParaEditar.closing_day ||
      novoVencimento !== cartaoParaEditar.due_day

    const { error } = await supabase
      .from('credit_cards')
      .update({
        name: editCardNome.trim(),
        credit_limit: novoLimite,
        closing_day: novoFechamento,
        due_day: novoVencimento,
        linked_account_id: editCardContaId,
      })
      .eq('id', cartaoParaEditar.id)

    if (error) {
      setSalvando(false)
      setErroGeral('Erro ao atualizar cartão: ' + error.message)
      return
    }

    // Se fechamento ou vencimento mudou, atualiza APENAS as faturas do mês atual em diante,
    // preservando intactas as datas das faturas de meses passados já registradas no banco.
    if (datasMudaram) {
      const mesAtual1To12 = mesCorrenteReal + 1
      const faturasAtuaisEFuturas = faturas.filter(
        (f) =>
          f.card_id === cartaoParaEditar.id &&
          (f.reference_year > anoCorrenteReal ||
            (f.reference_year === anoCorrenteReal && f.reference_month >= mesAtual1To12))
      )

      if (faturasAtuaisEFuturas.length > 0) {
        await Promise.all(
          faturasAtuaisEFuturas.map((inv) => {
            const novasDatas = getDatasFatura(
              inv.reference_year,
              inv.reference_month,
              novoFechamento,
              novoVencimento
            )
            return supabase!
              .from('card_invoices')
              .update({
                closing_date: novasDatas.fechamentoIso,
                due_date: novasDatas.vencimentoIso,
              })
              .eq('id', inv.id)
          })
        )
      }
    }

    setSalvando(false)
    setCartaoParaEditar(null)
    mostrarFeedback(
      datasMudaram
        ? `Cartão "${editCardNome.trim()}" atualizado (novas datas aplicadas a partir deste mês).`
        : `Cartão "${editCardNome.trim()}" atualizado!`
    )
    await carregarDados()
  }

  const handleConfirmarRemocaoCartao = async (acao: 'arquivar' | 'excluir') => {
    if (!supabase || !cartaoParaRemover) return
    setSalvando(true)

    const { cartao } = cartaoParaRemover
    const { error } =
      acao === 'excluir'
        ? await supabase.from('credit_cards').delete().eq('id', cartao.id)
        : await supabase.from('credit_cards').update({ is_archived: true }).eq('id', cartao.id)

    setSalvando(false)

    if (error) {
      setErroGeral(`Erro ao ${acao} cartão: ` + error.message)
      return
    }

    setCartaoParaRemover(null)
    mostrarFeedback(
      acao === 'excluir'
        ? `Cartão "${cartao.name}" excluído definitivamente.`
        : `Cartão "${cartao.name}" arquivado (histórico preservado).`
    )
    await carregarDados()
  }

  const contaVinculadaObj = contasBancarias.find((c) => c.id === contaVinculadaId)
  const badgeBarra = getBadgeStatusFatura(painelAtual.statusVisual)
  const estaNoMesCorrente =
    mesSelecionado === mesCorrenteReal && anoSelecionado === anoCorrenteReal

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      {/* Sidebar */}
      <Sidebar />

      {/* Conteúdo Principal */}
      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 mb-3 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Cartões</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Faturas, limites, compras, parcelas e valores compartilhados.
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
                onClick={abrirModalNovoCartao}
                className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Novo cartão
              </button>
            </div>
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

          {/* Carrossel Superior de Cartões */}
          <div className="flex gap-3 overflow-x-auto pb-2 mb-3 shrink-0 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
            {/* Card Geral */}
            <div
              onClick={() => setCartaoSelecionadoId('geral')}
              className={`min-w-[270px] bg-[#111827] border p-4 rounded-2xl relative cursor-pointer transition-all shadow-lg flex flex-col justify-between ${
                cartaoSelecionadoId === 'geral'
                  ? 'border-blue-500 shadow-blue-500/10'
                  : 'border-gray-800/80 hover:border-gray-700'
              }`}
            >
              <div>
                <h4 className="text-xs font-bold text-white uppercase tracking-wider mb-2">
                  Geral
                </h4>
                <span className="text-[10px] text-gray-400 block">TOTAL DAS FATURAS</span>
                <h3 className="text-lg font-bold text-white mt-0.5 tabular-nums">
                  {formatarMoedaBR(totalGeralFaturas)}
                </h3>
                <span className="text-[10px] text-gray-500 mt-1 block">
                  Soma das faturas de {MESES_PT[mesSelecionado]}/{anoSelecionado}
                </span>
              </div>

              <div className="mt-3 pt-2 border-t border-gray-800/60 text-[10px] text-gray-500">
                {cartoes.length === 0
                  ? 'Nenhum cartão cadastrado ainda'
                  : `${cartoes.length} cartão(ões) ativo(s)`}
              </div>

              {cartaoSelecionadoId === 'geral' && (
                <div className="absolute bottom-0 left-2 right-2 h-1.5 bg-blue-500 rounded-t-full shadow-lg shadow-blue-500/50" />
              )}
            </div>

            {/* Cards Reais dos Cartões */}
            {cartoesComResumo.map(
              ({ card, resumo, faturaAnteriorPendente, disponivel }) => {
                const isSelected = cartaoSelecionadoId === card.id
                const badgeCard = getBadgeStatusFatura(resumo.statusVisual)

                return (
                  <div
                    key={card.id}
                    onClick={() => setCartaoSelecionadoId(card.id)}
                    className={`min-w-[280px] bg-[#111827] border p-4 rounded-2xl relative cursor-pointer transition-all shadow-lg flex flex-col justify-between ${
                      isSelected
                        ? 'border-blue-500 shadow-blue-500/10'
                        : 'border-gray-800/80 hover:border-gray-700'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start mb-1.5">
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider truncate pr-2">
                          {card.name}
                        </h4>

                        <div
                          className="relative"
                          ref={isMenuCartaoOpen === card.id ? menuCartaoRef : null}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setIsMenuCartaoOpen(
                                isMenuCartaoOpen === card.id ? null : card.id
                              )
                            }}
                            className="text-gray-500 hover:text-white p-0.5 rounded-lg cursor-pointer"
                            aria-label={`Opções do cartão ${card.name}`}
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>

                          {isMenuCartaoOpen === card.id && (
                            <div className="absolute right-0 mt-1 w-44 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  abrirModalEditarCartao(card)
                                }}
                                className="w-full text-left px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-700 transition-colors cursor-pointer flex items-center gap-2"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-blue-400" />
                                Editar cartão
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  iniciarRemocaoCartao(card)
                                }}
                                className="w-full text-left px-3.5 py-2 text-xs text-red-400 hover:bg-gray-700 transition-colors cursor-pointer flex items-center gap-2"
                              >
                                <Archive className="w-3.5 h-3.5" />
                                Arquivar / Excluir
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <span className="text-[10px] text-gray-400 block">FATURA ATUAL</span>
                      <h3 className="text-lg font-bold text-white mt-0.5 tabular-nums">
                        {formatarMoedaBR(resumo.faturaAtual)}
                      </h3>
                      <div className="flex justify-between text-[10px] text-gray-400 mt-1.5">
                        <span>Limite: {formatarMoedaBR(Number(card.credit_limit))}</span>
                        <span className="text-emerald-400">
                          Disp.: {formatarMoedaBR(disponivel)}
                        </span>
                      </div>

                      {/* Alerta amarelo quando há fatura do mês anterior ainda não paga */}
                      {faturaAnteriorPendente && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setCartaoSelecionadoId(card.id)
                            setMesSelecionado(periodoAnterior.month - 1)
                            setAnoSelecionado(periodoAnterior.year)
                          }}
                          className="mt-2 w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 px-2.5 py-1 rounded-lg text-[10px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer text-left"
                        >
                          <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                          <span className="truncate">
                            Fatura de {MESES_PT[periodoAnterior.month - 1]} ainda a pagar
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex justify-between items-center mt-2.5 pt-2 border-t border-gray-800/60 text-[10px]">
                      <span className="text-gray-400 tabular-nums">
                        Fecha {resumo.datas.fechamentoLabel} • Vence {resumo.datas.vencimentoLabel}
                      </span>
                      <span className={`font-semibold ml-2 shrink-0 ${badgeCard.cardTextClass}`}>
                        {badgeCard.label}
                      </span>
                    </div>

                    {isSelected && (
                      <div className="absolute bottom-0 left-2 right-2 h-1.5 bg-blue-500 rounded-t-full shadow-lg shadow-blue-500/50" />
                    )}
                  </div>
                )
              }
            )}
          </div>

          {/* Barra de Status */}
          <div className="bg-[#111827] border border-gray-800/80 px-4 py-2.5 rounded-2xl flex items-center justify-between text-xs mb-3 shrink-0">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-semibold text-white">{painelAtual.titulo}</span>
              <span className="text-gray-500">•</span>
              <span className="text-gray-300">
                Fatura {MESES_PT[mesSelecionado]}/{anoSelecionado}
              </span>
              <span
                className={`flex items-center gap-1.5 font-medium px-2.5 py-0.5 rounded-full text-[11px] ${badgeBarra.pillClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${badgeBarra.dotClass}`} />
                {badgeBarra.label}
              </span>
              {painelAtual.datas && (
                <>
                  <span className="text-gray-500">•</span>
                  <span className="text-gray-400 tabular-nums">
                    Fechamento: {painelAtual.datas.fechamentoLabel}
                  </span>
                  <span className="text-gray-500">•</span>
                  <span className="text-gray-400 tabular-nums">
                    Vencimento: {painelAtual.datas.vencimentoLabel}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {cartaoAtivoInfo && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCreditoDescricao('')
                      setCreditoValor('')
                      setCreditoData(getHojeISO())
                      setIsModalCreditoOpen(true)
                    }}
                    className="bg-[#1f2937] hover:bg-gray-700 border border-gray-700/80 text-gray-200 px-3 py-1 rounded-lg text-[11px] font-medium transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-emerald-400" />
                    Crédito / Estorno
                  </button>

                  {cartaoAtivoInfo.resumo.saldoAPagar > 0.009 && (
                    <button
                      type="button"
                      onClick={abrirModalPagarFatura}
                      className="bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-emerald-400 px-3 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      {cartaoAtivoInfo.resumo.ehAntesDoFechamento
                        ? 'Adiantar fatura'
                        : 'Pagar fatura'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Grid Principal */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-3 flex-1 min-h-0">
            {/* Compras da Fatura */}
            <div className="lg:col-span-2 bg-[#111827] border border-gray-800/80 p-4 rounded-2xl flex flex-col h-full min-h-0">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3 shrink-0">
                <div>
                  <h3 className="text-sm font-semibold mb-0.5">
                    Compras da fatura • {painelAtual.titulo}
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Parcelas de meses anteriores no início, seguidas pelas compras do ciclo. Passe o mouse em uma linha para mover de fatura.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setOrdemFatura((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                  className="px-2.5 py-1.5 rounded-xl bg-[#1f2937]/80 hover:bg-gray-700 border border-gray-700/80 text-[11px] font-medium text-gray-200 hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  title="Inverter ordem da fatura"
                >
                  <ArrowUpDown className="w-3 h-3 text-blue-400" />
                  {ordemFatura === 'asc' ? 'Parcelas + Crescente ↑' : 'Mais recentes ↓'}
                </button>
              </div>

              <div className="flex-1 overflow-y-auto pr-1 min-h-0 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                {loading ? (
                  <p className="text-xs text-gray-500 text-center py-10">
                    Carregando faturas...
                  </p>
                ) : cartoes.length === 0 ? (
                  <div className="py-12 text-center">
                    <CreditCard className="w-7 h-7 text-gray-600 mx-auto mb-2" />
                    <p className="text-xs font-medium text-gray-300">
                      Você ainda não cadastrou nenhum cartão de crédito.
                    </p>
                    <p className="text-[11px] text-gray-500 mt-1">
                      Clique em &ldquo;+ Novo cartão&rdquo; no topo para vincular um cartão a uma conta bancária.
                    </p>
                  </div>
                ) : painelAtual.txs.length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="text-xs font-medium text-gray-400">
                      Nenhuma compra ou crédito nesta fatura ({MESES_PT[mesSelecionado]}/
                      {anoSelecionado}).
                    </p>
                    <p className="text-[11px] text-gray-500 mt-1">
                      Lançamentos no crédito em Movimentações aparecerão automaticamente aqui.
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-[#111827] z-10 border-b border-gray-800">
                      <tr className="text-[10px] font-medium text-gray-400 uppercase tracking-wider">
                        <th className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() =>
                              setOrdemFatura((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                            }
                            className="flex items-center gap-1 hover:text-white cursor-pointer"
                            title="Inverter ordem das datas"
                          >
                            Data
                            <ArrowUpDown className="w-3 h-3 text-blue-400" />
                          </button>
                        </th>
                        <th className="py-2 px-3">Descrição</th>
                        <th className="py-2 px-3">Tipo</th>
                        <th className="py-2 px-3">Parcela</th>
                        <th className="py-2 px-3 text-right">Valor</th>
                        <th className="py-2 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800/50 text-xs">
                      {painelAtual.txs.map((tx) => {
                        const isCredito = tx.kind === 'credito_fatura'
                        const ehParcelaAnterior = isParcelaAnteriorCartao(tx)
                        const parcelaLabel =
                          tx.installment_total && tx.installment_total > 1
                            ? `${tx.installment_number ?? 1}/${tx.installment_total}`
                            : '—'

                        return (
                          <tr
                            key={tx.id}
                            className="hover:bg-gray-800/40 transition-colors group"
                          >
                            <td className="py-2.5 px-3 text-gray-400 tabular-nums whitespace-nowrap">
                              {formatarDataCurtaBR(tx.date)}
                              {ehParcelaAnterior && (
                                <span
                                  title="Parcela vinda de compra parcelada anterior (posicionada no início da fatura)"
                                  className="ml-1.5 text-[9px] font-medium text-sky-400 bg-sky-500/10 border border-sky-500/25 px-1 py-0.5 rounded"
                                >
                                  Parc.
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-white">
                              {tx.description}
                              {Number(tx.third_party_amount) > 0 && (
                                <span className="ml-2 text-[10px] text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded">
                                  Terceiro: {formatarMoedaBR(Number(tx.third_party_amount))}
                                </span>
                              )}
                              {Number(tx.provision_amount || 0) > 0 && (
                                <span className="ml-2 text-[10px] text-violet-300 bg-violet-500/15 border border-violet-500/25 px-1.5 py-0.5 rounded">
                                  Provisão{tx.provision_source_name ? ` • ${tx.provision_source_name}` : ''}:{' '}
                                  {formatarMoedaBR(Number(tx.provision_amount))}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-gray-300">
                              {isCredito
                                ? 'Crédito / Estorno'
                                : tx.category_id
                                ? mapaCategorias[tx.category_id] || 'Cartão / Fatura'
                                : 'Cartão / Fatura'}
                            </td>
                            <td className="py-2.5 px-3 text-gray-400 tabular-nums">
                              {parcelaLabel}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-semibold tabular-nums ${
                                isCredito ? 'text-emerald-400' : 'text-white'
                              }`}
                            >
                              {isCredito ? '- ' : ''}
                              {formatarMoedaBR(Number(tx.amount))}
                            </td>
                            <td className="py-2.5 px-2 text-right">
                              <button
                                type="button"
                                title="Mover para outra fatura"
                                onClick={() => {
                                  setCompraParaMoverFatura(tx)
                                  setMoverMes(mesSelecionado)
                                  setMoverAno(anoSelecionado)
                                }}
                                className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-blue-400 p-1 rounded transition-all cursor-pointer"
                              >
                                <CalendarClock className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* Painel Direito */}
            <div className="flex flex-col justify-between gap-3 h-full min-h-0">
              {/* Resumo da Fatura */}
              <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl flex-1 flex flex-col justify-between">
                <h3 className="text-xs font-semibold">
                  Resumo da fatura • {painelAtual.titulo}
                </h3>
                <div className="space-y-1.5 text-xs my-auto py-1">
                  <div className="flex justify-between py-1 border-b border-gray-800/40">
                    <span className="text-gray-400">Compras</span>
                    <span className="text-white font-medium tabular-nums">
                      {formatarMoedaBR(painelAtual.compras)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-gray-800/40">
                    <span className="text-gray-400">Adiantamentos / créditos</span>
                    <span className="text-emerald-400 font-medium tabular-nums">
                      {painelAtual.adiantamentos > 0 ? '- ' : ''}
                      {formatarMoedaBR(painelAtual.adiantamentos)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-gray-800/40 font-bold">
                    <span className="text-white">Fatura atual</span>
                    <span className="text-white tabular-nums">
                      {formatarMoedaBR(painelAtual.faturaAtual)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetalheAbatimentoModal('terceiros')}
                    title="Clique para ver o detalhamento de compras de terceiros nesta fatura"
                    className="w-full flex justify-between items-center py-1 border-b border-gray-800/40 hover:bg-gray-800/30 rounded px-1 -mx-1 transition-colors cursor-pointer text-left"
                  >
                    <span className="text-gray-400 underline decoration-dotted underline-offset-2">
                      A receber de terceiros
                    </span>
                    <span className="text-blue-400 font-medium tabular-nums">
                      {painelAtual.aReceberTerceiros > 0 ? '- ' : ''}
                      {formatarMoedaBR(painelAtual.aReceberTerceiros)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetalheAbatimentoModal('provisoes')}
                    title="Clique para ver o detalhamento de valores cobertos por provisões/reservas"
                    className="w-full flex justify-between items-center py-1 border-b border-gray-800/40 hover:bg-gray-800/30 rounded px-1 -mx-1 transition-colors cursor-pointer text-left"
                  >
                    <span className="text-gray-400 underline decoration-dotted underline-offset-2">
                      Coberto por provisões
                    </span>
                    <span className="text-violet-300 font-medium tabular-nums">
                      {painelAtual.cobertoPorProvisoes > 0 ? '- ' : ''}
                      {formatarMoedaBR(painelAtual.cobertoPorProvisoes)}
                    </span>
                  </button>
                  <div className="flex justify-between pt-1 font-bold">
                    <span className="text-white">Sua parte estimada</span>
                    <span className="text-white tabular-nums">
                      {formatarMoedaBR(painelAtual.suaParteEstimada)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Próximas Faturas */}
              <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl flex-1 flex flex-col justify-between">
                <h3 className="text-xs font-semibold">
                  Próximas faturas • {painelAtual.titulo}
                </h3>
                <div className="space-y-1.5 text-xs my-auto py-1">
                  {proximasFaturas.map((pf) => (
                    <button
                      key={pf.label}
                      type="button"
                      onClick={() => {
                        setMesSelecionado(pf.month0)
                        setAnoSelecionado(pf.year)
                      }}
                      className="w-full flex justify-between py-1 border-b border-gray-800/40 last:border-b-0 hover:text-blue-400 transition-colors cursor-pointer"
                    >
                      <span className="text-white">{pf.label}</span>
                      <span className="text-white font-medium tabular-nums">
                        {formatarMoedaBR(pf.valor)}
                      </span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => router.push('/orcamento')}
                  className="text-blue-400 hover:underline text-[11px] font-medium cursor-pointer text-left"
                >
                  Ver projeção no Orçamento →
                </button>
              </div>
            </div>
          </div>

          {/* Seção Inferior: Compras Parceladas Ativas no Mês Corrente / Selecionado */}
          <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl shrink-0">
            <h3 className="text-xs font-semibold mb-2.5">
              Compras parceladas ativas {estaNoMesCorrente ? 'no mês corrente' : `em ${MESES_PT[mesSelecionado]}/${anoSelecionado}`} • {painelAtual.titulo}
            </h3>

            {parceladasAtivas.length === 0 ? (
              <div className="bg-[#1f2937]/30 border border-dashed border-gray-800 rounded-xl py-4 text-center text-xs text-gray-500">
                Nenhuma compra parcelada ativa nesta fatura.
              </div>
            ) : (
              <div className="flex gap-3 overflow-x-auto [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                {parceladasAtivas.map((parc) => (
                  <div
                    key={parc.id}
                    className="min-w-[240px] max-w-[280px] bg-[#1f2937]/50 border border-gray-700/60 p-3.5 rounded-xl shadow-sm flex flex-col justify-between shrink-0"
                  >
                    <div>
                      <h4 className="text-xs font-semibold text-white mb-0.5 truncate">
                        {parc.descricao}
                      </h4>
                      <p className="text-xs text-gray-300 tabular-nums">{parc.info}</p>
                    </div>
                    <div className="mt-3 pt-2 border-t border-gray-700/40 flex justify-between items-center text-xs">
                      <span className="text-blue-400 font-medium">{parc.restantes}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Toast discreto */}
      {feedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-emerald-500/40 text-gray-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* MINI-MODAL 7: DETALHAMENTO DE TERCEIROS / PROVISÕES DA FATURA */}
      {detalheAbatimentoModal && (() => {
        const ehProvisao = detalheAbatimentoModal === 'provisoes'
        const itens = painelAtual.txs.filter((tx) =>
          tx.kind === 'despesa' &&
          (ehProvisao
            ? Number(tx.provision_amount || 0) > 0
            : Number(tx.third_party_amount || 0) > 0)
        )
        const agrupado: Record<string, number> = {}
        itens.forEach((tx) => {
          const chave = ehProvisao
            ? tx.provision_source_name ||
              (tx.provision_source_type === 'conta' ? 'Conta bancária' : 'Reserva / Provisão')
            : tx.third_party_name || 'Terceiro'
          const val = ehProvisao
            ? Number(tx.provision_amount || 0)
            : Number(tx.third_party_amount || 0)
          agrupado[chave] = Number(((agrupado[chave] || 0) + val).toFixed(2))
        })
        const gruposEntries = Object.entries(agrupado).sort((a, b) => b[1] - a[1])
        const totalModal = ehProvisao
          ? painelAtual.cobertoPorProvisoes
          : painelAtual.aReceberTerceiros

        return (
          <div
            onClick={() => setDetalheAbatimentoModal(null)}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-lg p-5 shadow-2xl flex flex-col max-h-[82vh]"
            >
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h2 className="text-base font-bold text-white">
                    {ehProvisao ? 'Coberto por provisões' : 'A receber de terceiros'} •{' '}
                    {painelAtual.titulo}
                  </h2>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {MESES_PT[mesSelecionado]} de {anoSelecionado} • Total abatido:{' '}
                    <strong className={ehProvisao ? 'text-violet-300' : 'text-blue-400'}>
                      {formatarMoedaBR(totalModal)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetalheAbatimentoModal(null)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {gruposEntries.length > 0 && (
                <div className="mb-3 bg-[#0b0f19] border border-gray-800 rounded-2xl p-3 space-y-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 block">
                    {ehProvisao ? 'Total a transferir por origem' : 'Total a receber por pessoa'}
                  </span>
                  <div className="space-y-1">
                    {gruposEntries.map(([nome, soma]) => (
                      <div key={nome} className="flex justify-between items-center text-xs">
                        <span className="text-gray-200 font-medium">{nome}</span>
                        <span
                          className={`font-semibold tabular-nums ${
                            ehProvisao ? 'text-violet-300' : 'text-blue-400'
                          }`}
                        >
                          {formatarMoedaBR(soma)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                {itens.length === 0 ? (
                  <p className="text-xs text-gray-500 py-8 text-center">
                    {ehProvisao
                      ? 'Nenhuma compra marcada como coberta por provisão nesta fatura.'
                      : 'Nenhuma compra compartilhada com terceiros nesta fatura.'}
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#111827] border-b border-gray-800 text-[10px] uppercase tracking-wider text-gray-500">
                      <tr>
                        <th className="py-2 pr-2">Data</th>
                        <th className="py-2 px-2">Descrição</th>
                        <th className="py-2 px-2">{ehProvisao ? 'Origem' : 'Pessoa'}</th>
                        <th className="py-2 pl-2 text-right">Abatido</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800/50">
                      {itens.map((tx) => {
                        const valAbatido = ehProvisao
                          ? Number(tx.provision_amount || 0)
                          : Number(tx.third_party_amount || 0)
                        const origemLabel = ehProvisao
                          ? tx.provision_source_name ||
                            (tx.provision_source_type === 'conta' ? 'Conta' : 'Reserva')
                          : tx.third_party_name || 'Terceiro'
                        const parc =
                          tx.installment_total && tx.installment_total > 1
                            ? ` (${tx.installment_number ?? 1}/${tx.installment_total})`
                            : ''
                        return (
                          <tr key={tx.id} className="hover:bg-gray-800/30">
                            <td className="py-2 pr-2 text-gray-400 tabular-nums">
                              {formatarDataCurtaBR(tx.date)}
                            </td>
                            <td className="py-2 px-2 text-white font-medium">
                              {tx.description}
                              {parc}
                            </td>
                            <td className="py-2 px-2 text-gray-300">{origemLabel}</td>
                            <td
                              className={`py-2 pl-2 text-right font-semibold tabular-nums ${
                                ehProvisao ? 'text-violet-300' : 'text-blue-400'
                              }`}
                            >
                              {formatarMoedaBR(valAbatido)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="mt-3 pt-2.5 border-t border-gray-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => setDetalheAbatimentoModal(null)}
                  className="px-4 py-1.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-xs font-medium text-gray-200 cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* MODAL 1: NOVO CARTÃO */}
      {isModalNovoCartaoOpen && (
        <div
          onClick={() => setIsModalNovoCartaoOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-center mb-5">
              <h2 className="text-lg font-bold text-white">Novo cartão de crédito</h2>
              <button
                type="button"
                onClick={() => setIsModalNovoCartaoOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {contasBancarias.length === 0 ? (
              <div className="space-y-4">
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-200 leading-relaxed">
                  <p className="font-semibold text-amber-300 mb-1">
                    Cadastre uma conta bancária primeiro
                  </p>
                  <p>
                    Um cartão de crédito precisa estar vinculado a uma conta bancária (corrente, poupança ou investimentos) — não pode ser vinculado a Dinheiro/Carteira.
                  </p>
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setIsModalNovoCartaoOpen(false)}
                    className="flex-1 bg-gray-800 hover:bg-gray-700 text-white py-2.5 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    onClick={() => router.push('/contas')}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-2.5 rounded-xl text-xs font-medium cursor-pointer"
                  >
                    Ir para Contas →
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCriarCartao} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Nome do cartão
                  </label>
                  <input
                    type="text"
                    required
                    value={nomeCartao}
                    onChange={(e) => setNomeCartao(e.target.value)}
                    placeholder="Ex: C6, Nubank, Santander..."
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Limite total (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={limiteCartao}
                    onChange={(e) => setLimiteCartao(e.target.value)}
                    placeholder="5000,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Dia Fechamento
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      required
                      value={fechamentoCartao}
                      onChange={(e) => setFechamentoCartao(e.target.value)}
                      className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500 text-center"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                      Dia Vencimento
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      required
                      value={vencimentoCartao}
                      onChange={(e) => setVencimentoCartao(e.target.value)}
                      className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500 text-center"
                    />
                  </div>
                </div>

                <div className="relative" ref={contaVinculadaRef}>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Vincular à conta bancária
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsContaVinculadaOpen((prev) => !prev)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600 transition-colors"
                  >
                    <span>{contaVinculadaObj?.name || 'Selecione um banco'}</span>
                    <ChevronDown className="w-4 h-4 text-gray-400" />
                  </button>

                  {isContaVinculadaOpen && (
                    <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30 overflow-hidden">
                      {contasBancarias.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setContaVinculadaId(c.id)
                            setIsContaVinculadaOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                            contaVinculadaId === c.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] text-gray-400 mt-1">
                    Conta bancária padrão para o pagamento da fatura (Dinheiro/Carteira não aparece aqui).
                  </p>
                </div>

                <div className="flex gap-3 pt-4 border-t border-gray-800">
                  <button
                    type="button"
                    onClick={() => setIsModalNovoCartaoOpen(false)}
                    className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={salvando}
                    className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-sm transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
                  >
                    {salvando ? 'Salvando...' : 'Salvar cartão'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL 2: PAGAR FATURA */}
      {isModalPagarOpen && cartaoAtivoInfo && (
        <div
          onClick={() => setIsModalPagarOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">
                  {cartaoAtivoInfo.resumo.ehAntesDoFechamento
                    ? 'Adiantar fatura'
                    : 'Pagar fatura'}{' '}
                  • {cartaoAtivoInfo.card.name}
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {MESES_PT[mesSelecionado]}/{anoSelecionado} •{' '}
                  {cartaoAtivoInfo.resumo.ehAntesDoFechamento
                    ? 'Abate em Adiantamentos / créditos na fatura aberta • Restante: '
                    : 'Restante a pagar: '}
                  {formatarMoedaBR(cartaoAtivoInfo.resumo.saldoAPagar)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalPagarOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmarPagamentoFatura} className="space-y-4">
              <div className="relative" ref={contaPagamentoRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Conta bancária de pagamento
                </label>
                <button
                  type="button"
                  onClick={() => setIsContaPagamentoOpen((prev) => !prev)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer"
                >
                  <span>
                    {contaPagamentoObj
                      ? `${contaPagamentoObj.name} (${formatarMoedaBR(saldoContaPagamento)})`
                      : 'Selecione uma conta'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>

                {isContaPagamentoOpen && (
                  <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                    {contas.map((c) => {
                      const s = calcularSaldoRealConta(c, transacoes)
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setPagarContaId(c.id)
                            setIsContaPagamentoOpen(false)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs flex justify-between cursor-pointer ${
                            pagarContaId === c.id
                              ? 'bg-blue-600/25 text-blue-400 font-medium'
                              : 'text-gray-200 hover:bg-gray-700'
                          }`}
                        >
                          <span>{c.name}</span>
                          <span className="text-gray-400 tabular-nums">
                            {formatarMoedaBR(s)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Valor pago (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={pagarValor}
                    onChange={(e) => setPagarValor(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Data do pagamento
                  </label>
                  <input
                    type="date"
                    required
                    value={pagarData}
                    onChange={(e) => setPagarData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              {saldoFicaraNegativo && contaPagamentoObj && (
                <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-3.5 text-xs text-amber-200 flex gap-2.5 items-start">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-amber-300">
                      Saldo insuficiente na conta {contaPagamentoObj.name}
                    </p>
                    <p className="text-[11px] text-amber-200/90 leading-relaxed">
                      O saldo ficará negativo em{' '}
                      <strong>{formatarMoedaBR(saldoContaPagamento - valorPagarNum)}</strong>. Verifique valores a receber de terceiros ou transferências ainda não registradas — você pode confirmar mesmo assim e ajustar depois.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalPagarOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className={`flex-1 font-medium py-2.5 rounded-xl text-xs text-white transition-colors cursor-pointer disabled:opacity-60 ${
                    saldoFicaraNegativo
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  {salvando
                    ? 'Processando...'
                    : saldoFicaraNegativo
                    ? 'Confirmar mesmo assim'
                    : 'Confirmar pagamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: CRÉDITO / ESTORNO */}
      {isModalCreditoOpen && cartaoAtivoInfo && (
        <div
          onClick={() => setIsModalCreditoOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-lg font-bold text-white">Crédito / Estorno na fatura</h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {cartaoAtivoInfo.card.name} • {MESES_PT[mesSelecionado]}/{anoSelecionado}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalCreditoOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmarCreditoFatura} className="space-y-4">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  required
                  value={creditoDescricao}
                  onChange={(e) => setCreditoDescricao(e.target.value)}
                  placeholder="Ex: Estorno loja, Cashback, Adiantamento..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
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
                    value={creditoValor}
                    onChange={(e) => setCreditoValor(e.target.value)}
                    placeholder="100,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={creditoData}
                    onChange={(e) => setCreditoData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalCreditoOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Lançar crédito'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: MOVER COMPRA DE FATURA */}
      {compraParaMoverFatura && (
        <div
          onClick={() => setCompraParaMoverFatura(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-sm p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-base font-bold text-white">Alterar fatura do lançamento</h2>
                <p className="text-xs text-gray-400 mt-0.5">{compraParaMoverFatura.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setCompraParaMoverFatura(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleMoverCompraDeFatura} className="space-y-4">
              <div className="flex justify-center">
                <SeletorMesAno
                  mes={moverMes}
                  ano={moverAno}
                  onChange={(m, a) => {
                    setMoverMes(m)
                    setMoverAno(a)
                  }}
                />
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setCompraParaMoverFatura(null)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2 rounded-xl text-xs cursor-pointer"
                >
                  {salvando ? 'Movendo...' : 'Mover fatura'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: ARQUIVAR / EXCLUIR CARTÃO */}
      {cartaoParaRemover && (
        <div
          onClick={() => setCartaoParaRemover(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-sm p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-3">
              <h2 className="text-base font-bold text-white">
                {cartaoParaRemover.temVinculos ? 'Arquivar cartão' : 'Remover cartão'}
              </h2>
              <button
                type="button"
                onClick={() => setCartaoParaRemover(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-300 leading-relaxed mb-5">
              {cartaoParaRemover.temVinculos ? (
                <>
                  O cartão <strong className="text-white">{cartaoParaRemover.cartao.name}</strong> possui{' '}
                  {cartaoParaRemover.qtdVinculos} lançamento(s). Ele será{' '}
                  <strong className="text-amber-400">arquivado</strong> para preservar todo o histórico de faturas passadas.
                </>
              ) : (
                <>
                  O cartão <strong className="text-white">{cartaoParaRemover.cartao.name}</strong> não possui lançamentos. Você pode excluí-lo definitivamente ou apenas arquivá-lo.
                </>
              )}
            </p>

            <div className="flex flex-col gap-2">
              {!cartaoParaRemover.temVinculos && (
                <button
                  type="button"
                  disabled={salvando}
                  onClick={() => handleConfirmarRemocaoCartao('excluir')}
                  className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Excluir definitivamente
                </button>
              )}

              <button
                type="button"
                disabled={salvando}
                onClick={() => handleConfirmarRemocaoCartao('arquivar')}
                className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" /> Arquivar cartão
              </button>

              <button
                type="button"
                onClick={() => setCartaoParaRemover(null)}
                className="w-full bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium py-2 rounded-xl text-xs cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: EDITAR CARTÃO */}
      {cartaoParaEditar && (
        <div
          onClick={() => setCartaoParaEditar(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-blue-400" />
                  Editar cartão
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Alterações de fechamento/vencimento valem a partir deste mês em diante, preservando faturas passadas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCartaoParaEditar(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarEdicaoCartao} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome do cartão
                </label>
                <input
                  type="text"
                  required
                  value={editCardNome}
                  onChange={(e) => setEditCardNome(e.target.value)}
                  placeholder="Ex: Nubank, C6, Mercado Pago"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Limite total (R$)
                </label>
                <input
                  type="text"
                  required
                  value={editCardLimite}
                  onChange={(e) => setEditCardLimite(e.target.value)}
                  placeholder="3.500,00"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Dia de fechamento
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={editCardFechamento}
                    onChange={(e) => setEditCardFechamento(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Dia de vencimento
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={editCardVencimento}
                    onChange={(e) => setEditCardVencimento(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="relative" ref={editContaRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Conta vinculada para pagamento
                </label>
                <button
                  type="button"
                  onClick={() => setIsEditContaOpen((v) => !v)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600"
                >
                  <span>
                    {contasBancarias.find((c) => c.id === editCardContaId)?.name ||
                      'Selecione a conta'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>

                {isEditContaOpen && (
                  <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                    {contasBancarias.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setEditCardContaId(c.id)
                          setIsEditContaOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                          editCardContaId === c.id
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
                  onClick={() => setCartaoParaEditar(null)}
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
    </div>
  )
}
