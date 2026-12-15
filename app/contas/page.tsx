'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Sidebar from '@/app/components/Sidebar'
import SeletorMesAno, { MESES_PT } from '@/app/components/SeletorMesAno'
import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  ACCOUNT_TYPE_LABELS,
  AccountType,
  DbAccount,
  DbCardInvoice,
  DbCreditCard,
  DbTransaction,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  getImpactoTransacaoNaConta,
  getUltimoDiaMesISO,
  isStatusEfetivado,
  normalizarMoeda,
  parseValorBR,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  ChevronDown,
  Edit3,
  MoreVertical,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'

const CORES_SIGLA = [
  'bg-blue-600/20 text-blue-400',
  'bg-purple-600/20 text-purple-400',
  'bg-emerald-600/20 text-emerald-400',
  'bg-red-600/20 text-red-400',
  'bg-amber-600/20 text-amber-400',
  'bg-cyan-600/20 text-cyan-400',
]

function getCorSigla(index: number, tipo: AccountType): string {
  if (tipo === 'especie') return 'bg-emerald-600/20 text-emerald-400'
  return CORES_SIGLA[index % CORES_SIGLA.length]
}

function getLabelTipoTransacao(tx: DbTransaction): string {
  switch (tx.kind) {
    case 'receita':
      return 'Receita'
    case 'despesa':
      return 'Despesa'
    case 'transferencia':
      return 'Transferência'
    case 'pagamento_fatura':
      return tx.notes === 'adiantamento' ? 'Adiantamento fatura' : 'Pagamento fatura'
    case 'ajuste_saldo':
      return 'Ajuste de saldo'
    case 'aporte_reserva':
      return 'Aporte reserva'
    case 'resgate_reserva':
      return 'Resgate reserva'
    case 'investimento':
      return 'Investimento'
    case 'reembolso_terceiro':
      return 'Reembolso'
    default:
      return tx.kind
  }
}

function getLabelStatus(status: DbTransaction['status']): { label: string; colorClass: string } {
  switch (status) {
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

const OPCOES_TIPO_CONTA: { value: AccountType; label: string }[] = [
  { value: 'corrente', label: 'Conta corrente' },
  { value: 'poupanca', label: 'Poupança' },
  { value: 'especie', label: 'Espécie' },
  { value: 'investimento', label: 'Investimentos' },
  { value: 'outro', label: 'Outro' },
]

export default function ContasPage() {
  const router = useRouter()

  // Data atual e período do Saldo Projetado inicializados no cliente (evita erro unstable new Date())
  const [hojeIso, setHojeIso] = useState('')
  const [mesProjetado, setMesProjetado] = useState(0) // 0..11
  const [anoProjetado, setAnoProjetado] = useState(2026)

  const [loading, setLoading] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])

  // Filtros
  const [contaSelecionadaId, setContaSelecionadaId] = useState<string>('todas')
  const [buscaMovimentacao, setBuscaMovimentacao] = useState('')
  const [periodoMovimentacoes, setPeriodoMovimentacoes] = useState<
    'Últimos 30 dias' | 'Últimos 60 dias' | 'Últimos 90 dias' | 'Todos'
  >('Últimos 30 dias')

  // Dropdowns customizados
  const [isFiltroContaOpen, setIsFiltroContaOpen] = useState(false)
  const [isPeriodoOpen, setIsPeriodoOpen] = useState(false)
  const [isConfigSomaOpen, setIsConfigSomaOpen] = useState(false)
  const [isMenuOpcoesOpen, setIsMenuOpcoesOpen] = useState<string | null>(null)
  const [isTipoContaOpen, setIsTipoContaOpen] = useState(false)

  // Modais
  const [isModalNovaContaOpen, setIsModalNovaContaOpen] = useState(false)
  const [contaParaAjustar, setContaParaAjustar] = useState<DbAccount | null>(null)
  const [contaParaEditar, setContaParaEditar] = useState<DbAccount | null>(null)
  const [contaParaRemover, setContaParaRemover] = useState<{
    conta: DbAccount
    temVinculos: boolean
    motivoVinculo: string
  } | null>(null)

  // Campos Modal Nova Conta
  const [nomeConta, setNomeConta] = useState('')
  const [saldoInicial, setSaldoInicial] = useState('')
  const [tipoConta, setTipoConta] = useState<AccountType>('corrente')
  const [descricaoConta, setDescricaoConta] = useState('')

  // Campos Modal Editar Conta
  const [editNomeConta, setEditNomeConta] = useState('')
  const [editTipoConta, setEditTipoConta] = useState<AccountType>('corrente')
  const [editDescricaoConta, setEditDescricaoConta] = useState('')
  const [editIncluirTotal, setEditIncluirTotal] = useState(true)
  const [isEditTipoOpen, setIsEditTipoOpen] = useState(false)

  // Campos Modal Ajustar Saldo
  const [novoSaldo, setNovoSaldo] = useState('')
  const [motivoAjuste, setMotivoAjuste] = useState('')

  const somaRef = useRef<HTMLDivElement>(null)
  const filtroContaRef = useRef<HTMLDivElement>(null)
  const periodoRef = useRef<HTMLDivElement>(null)
  const menuOpcoesRef = useRef<HTMLDivElement>(null)
  const tipoContaRef = useRef<HTMLDivElement>(null)
  const editTipoRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const agora = new Date()
      setHojeIso(getHojeISO())
      setMesProjetado(agora.getMonth())
      setAnoProjetado(agora.getFullYear())
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (somaRef.current && !somaRef.current.contains(target)) {
        setIsConfigSomaOpen(false)
      }
      if (filtroContaRef.current && !filtroContaRef.current.contains(target)) {
        setIsFiltroContaOpen(false)
      }
      if (periodoRef.current && !periodoRef.current.contains(target)) {
        setIsPeriodoOpen(false)
      }
      if (menuOpcoesRef.current && !menuOpcoesRef.current.contains(target)) {
        setIsMenuOpcoesOpen(null)
      }
      if (tipoContaRef.current && !tipoContaRef.current.contains(target)) {
        setIsTipoContaOpen(false)
      }
      if (editTipoRef.current && !editTipoRef.current.contains(target)) {
        setIsEditTipoOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const mostrarFeedback = (msg: string) => {
    setFeedbackToast(msg)
    window.setTimeout(() => {
      setFeedbackToast((curr) => (curr === msg ? null : curr))
    }, 3200)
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

    const [resContas, resCartoes, resFaturas, resTx] = await Promise.all([
      supabase
        .from('accounts')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase.from('credit_cards').select('*').eq('is_archived', false),
      supabase.from('card_invoices').select('*'),
      fetchAllTransactions(supabase, {
        orderBy: [
          { column: 'date', ascending: false },
          { column: 'created_at', ascending: false },
        ],
      }),
    ])

    if (resContas.error) setErroGeral('Erro ao carregar contas: ' + resContas.error.message)
    else setContas((resContas.data as DbAccount[]) ?? [])

    if (!resCartoes.error) setCartoes((resCartoes.data as DbCreditCard[]) ?? [])
    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])

    if (resTx.error) setErroGeral('Erro ao carregar movimentações: ' + resTx.error.message)
    else setTransacoes((resTx.data as DbTransaction[]) ?? [])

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

  const contasComSaldo = useMemo(() => {
    return contas.map((conta, idx) => {
      const saldoReal = calcularSaldoRealConta(conta, transacoes)
      return {
        ...conta,
        saldoReal,
        sigla: conta.name.trim().charAt(0).toUpperCase() || 'C',
        corSigla: getCorSigla(idx, conta.account_type),
      }
    })
  }, [contas, transacoes])

  const mapaNomeContas = useMemo(() => {
    const map: Record<string, string> = {}
    contas.forEach((c) => {
      map[c.id] = c.name
    })
    return map
  }, [contas])

  const contaSelecionadaObj = useMemo(
    () =>
      contaSelecionadaId === 'todas'
        ? null
        : contasComSaldo.find((c) => c.id === contaSelecionadaId) ?? null,
    [contaSelecionadaId, contasComSaldo]
  )

  // Saldo Real: mostra a conta selecionada (quando clicada) OU a soma das contas em include_in_total
  const saldoTotalReal = useMemo(() => {
    if (contaSelecionadaObj) return normalizarMoeda(contaSelecionadaObj.saldoReal)
    return normalizarMoeda(
      contasComSaldo
        .filter((c) => c.include_in_total)
        .reduce((acc, c) => acc + c.saldoReal, 0)
    )
  }, [contasComSaldo, contaSelecionadaObj])

  /**
   * Saldo Projetado CUMULATIVO até o fim do mês selecionado (anoProjetado, mesProjetado):
   * - Se uma conta específica está selecionada: projeta APENAS aquela conta (e faturas vinculadas a ela).
   * - Se "Todas as contas": projeta a soma de todas as contas marcadas em `include_in_total`.
   */
  const saldoProjetadoCumulativo = useMemo(() => {
    const ultimoDiaMesIso = getUltimoDiaMesISO(anoProjetado, mesProjetado + 1)
    const contasIncluidasSet = new Set(
      contaSelecionadaObj
        ? [contaSelecionadaObj.id]
        : contas.filter((c) => c.include_in_total).map((c) => c.id)
    )

    let projetado = saldoTotalReal

    // 1. Pendentes em conta até o fim do mês selecionado
    transacoes.forEach((tx) => {
      if (isStatusEfetivado(tx.status)) return
      if (tx.date > ultimoDiaMesIso) return
      if (tx.kind === 'reembolso_terceiro') return // já descontado na "Sua parte estimada" da fatura
      if (tx.payment_method === 'credito' && tx.kind === 'despesa') return

      contasIncluidasSet.forEach((accId) => {
        projetado += getImpactoTransacaoNaConta(tx, accId)
      })
    })

    // 2. Sua parte estimada das faturas não pagas vencendo até o fim do mês selecionado
    const mapaFaturasPorId: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      mapaFaturasPorId[f.id] = f
    })

    const mapaCartoes: Record<string, DbCreditCard> = {}
    cartoes.forEach((c) => {
      mapaCartoes[c.id] = c
    })

    // Agrupa compras e créditos por (cardId + ano + mes)
    const faturasAgrupadas: Record<
      string,
      {
        card: DbCreditCard
        year: number
        month: number
        compras: number
        creditos: number
        terceiros: number
      }
    > = {}

    transacoes.forEach((tx) => {
      if (!tx.card_id) return
      if (tx.kind !== 'despesa' && tx.kind !== 'credito_fatura') return
      const card = mapaCartoes[tx.card_id]
      if (!card || !contasIncluidasSet.has(card.linked_account_id)) return

      const periodo =
        tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
          ? {
              year: mapaFaturasPorId[tx.invoice_id].reference_year,
              month: mapaFaturasPorId[tx.invoice_id].reference_month,
            }
          : calcularPeriodoFatura(tx.date, card.closing_day)

      const chave = `${card.id}|${periodo.year}|${periodo.month}`
      if (!faturasAgrupadas[chave]) {
        faturasAgrupadas[chave] = {
          card,
          year: periodo.year,
          month: periodo.month,
          compras: 0,
          creditos: 0,
          terceiros: 0,
        }
      }

      if (tx.kind === 'despesa') {
        faturasAgrupadas[chave].compras += Number(tx.amount)
        faturasAgrupadas[chave].terceiros += Number(tx.third_party_amount || 0)
      } else {
        faturasAgrupadas[chave].creditos += Number(tx.amount)
      }
    })

    Object.values(faturasAgrupadas).forEach((grupo) => {
      const datas = getDatasFatura(
        grupo.year,
        grupo.month,
        grupo.card.closing_day,
        grupo.card.due_day
      )
      if (datas.vencimentoIso > ultimoDiaMesIso) return

      const invDb = faturas.find(
        (f) =>
          f.card_id === grupo.card.id &&
          f.reference_year === grupo.year &&
          f.reference_month === grupo.month
      )

      // Soma pagamentos e adiantamentos reais direto de transactions (sem depender de paid_amount stale)
      const jaPagoReal = transacoes
        .filter((tx) => {
          if (tx.kind !== 'pagamento_fatura' || tx.card_id !== grupo.card.id) return false
          if (tx.invoice_id && invDb && tx.invoice_id === invDb.id) return true
          if (tx.invoice_id && mapaFaturasPorId[tx.invoice_id]) {
            const inv = mapaFaturasPorId[tx.invoice_id]
            return inv.reference_year === grupo.year && inv.reference_month === grupo.month
          }
          return false
        })
        .reduce((acc, tx) => acc + Number(tx.amount), 0)

      const faturaTotal = Math.max(0, grupo.compras - grupo.creditos)
      const suaParteEstimada = Math.max(0, faturaTotal - grupo.terceiros)
      const restanteSuaParte = Math.max(0, suaParteEstimada - jaPagoReal)

      projetado -= restanteSuaParte
    })

    return normalizarMoeda(projetado)
  }, [
    anoProjetado,
    mesProjetado,
    contas,
    cartoes,
    faturas,
    transacoes,
    saldoTotalReal,
    contaSelecionadaObj,
  ])

  const movimentacoesFiltradas = useMemo(() => {
    const diasLimite =
      periodoMovimentacoes === 'Últimos 30 dias'
        ? 30
        : periodoMovimentacoes === 'Últimos 60 dias'
        ? 60
        : periodoMovimentacoes === 'Últimos 90 dias'
        ? 90
        : null

    let refTime: number | null = null
    if (hojeIso && diasLimite !== null) {
      const [a, m, d] = hojeIso.split('-').map(Number)
      refTime = new Date(a, m - 1, d).getTime()
    }

    const termo = buscaMovimentacao.trim().toLowerCase()

    return transacoes.filter((tx) => {
      if (!tx.account_id && !tx.destination_account_id) return false
      if (tx.payment_method === 'credito' && tx.kind === 'despesa') return false

      if (contaSelecionadaId !== 'todas') {
        if (
          tx.account_id !== contaSelecionadaId &&
          tx.destination_account_id !== contaSelecionadaId
        ) {
          return false
        }
      }

      if (diasLimite !== null && refTime !== null) {
        const [ano, mes, dia] = tx.date.split('-').map(Number)
        const dataTx = new Date(ano, mes - 1, dia)
        const diffDias = (refTime - dataTx.getTime()) / (1000 * 60 * 60 * 24)
        // Bloqueia lançamentos futuros (diffDias < 0) e mais antigos que o limite (diffDias > diasLimite)
        if (diffDias < 0 || diffDias > diasLimite) return false
      }

      if (termo) {
        const nomeOrig = tx.account_id ? mapaNomeContas[tx.account_id] || '' : ''
        const nomeDest = tx.destination_account_id
          ? mapaNomeContas[tx.destination_account_id] || ''
          : ''
        const texto = `${tx.description} ${nomeOrig} ${nomeDest} ${getLabelTipoTransacao(tx)}`.toLowerCase()
        if (!texto.includes(termo)) return false
      }

      return true
    })
  }, [
    transacoes,
    contaSelecionadaId,
    periodoMovimentacoes,
    buscaMovimentacao,
    mapaNomeContas,
    hojeIso,
  ])

  const handleToggleIncluirNaSoma = async (conta: DbAccount, incluir: boolean) => {
    setContas((prev) =>
      prev.map((c) => (c.id === conta.id ? { ...c, include_in_total: incluir } : c))
    )
    if (!supabase) return
    const { error } = await supabase
      .from('accounts')
      .update({ include_in_total: incluir })
      .eq('id', conta.id)

    if (error) {
      setErroGeral('Não foi possível salvar a preferência de soma: ' + error.message)
      carregarDados()
    }
  }

  const abrirModalEditarConta = (conta: DbAccount) => {
    setIsMenuOpcoesOpen(null)
    setContaParaEditar(conta)
    setEditNomeConta(conta.name)
    setEditTipoConta(conta.account_type)
    setEditDescricaoConta(conta.description || '')
    setEditIncluirTotal(conta.include_in_total)
    setIsEditTipoOpen(false)
  }

  const handleSalvarEdicaoConta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !contaParaEditar || !editNomeConta.trim()) return

    if (
      editTipoConta === 'especie' &&
      cartoes.some((c) => c.linked_account_id === contaParaEditar.id)
    ) {
      setErroGeral(
        'Não é possível mudar para "Espécie" pois há cartão de crédito vinculado a esta conta.'
      )
      return
    }

    setSalvando(true)
    const { error } = await supabase
      .from('accounts')
      .update({
        name: editNomeConta.trim(),
        account_type: editTipoConta,
        description: editDescricaoConta.trim() || null,
        include_in_total: editIncluirTotal,
      })
      .eq('id', contaParaEditar.id)

    setSalvando(false)
    if (error) {
      setErroGeral('Erro ao atualizar conta: ' + error.message)
      return
    }

    setContaParaEditar(null)
    mostrarFeedback(`Conta "${editNomeConta.trim()}" atualizada com sucesso!`)
    await carregarDados()
  }

  const handleCriarConta = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !nomeConta.trim()) return

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()

    if (!session) {
      setSalvando(false)
      return
    }

    const saldoIniNum = parseValorBR(saldoInicial)
    const { error } = await supabase.from('accounts').insert({
      user_id: session.user.id,
      name: nomeConta.trim(),
      account_type: tipoConta,
      description: descricaoConta.trim() || null,
      initial_balance: saldoIniNum,
      include_in_total: true,
    })

    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao criar conta: ' + error.message)
      return
    }

    setNomeConta('')
    setSaldoInicial('')
    setTipoConta('corrente')
    setDescricaoConta('')
    setIsModalNovaContaOpen(false)
    mostrarFeedback('Conta criada e salva no banco com sucesso!')
    await carregarDados()
  }

  const handleConfirmarAjusteSaldo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !contaParaAjustar) return

    const saldoAtual = calcularSaldoRealConta(contaParaAjustar, transacoes)
    const saldoDesejado = parseValorBR(novoSaldo)
    const diferenca = Number((saldoDesejado - saldoAtual).toFixed(2))

    if (Math.abs(diferenca) < 0.01) {
      setContaParaAjustar(null)
      mostrarFeedback('O saldo informado já é igual ao saldo atual da conta.')
      return
    }

    setSalvando(true)
    const {
      data: { session },
    } = await supabase.auth.getSession()

    if (!session) {
      setSalvando(false)
      return
    }

    const hoje = getHojeISO()
    const ehCredito = diferenca > 0

    const { error } = await supabase.from('transactions').insert({
      user_id: session.user.id,
      kind: 'ajuste_saldo',
      description: motivoAjuste.trim() || 'Ajuste de saldo',
      amount: Math.abs(diferenca),
      date: hoje,
      paid_date: hoje,
      status: ehCredito ? 'recebido' : 'pago',
      payment_method: 'transferencia',
      account_id: contaParaAjustar.id,
      show_in_planning: false,
      notes: ehCredito ? 'credito' : 'debito',
    })

    setSalvando(false)

    if (error) {
      setErroGeral('Erro ao registrar ajuste de saldo: ' + error.message)
      return
    }

    setContaParaAjustar(null)
    setNovoSaldo('')
    setMotivoAjuste('')
    mostrarFeedback('Saldo ajustado e movimentação de ajuste registrada!')
    await carregarDados()
  }

  const iniciarRemocaoConta = async (conta: DbAccount) => {
    setIsMenuOpcoesOpen(null)
    if (!supabase) return

    const [resTxCount, resCardsCount, resReservesCount] = await Promise.all([
      supabase
        .from('transactions')
        .select('id', { count: 'exact', head: true })
        .or(`account_id.eq.${conta.id},destination_account_id.eq.${conta.id}`),
      supabase
        .from('credit_cards')
        .select('id', { count: 'exact', head: true })
        .eq('linked_account_id', conta.id),
      supabase
        .from('reserves')
        .select('id', { count: 'exact', head: true })
        .eq('linked_account_id', conta.id),
    ])

    const qtdTx = resTxCount.count ?? 0
    const qtdCards = resCardsCount.count ?? 0
    const qtdReserves = resReservesCount.count ?? 0
    const temVinculos = qtdTx > 0 || qtdCards > 0 || qtdReserves > 0

    const motivos: string[] = []
    if (qtdTx > 0) motivos.push(`${qtdTx} movimentação(ões)`)
    if (qtdCards > 0) motivos.push(`${qtdCards} cartão(ões) vinculado(s)`)
    if (qtdReserves > 0) motivos.push(`${qtdReserves} reserva(s) vinculada(s)`)

    setContaParaRemover({
      conta,
      temVinculos,
      motivoVinculo: motivos.join(', '),
    })
  }

  const handleConfirmarRemocaoConta = async (acao: 'arquivar' | 'excluir') => {
    if (!supabase || !contaParaRemover) return
    setSalvando(true)

    const { conta } = contaParaRemover
    const { error } =
      acao === 'excluir'
        ? await supabase.from('accounts').delete().eq('id', conta.id)
        : await supabase.from('accounts').update({ is_archived: true }).eq('id', conta.id)

    setSalvando(false)

    if (error) {
      setErroGeral(`Erro ao ${acao} conta: ` + error.message)
      return
    }

    if (contaSelecionadaId === conta.id) {
      setContaSelecionadaId('todas')
    }
    setContaParaRemover(null)
    mostrarFeedback(
      acao === 'excluir'
        ? `Conta "${conta.name}" excluída definitivamente.`
        : `Conta "${conta.name}" arquivada (histórico preservado).`
    )
    await carregarDados()
  }

  const labelContaFiltro =
    contaSelecionadaId === 'todas'
      ? 'Todas as contas'
      : mapaNomeContas[contaSelecionadaId] || 'Todas as contas'

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      {/* Sidebar */}
      <Sidebar />

      {/* Conteúdo Principal */}
      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full">
          {/* Cabeçalho com Seletor de Mês/Ano para o Saldo Projetado */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 mb-3 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Contas</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Acompanhe onde seu dinheiro está e como cada saldo evolui.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SeletorMesAno
                mes={mesProjetado}
                ano={anoProjetado}
                onChange={(m, a) => {
                  setMesProjetado(m)
                  setAnoProjetado(a)
                }}
              />

              <button
                type="button"
                onClick={() => {
                  setNomeConta('')
                  setSaldoInicial('')
                  setTipoConta('corrente')
                  setDescricaoConta('')
                  setIsModalNovaContaOpen(true)
                }}
                className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Nova conta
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

          {/* Cards Superiores */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 mb-4 shrink-0">
            {/* Saldo Total: SEMPRE saldo real atual */}
            <div
              className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl relative shadow-sm"
              ref={somaRef}
            >
              <div className="flex justify-between items-start">
                <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                  {contaSelecionadaObj
                    ? `Saldo real • ${contaSelecionadaObj.name}`
                    : 'Saldo total em contas'}
                </span>
                {!contaSelecionadaObj && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsConfigSomaOpen(!isConfigSomaOpen)}
                      className="text-gray-500 hover:text-white p-1 rounded-lg transition-colors cursor-pointer"
                      aria-label="Configurar contas somadas"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>

                    {isConfigSomaOpen && (
                      <div className="absolute right-0 mt-2 w-56 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-3 z-30">
                        <p className="text-[11px] font-semibold text-gray-300 mb-2">
                          Contas consideradas para soma:
                        </p>
                        <div className="space-y-2 text-xs">
                          {contas.map((c) => (
                            <label
                              key={c.id}
                              className="flex items-center gap-2 text-gray-300 cursor-pointer hover:text-white"
                            >
                              <input
                                type="checkbox"
                                checked={c.include_in_total}
                                onChange={(e) => handleToggleIncluirNaSoma(c, e.target.checked)}
                                className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-0 cursor-pointer"
                              />
                              <span className="truncate">{c.name}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <h3
                className={`text-lg font-bold mt-1 tabular-nums ${
                  saldoTotalReal < 0
                    ? 'text-red-400'
                    : saldoTotalReal === 0
                      ? 'text-white'
                      : 'text-emerald-400'
                }`}
              >
                {formatarMoedaBR(saldoTotalReal)}
              </h3>
              <span className="text-[10px] text-gray-500 mt-0.5 block">
                {contaSelecionadaObj
                  ? `Filtrado em ${contaSelecionadaObj.name} • clique em "Mostrar todas" para voltar ao geral`
                  : 'Saldo real atual • reservas separadas'}
              </span>
            </div>

            {/* Saldo Projetado: cumulativo até o mês/ano selecionado (da conta clicada ou geral) */}
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Saldo projetado {contaSelecionadaObj ? `• ${contaSelecionadaObj.name} ` : ''}•{' '}
                {MESES_PT[mesProjetado]}/{anoProjetado}
              </span>
              <h3
                className={`text-lg font-bold mt-1 tabular-nums ${
                  saldoProjetadoCumulativo < 0 ? 'text-red-400' : 'text-white'
                }`}
              >
                {formatarMoedaBR(saldoProjetadoCumulativo)}
              </h3>
              <span className="text-[10px] text-gray-500 mt-0.5 block">
                Cumulativo com pendentes e sua parte estimada das faturas
              </span>
            </div>

            {/* Contas Cadastradas */}
            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                Contas cadastradas
              </span>
              <h3 className="text-lg font-bold text-white mt-1 tabular-nums">
                {contas.length}
              </h3>
              <span className="text-[10px] text-gray-500 mt-0.5 block">
                Você pode adicionar, ajustar saldo ou arquivar contas
              </span>
            </div>
          </div>

          {/* Seção: Suas Contas */}
          <div className="mb-4 shrink-0">
            <div className="mb-2 flex items-end justify-between">
              <div>
                <h3 className="text-sm font-semibold">Suas contas</h3>
                <p className="text-[11px] text-gray-400">
                  Saldos abaixo representam dinheiro disponível real, não limite de cartão.
                </p>
              </div>
              {contaSelecionadaId !== 'todas' && (
                <button
                  type="button"
                  onClick={() => setContaSelecionadaId('todas')}
                  className="text-[11px] text-blue-400 hover:underline cursor-pointer"
                >
                  Mostrar todas as contas
                </button>
              )}
            </div>

            {loading ? (
              <div className="bg-[#111827] border border-gray-800/80 rounded-2xl p-6 text-center text-xs text-gray-400">
                Carregando suas contas do Supabase...
              </div>
            ) : contasComSaldo.length === 0 ? (
              <div className="bg-[#111827] border border-gray-800/80 rounded-2xl p-6 text-center">
                <Wallet className="w-6 h-6 text-gray-600 mx-auto mb-1.5" />
                <p className="text-xs text-gray-300 font-medium">
                  Nenhuma conta ativa cadastrada.
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Clique em &ldquo;+ Nova conta&rdquo; para adicionar seu primeiro banco.
                </p>
              </div>
            ) : (
              <div className="flex gap-3 overflow-x-auto pb-2 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                {contasComSaldo.map((conta) => {
                  const isSelected = contaSelecionadaId === conta.id
                  return (
                    <div
                      key={conta.id}
                      onClick={() =>
                        setContaSelecionadaId(isSelected ? 'todas' : conta.id)
                      }
                      className={`min-w-[280px] bg-[#111827] border p-4 rounded-2xl relative cursor-pointer transition-all shadow-lg flex flex-col justify-between ${
                        isSelected
                          ? 'border-blue-500 shadow-blue-500/10'
                          : 'border-gray-800/80 hover:border-gray-700'
                      }`}
                    >
                      <div>
                        <div className="flex justify-between items-start gap-3 mb-2">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${conta.corSigla}`}
                            >
                              {conta.sigla}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h4
                                className="text-xs font-semibold text-white truncate"
                                title={conta.name}
                              >
                                {conta.name}
                              </h4>
                              <span className="text-[10px] text-gray-400 block truncate">
                                {ACCOUNT_TYPE_LABELS[conta.account_type]}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                router.push(`/movimentacoes?conta=${encodeURIComponent(conta.name)}`)
                              }}
                              className="text-[11px] text-blue-400 hover:underline font-medium cursor-pointer whitespace-nowrap"
                            >
                              Ver detalhes →
                            </button>

                            <div
                              className="relative"
                              ref={isMenuOpcoesOpen === conta.id ? menuOpcoesRef : null}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setIsMenuOpcoesOpen(
                                    isMenuOpcoesOpen === conta.id ? null : conta.id
                                  )
                                }}
                                className="text-gray-500 hover:text-white p-1 rounded-lg cursor-pointer"
                                aria-label={`Opções da conta ${conta.name}`}
                              >
                                <MoreVertical className="w-3.5 h-3.5" />
                              </button>

                              {isMenuOpcoesOpen === conta.id && (
                                <div className="absolute right-0 mt-1 w-44 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1.5 z-30">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      abrirModalEditarConta(conta)
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-700 transition-colors cursor-pointer flex items-center gap-2"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-blue-400" />
                                    Editar conta
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setContaParaAjustar(conta)
                                      setNovoSaldo(
                                        conta.saldoReal.toFixed(2).replace('.', ',')
                                      )
                                      setMotivoAjuste('')
                                      setIsMenuOpcoesOpen(null)
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-700 transition-colors cursor-pointer"
                                  >
                                    Ajustar Saldo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      iniciarRemocaoConta(conta)
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs text-red-400 hover:bg-gray-700 transition-colors cursor-pointer"
                                  >
                                    Arquivar / Excluir
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-1">
                          <span className="text-[10px] text-gray-400 block">Saldo atual</span>
                          <h3
                            className={`text-lg font-bold mt-0.5 tabular-nums ${
                              conta.saldoReal < 0 ? 'text-red-400' : 'text-white'
                            }`}
                          >
                            {formatarMoedaBR(conta.saldoReal)}
                          </h3>
                        </div>
                      </div>

                      <div className="flex justify-between items-center mt-3 pt-2 border-t border-gray-800/60 text-[10px] text-gray-500">
                        <span className="truncate">
                          {conta.description || 'Conta ativa'}
                        </span>
                        {!conta.include_in_total && (
                          <span className="text-amber-400/80 ml-2 shrink-0">Fora da soma</span>
                        )}
                      </div>

                      {isSelected && (
                        <div className="absolute bottom-0 left-2 right-2 h-1.5 bg-blue-500 rounded-t-full shadow-lg shadow-blue-500/50" />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Barra de Filtros Separada */}
          <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl flex items-center justify-between gap-4 mb-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="relative" ref={filtroContaRef}>
                <button
                  type="button"
                  onClick={() => setIsFiltroContaOpen(!isFiltroContaOpen)}
                  className="bg-[#1f2937]/60 border border-gray-700/60 px-3 py-1.5 rounded-xl text-xs text-white font-medium flex items-center gap-2 cursor-pointer"
                >
                  <span>{labelContaFiltro}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                </button>

                {isFiltroContaOpen && (
                  <div className="absolute top-full mt-1 left-0 w-48 bg-[#1f2937] border border-gray-700 rounded-xl shadow-xl z-20 overflow-hidden py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setContaSelecionadaId('todas')
                        setIsFiltroContaOpen(false)
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                        contaSelecionadaId === 'todas'
                          ? 'bg-blue-600/25 text-blue-400 font-medium'
                          : 'text-gray-300 hover:bg-gray-700'
                      }`}
                    >
                      Todas as contas
                    </button>
                    {contas.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setContaSelecionadaId(c.id)
                          setIsFiltroContaOpen(false)
                        }}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          contaSelecionadaId === c.id
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-300 hover:bg-gray-700'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={buscaMovimentacao}
                  onChange={(e) => setBuscaMovimentacao(e.target.value)}
                  placeholder="Buscar movimentação..."
                  className="w-full bg-[#1f2937]/60 border border-gray-700/60 rounded-xl px-3 py-1.5 pl-8 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="relative" ref={periodoRef}>
              <button
                type="button"
                onClick={() => setIsPeriodoOpen(!isPeriodoOpen)}
                className="bg-[#1f2937]/60 border border-gray-700/60 px-3.5 py-1.5 rounded-xl text-xs text-white font-medium flex items-center gap-2 cursor-pointer"
              >
                <span>{periodoMovimentacoes}</span>
                <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
              </button>

              {isPeriodoOpen && (
                <div className="absolute top-full mt-1 right-0 w-44 bg-[#1f2937] border border-gray-700 rounded-xl shadow-xl z-20 overflow-hidden py-1">
                  {(['Últimos 30 dias', 'Últimos 60 dias', 'Últimos 90 dias', 'Todos'] as const).map(
                    (p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setPeriodoMovimentacoes(p)
                          setIsPeriodoOpen(false)
                        }}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          periodoMovimentacoes === p
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-300 hover:bg-gray-700'
                        }`}
                      >
                        {p}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Tabela de Movimentações Recentes das Contas */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="overflow-y-auto flex-1 min-h-0 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#111827] z-10 border-b border-gray-800">
                  <tr className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-4">Descrição</th>
                    <th className="py-2.5 px-4">Conta</th>
                    <th className="py-2.5 px-4">Tipo</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/50 text-xs">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-gray-500">
                        Carregando movimentações...
                      </td>
                    </tr>
                  ) : movimentacoesFiltradas.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-gray-500">
                        <p className="text-xs font-medium text-gray-400">
                          Nenhuma movimentação registrada para este filtro.
                        </p>
                        <p className="text-[11px] text-gray-500 mt-1">
                          Crie novas contas, ajuste saldos ou registre movimentações para vê-las aqui.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    movimentacoesFiltradas.map((tx) => {
                      const statusInfo = getLabelStatus(tx.status)
                      const nomeContaLabel =
                        tx.kind === 'transferencia' &&
                        tx.account_id &&
                        tx.destination_account_id
                          ? `${mapaNomeContas[tx.account_id] || 'Conta'} → ${
                              mapaNomeContas[tx.destination_account_id] || 'Conta'
                            }`
                          : tx.account_id
                          ? mapaNomeContas[tx.account_id] || 'Conta arquivada'
                          : '—'

                      const impacto =
                        contaSelecionadaId !== 'todas'
                          ? getImpactoTransacaoNaConta(tx, contaSelecionadaId)
                          : tx.kind === 'transferencia'
                          ? 0
                          : tx.account_id
                          ? getImpactoTransacaoNaConta(tx, tx.account_id)
                          : 0

                      const efetivado = isStatusEfetivado(tx.status)
                      const corValor =
                        tx.kind === 'transferencia' && contaSelecionadaId === 'todas'
                          ? 'text-white'
                          : !efetivado
                          ? 'text-gray-300'
                          : impacto > 0
                          ? 'text-emerald-400'
                          : impacto < 0
                          ? 'text-red-400'
                          : 'text-white'

                      const prefixo =
                        tx.kind === 'transferencia' && contaSelecionadaId === 'todas'
                          ? ''
                          : impacto > 0
                          ? '+ '
                          : impacto < 0
                          ? '- '
                          : ''

                      return (
                        <tr
                          key={tx.id}
                          className="hover:bg-gray-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4 text-gray-400 tabular-nums">
                            {formatarDataCurtaBR(tx.date)}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-white">
                            {tx.description}
                          </td>
                          <td className="py-2.5 px-4 text-gray-300">{nomeContaLabel}</td>
                          <td className="py-2.5 px-4 text-gray-300">
                            {getLabelTipoTransacao(tx)}
                          </td>
                          <td className={`py-2.5 px-4 font-medium ${statusInfo.colorClass}`}>
                            {statusInfo.label}
                          </td>
                          <td className={`py-2.5 px-4 text-right font-semibold tabular-nums ${corValor}`}>
                            {prefixo}
                            {formatarMoedaBR(Math.abs(Number(tx.amount)))}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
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

      {/* MODAL: NOVA CONTA */}
      {isModalNovaContaOpen && (
        <div
          onClick={() => setIsModalNovaContaOpen(false)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-center mb-5">
              <h2 className="text-lg font-bold text-white">Nova conta</h2>
              <button
                type="button"
                onClick={() => setIsModalNovaContaOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCriarConta} className="space-y-4">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome da conta
                </label>
                <input
                  type="text"
                  required
                  value={nomeConta}
                  onChange={(e) => setNomeConta(e.target.value)}
                  placeholder="Ex: C6, Nubank, Santander, Inter..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Saldo inicial (R$)
                </label>
                <input
                  type="text"
                  value={saldoInicial}
                  onChange={(e) => setSaldoInicial(e.target.value)}
                  placeholder="0,00"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="relative" ref={tipoContaRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Tipo de conta
                </label>
                <button
                  type="button"
                  onClick={() => setIsTipoContaOpen((prev) => !prev)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600 transition-colors"
                >
                  <span>{ACCOUNT_TYPE_LABELS[tipoConta]}</span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>

                {isTipoContaOpen && (
                  <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30 overflow-hidden">
                    {OPCOES_TIPO_CONTA.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setTipoConta(opt.value)
                          setIsTipoContaOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                          tipoConta === opt.value
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição (opcional)
                </label>
                <input
                  type="text"
                  value={descricaoConta}
                  onChange={(e) => setDescricaoConta(e.target.value)}
                  placeholder="Ex: Conta principal do dia a dia"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex gap-3 pt-4 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsModalNovaContaOpen(false)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-sm transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Salvar conta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: AJUSTAR SALDO */}
      {contaParaAjustar && (
        <div
          onClick={() => setContaParaAjustar(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-md p-6 shadow-2xl relative"
          >
            <div className="flex justify-between items-center mb-5">
              <h2 className="text-lg font-bold text-white">
                Ajustar saldo: {contaParaAjustar.name}
              </h2>
              <button
                type="button"
                onClick={() => setContaParaAjustar(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmarAjusteSaldo} className="space-y-4">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Novo saldo real (R$)
                </label>
                <input
                  type="text"
                  required
                  value={novoSaldo}
                  onChange={(e) => setNovoSaldo(e.target.value)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
                <p className="text-[10px] text-gray-400 mt-1">
                  Saldo anterior:{' '}
                  {formatarMoedaBR(calcularSaldoRealConta(contaParaAjustar, transacoes))}
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Motivo / Descrição
                </label>
                <input
                  type="text"
                  required
                  value={motivoAjuste}
                  onChange={(e) => setMotivoAjuste(e.target.value)}
                  placeholder="Ex: Acerto de extrato bancário"
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="bg-[#1f2937]/50 border border-blue-500/30 p-3 rounded-2xl flex gap-2.5 items-start text-xs text-gray-300">
                <p className="leading-relaxed">
                  Ao salvar, o sistema criará automaticamente uma movimentação de{' '}
                  <strong className="text-white">Ajuste de saldo</strong> (crédito ou débito) para igualar o saldo real ao valor informado.
                </p>
              </div>

              <div className="flex gap-3 pt-4 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setContaParaAjustar(null)}
                  className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-sm transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
                >
                  {salvando ? 'Salvando...' : 'Confirmar ajuste'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ARQUIVAR OU EXCLUIR CONTA */}
      {contaParaRemover && (
        <div
          onClick={() => setContaParaRemover(null)}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-sm p-6 shadow-2xl"
          >
            <div className="flex justify-between items-start mb-3">
              <h2 className="text-base font-bold text-white">
                {contaParaRemover.temVinculos ? 'Arquivar conta' : 'Remover conta'}
              </h2>
              <button
                type="button"
                onClick={() => setContaParaRemover(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {contaParaRemover.temVinculos ? (
              <p className="text-xs text-gray-300 leading-relaxed mb-5">
                A conta <strong className="text-white">{contaParaRemover.conta.name}</strong> possui{' '}
                {contaParaRemover.motivoVinculo}. Para preservar o histórico dos meses passados, ela será{' '}
                <strong className="text-amber-400">arquivada</strong> (some das opções novas, sem apagar o histórico).
              </p>
            ) : (
              <p className="text-xs text-gray-300 leading-relaxed mb-5">
                A conta <strong className="text-white">{contaParaRemover.conta.name}</strong> não possui nenhum lançamento nem cartão vinculado. Você pode excluí-la definitivamente ou apenas arquivá-la.
              </p>
            )}

            <div className="flex flex-col gap-2">
              {!contaParaRemover.temVinculos && (
                <button
                  type="button"
                  disabled={salvando}
                  onClick={() => handleConfirmarRemocaoConta('excluir')}
                  className="w-full bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Excluir definitivamente
                </button>
              )}

              <button
                type="button"
                disabled={salvando}
                onClick={() => handleConfirmarRemocaoConta('arquivar')}
                className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium py-2.5 rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                Arquivar conta
              </button>

              <button
                type="button"
                onClick={() => setContaParaRemover(null)}
                className="w-full bg-gray-800 hover:bg-gray-700 text-gray-200 font-medium py-2 rounded-xl text-xs transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EDITAR CONTA */}
      {contaParaEditar && (
        <div
          onClick={() => setContaParaEditar(null)}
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
                  Editar conta
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Altere o nome, tipo ou descrição da conta sem afetar o histórico.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContaParaEditar(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarEdicaoConta} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Nome da conta
                </label>
                <input
                  type="text"
                  required
                  value={editNomeConta}
                  onChange={(e) => setEditNomeConta(e.target.value)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="relative" ref={editTipoRef}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Tipo de conta
                </label>
                <button
                  type="button"
                  onClick={() => setIsEditTipoOpen((v) => !v)}
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm flex items-center justify-between cursor-pointer hover:border-gray-600"
                >
                  <span>{ACCOUNT_TYPE_LABELS[editTipoConta]}</span>
                  <ChevronDown className="w-4 h-4 text-gray-400" />
                </button>
                {isEditTipoOpen && (
                  <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                    {OPCOES_TIPO_CONTA.map((op) => (
                      <button
                        key={op.value}
                        type="button"
                        onClick={() => {
                          setEditTipoConta(op.value)
                          setIsEditTipoOpen(false)
                        }}
                        className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                          editTipoConta === op.value
                            ? 'bg-blue-600/25 text-blue-400 font-medium'
                            : 'text-gray-200 hover:bg-gray-700'
                        }`}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição (opcional)
                </label>
                <input
                  type="text"
                  value={editDescricaoConta}
                  onChange={(e) => setEditDescricaoConta(e.target.value)}
                  placeholder="Ex: Conta principal, Carteira física..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              <label className="flex items-center justify-between bg-[#1f2937]/50 border border-gray-700/60 px-3.5 py-2.5 rounded-xl cursor-pointer">
                <div>
                  <span className="text-xs font-medium text-white block">
                    Incluir no saldo total
                  </span>
                  <span className="text-[10px] text-gray-400">
                    Soma esta conta no consolidado de Contas e Dashboard.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={editIncluirTotal}
                  onChange={(e) => setEditIncluirTotal(e.target.checked)}
                  className="rounded bg-gray-800 border-gray-600 text-blue-600 cursor-pointer"
                />
              </label>

              <div className="flex gap-3 pt-3 border-t border-gray-800">
                <button
                  type="button"
                  onClick={() => setContaParaEditar(null)}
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
