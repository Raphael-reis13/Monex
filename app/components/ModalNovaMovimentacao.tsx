'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbBudgetCategory,
  DbCreditCard,
  DbReserve,
  DbTransaction,
  adicionarMeses,
  calcularLimiteDisponivelCartao,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarMoedaBR,
  getDatasFatura,
  getHojeISO,
  montarDataDiaNoMes,
  parseValorBR,
} from '@/lib/monex-helpers'
import { MESES_PT } from '@/app/components/SeletorMesAno'
import { AlertCircle, AlertTriangle, ChevronDown, PiggyBank, Plus, Users, X } from 'lucide-react'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (mensagem?: string) => void
}

type AbaModal = 'Despesa' | 'Receita' | 'Transferência' | 'Investimento'
type FormaPagamento = 'Crédito' | 'Débito' | 'Pix' | 'Boleto' | 'Dinheiro'

const FORMA_PAGAMENTO_DB: Record<FormaPagamento, string> = {
  Crédito: 'credito',
  Débito: 'debito',
  Pix: 'pix',
  Boleto: 'boleto',
  Dinheiro: 'dinheiro',
}

const LABEL_DATA_POR_TIPO: Record<AbaModal, string> = {
  Despesa: 'Data da despesa',
  Receita: 'Data da receita',
  Transferência: 'Data da transferência',
  Investimento: 'Data do investimento',
}

export default function ModalNovaMovimentacao({ isOpen, onClose, onSuccess }: ModalProps) {
  const [tipo, setTipo] = useState<AbaModal>('Despesa')
  const [valor, setValor] = useState('')
  const [data, setData] = useState('')
  const [descricao, setDescricao] = useState('')
  const [observacao, setObservacao] = useState('')

  // Dados reais do Supabase
  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])
  const [reservas, setReservas] = useState<DbReserve[]>([])
  const [transacoesSaldo, setTransacoesSaldo] = useState<DbTransaction[]>([])
  const [hojeRefIso, setHojeRefIso] = useState('')
  const [confirmandoSaldoNegativo, setConfirmandoSaldoNegativo] = useState(false)
  const [carregandoDados, setCarregandoDados] = useState(false)

  // Seleções
  const [categoriaId, setCategoriaId] = useState('')
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento>('Pix')
  const [contaId, setContaId] = useState('')
  const [cartaoId, setCartaoId] = useState('')
  const [contaDestinoId, setContaDestinoId] = useState('')

  // Cartão: fatura manual + parcelamento + assinatura mensal + terceiros
  const [escolherFaturaManual, setEscolherFaturaManual] = useState(false)
  const [faturaManualMes, setFaturaManualMes] = useState(1) // 1..12
  const [faturaManualAno, setFaturaManualAno] = useState(2026)
  const [qtdParcelas, setQtdParcelas] = useState('1')
  const [isParcelaPersonalizada, setIsParcelaPersonalizada] = useState(false)
  const [assinaturaCartao, setAssinaturaCartao] = useState(false)
  const [tipoAssinaturaCartao, setTipoAssinaturaCartao] = useState<'todoMes' | 'quantidade'>(
    'todoMes'
  )
  const [mesesAssinaturaCartao, setMesesAssinaturaCartao] = useState('12')

  // Dividir / Compra de terceiros no cartão
  const [temTerceiro, setTemTerceiro] = useState(false)
  const [terceiroTotal, setTerceiroTotal] = useState(false)
  const [valorTerceiro, setValorTerceiro] = useState('')
  const [nomeTerceiro, setNomeTerceiro] = useState('')
  const [gerarAReceberPlanejamento, setGerarAReceberPlanejamento] = useState(true)

  // Abater com provisão / reserva (ou outra conta) no cartão
  const [temProvisao, setTemProvisao] = useState(false)
  const [provisaoTotal, setProvisaoTotal] = useState(true)
  const [valorProvisao, setValorProvisao] = useState('')
  const [provisaoOrigemTipo, setProvisaoOrigemTipo] = useState<'reserva' | 'conta'>('reserva')
  const [provisaoOrigemId, setProvisaoOrigemId] = useState('')
  const [gerarCoberturaPlanejamento, setGerarCoberturaPlanejamento] = useState(true)

  // Status Pago / Recebido / Efetivado — começa SEMPRE desmarcado por padrão!
  const [statusEfetivado, setStatusEfetivado] = useState(false)

  // Recorrência (Todo mês = 24 meses; Quantidade = N meses)
  const [repetir, setRepetir] = useState(false)
  const [tipoRepeticao, setTipoRepeticao] = useState<'todoMes' | 'quantidade'>('todoMes')
  const [vezesRepetir, setVezesRepetir] = useState('12')

  // Mini formulário "+ Nova categoria"
  const [isCriandoCategoria, setIsCriandoCategoria] = useState(false)
  const [novaCatNome, setNovaCatNome] = useState('')
  const [novaCatPaiId, setNovaCatPaiId] = useState<string>('')

  // Dropdowns customizados abertos
  const [openDropdown, setOpenDropdown] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const modalBodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleMouseDown(e: MouseEvent) {
      const target = e.target as HTMLElement
      if (!target.closest('[data-custom-dropdown="true"]')) {
        setOpenDropdown(null)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    return () => document.removeEventListener('mousedown', handleMouseDown)
  }, [])

  const carregarOpcoes = useCallback(async () => {
    if (!supabase) return
    setCarregandoDados(true)
    const [resContas, resCartoes, resCats, resRes, resTx] = await Promise.all([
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
      supabase
        .from('budget_categories')
        .select('*')
        .eq('is_archived', false)
        .order('sort_order', { ascending: true }),
      supabase
        .from('reserves')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      fetchAllTransactions(supabase, {
        select:
          'id, kind, amount, date, status, payment_method, account_id, destination_account_id, card_id, reserve_id, destination_reserve_id, recurring_rule_id, notes',
      }),
    ])

    const listaContas = (resContas.data as DbAccount[]) ?? []
    const listaCartoes = (resCartoes.data as DbCreditCard[]) ?? []
    const listaCats = (resCats.data as DbBudgetCategory[]) ?? []
    const listaRes = (resRes.data as DbReserve[]) ?? []
    const listaTx = (resTx.data as DbTransaction[]) ?? []

    setContas(listaContas)
    setCartoes(listaCartoes)
    setCategorias(listaCats)
    setReservas(listaRes)
    setTransacoesSaldo(listaTx)

    const primeiraContaBancaria =
      listaContas.find((c) => c.account_type !== 'especie') ?? listaContas[0]
    const segundaConta =
      listaContas.find((c) => c.id !== primeiraContaBancaria?.id) ?? listaContas[0]

    setContaId((prev) =>
      prev && listaContas.some((c) => c.id === prev) ? prev : primeiraContaBancaria?.id || ''
    )
    setContaDestinoId((prev) =>
      prev && listaContas.some((c) => c.id === prev) ? prev : segundaConta?.id || ''
    )
    setCartaoId((prev) =>
      prev && listaCartoes.some((c) => c.id === prev) ? prev : listaCartoes[0]?.id || ''
    )

    setCarregandoDados(false)
  }, [])

  useEffect(() => {
    if (isOpen) {
      const hoje = new Date()
      const hojeIso = getHojeISO()
      setErro(null)
      setHojeRefIso(hojeIso)
      setData(hojeIso)
      setFaturaManualMes(hoje.getMonth() + 1)
      setFaturaManualAno(hoje.getFullYear())
      setStatusEfetivado(false)
      setConfirmandoSaldoNegativo(false)
      carregarOpcoes()
    }
  }, [isOpen, carregarOpcoes])

  // Categorias filtradas pela seção atual (Despesa vs Receita), excluindo cards_total
  const categoriasDaSecao = useMemo(() => {
    const secao = tipo === 'Receita' ? 'receita' : 'despesa'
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
  }, [categorias, tipo])

  useEffect(() => {
    if (tipo !== 'Despesa' && tipo !== 'Receita') return
    if (categoriasDaSecao.opcoes.some((o) => o.id === categoriaId)) return

    const padraoDiversos = categorias.find(
      (c) =>
        c.section === (tipo === 'Receita' ? 'receita' : 'despesa') &&
        (c.system_key === 'misc_expense' || c.system_key === 'misc_income')
    )
    setCategoriaId(padraoDiversos?.id || categoriasDaSecao.opcoes[0]?.id || '')
  }, [tipo, categoriasDaSecao, categoriaId, categorias])

  const cartaoSelecionadoObj = cartoes.find((c) => c.id === cartaoId) ?? null

  // Fatura automática pela data da compra + dia de fechamento (sem chamar new Date() no render)
  const faturaAuto = useMemo(() => {
    if (!cartaoSelecionadoObj || !data) {
      return { year: faturaManualAno, month: faturaManualMes }
    }
    return calcularPeriodoFatura(data, cartaoSelecionadoObj.closing_day)
  }, [cartaoSelecionadoObj, data, faturaManualAno, faturaManualMes])

  useEffect(() => {
    if (!escolherFaturaManual && data && cartaoSelecionadoObj) {
      setFaturaManualMes(faturaAuto.month)
      setFaturaManualAno(faturaAuto.year)
    }
  }, [faturaAuto, escolherFaturaManual, data, cartaoSelecionadoObj])

  const saldosContas = useMemo(() => {
    const mapa: Record<string, number> = {}
    contas.forEach((c) => {
      mapa[c.id] = calcularSaldoRealConta(c, transacoesSaldo)
    })
    return mapa
  }, [contas, transacoesSaldo])

  const saldosReservas = useMemo(() => {
    const mapa: Record<string, number> = {}
    reservas.forEach((r) => {
      mapa[r.id] = calcularSaldoReserva(r.id, transacoesSaldo)
    })
    return mapa
  }, [reservas, transacoesSaldo])

  const limitesCartoes = useMemo(() => {
    const mapa: Record<string, number> = {}
    cartoes.forEach((card) => {
      mapa[card.id] = calcularLimiteDisponivelCartao(
        card,
        transacoesSaldo,
        hojeRefIso || undefined
      )
    })
    return mapa
  }, [cartoes, transacoesSaldo, hojeRefIso])

  if (!isOpen) return null

  const ehCompraCredito = tipo === 'Despesa' && formaPagamento === 'Crédito'
  const ehSaidaDeConta =
    tipo === 'Investimento' ||
    tipo === 'Transferência' ||
    (tipo === 'Despesa' && !ehCompraCredito)
  const mostrarCategoria =
    tipo === 'Receita' || (tipo === 'Despesa' && formaPagamento !== 'Crédito')

  const valorNumerico = parseValorBR(valor)
  const saldoOrigemAtual = contaId ? saldosContas[contaId] ?? 0 : 0
  const saldoInsuficiente =
    ehSaidaDeConta && Boolean(contaId) && valorNumerico > 0 && valorNumerico > saldoOrigemAtual
  const limiteCartaoAtual = cartaoId ? limitesCartoes[cartaoId] ?? 0 : 0
  const limiteInsuficiente =
    ehCompraCredito &&
    Boolean(cartaoSelecionadoObj) &&
    valorNumerico > 0 &&
    valorNumerico > limiteCartaoAtual
  const numParcelas = Math.max(1, Math.min(99, parseInt(qtdParcelas) || 1))
  const valorParcelaNum = numParcelas > 0 ? valorNumerico / numParcelas : valorNumerico

  const valorTerceiroNumerico = temTerceiro
    ? terceiroTotal
      ? valorNumerico
      : Math.min(valorNumerico, parseValorBR(valorTerceiro))
    : 0

  const restanteAposTerceiro = Math.max(0, Number((valorNumerico - valorTerceiroNumerico).toFixed(2)))
  const valorProvisaoNumerico = temProvisao
    ? provisaoTotal
      ? restanteAposTerceiro
      : Math.min(restanteAposTerceiro, parseValorBR(valorProvisao))
    : 0
  const provisaoReservaObj =
    provisaoOrigemTipo === 'reserva'
      ? reservas.find((r) => r.id === provisaoOrigemId) ?? null
      : null
  const provisaoContaObj =
    provisaoOrigemTipo === 'conta'
      ? contas.find((c) => c.id === provisaoOrigemId) ?? null
      : null
  const provisaoMesmaContaCartao =
    provisaoOrigemTipo === 'conta' &&
    Boolean(provisaoContaObj) &&
    Boolean(cartaoSelecionadoObj) &&
    provisaoContaObj!.id === cartaoSelecionadoObj!.linked_account_id
  const nomeOrigemProvisao =
    provisaoOrigemTipo === 'reserva'
      ? provisaoReservaObj?.name || 'Reserva'
      : provisaoContaObj?.name || 'Conta'

  const mesFaturaPreview = escolherFaturaManual ? faturaManualMes : faturaAuto.month
  const anoFaturaPreview = escolherFaturaManual ? faturaManualAno : faturaAuto.year
  const datasFaturaPreview = cartaoSelecionadoObj
    ? getDatasFatura(
        anoFaturaPreview,
        mesFaturaPreview,
        cartaoSelecionadoObj.closing_day,
        cartaoSelecionadoObj.due_day
      )
    : null

  const handleCriarCategoriaRapida = async () => {
    if (!supabase || !novaCatNome.trim()) return
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session) return

    const secao = tipo === 'Receita' ? 'receita' : 'despesa'
    const { data: created, error } = await supabase
      .from('budget_categories')
      .insert({
        user_id: session.user.id,
        section: secao,
        parent_id: novaCatPaiId || null,
        name: novaCatNome.trim(),
        sort_order: 99,
      })
      .select('*')
      .single()

    if (error || !created) {
      setErro('Erro ao criar categoria: ' + (error?.message || ''))
      return
    }

    setCategorias((prev) => [...prev, created as DbBudgetCategory])
    setCategoriaId(created.id)
    setNovaCatNome('')
    setNovaCatPaiId('')
    setIsCriandoCategoria(false)
  }

  const garantirFaturaId = async (
    userId: string,
    card: DbCreditCard,
    year: number,
    month1To12: number
  ): Promise<string> => {
    if (!supabase) throw new Error('Supabase não configurado')
    const datas = getDatasFatura(year, month1To12, card.closing_day, card.due_day)

    const { data: inv, error } = await supabase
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

    if (error || !inv) {
      throw new Error('Não foi possível criar/encontrar a fatura: ' + (error?.message || ''))
    }
    return inv.id
  }

  const resetForm = () => {
    setValor('')
    setDescricao('')
    setObservacao('')
    setQtdParcelas('1')
    setIsParcelaPersonalizada(false)
    setAssinaturaCartao(false)
    setTipoAssinaturaCartao('todoMes')
    setMesesAssinaturaCartao('12')
    setEscolherFaturaManual(false)
    setTemTerceiro(false)
    setTerceiroTotal(false)
    setValorTerceiro('')
    setNomeTerceiro('')
    setTemProvisao(false)
    setProvisaoTotal(true)
    setValorProvisao('')
    setProvisaoOrigemTipo('reserva')
    setProvisaoOrigemId('')
    setGerarCoberturaPlanejamento(true)
    setRepetir(false)
    setStatusEfetivado(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErro(null)

    if (!supabase) {
      setErro('Supabase não configurado no .env.local.')
      return
    }

    if (!descricao.trim() || valorNumerico <= 0 || !data) {
      setErro('Informe valor maior que zero, data e descrição.')
      return
    }

    if (ehCompraCredito && !cartaoSelecionadoObj) {
      setErro('Cadastre ou selecione um cartão de crédito primeiro.')
      return
    }

    if (tipo === 'Transferência' && (!contaId || !contaDestinoId || contaId === contaDestinoId)) {
      setErro('Escolha contas de origem e destino diferentes para a transferência.')
      return
    }

    if (
      (tipo === 'Receita' ||
        tipo === 'Investimento' ||
        (tipo === 'Despesa' && !ehCompraCredito)) &&
      !contaId
    ) {
      setErro('Selecione uma conta.')
      return
    }

    // Se for saída de conta marcada como "Já pago / Efetivado" com saldo insuficiente OU compra no crédito acima do limite, pede confirmação
    if (
      ((ehSaidaDeConta && statusEfetivado && saldoInsuficiente) ||
        (ehCompraCredito && limiteInsuficiente)) &&
      !confirmandoSaldoNegativo
    ) {
      setConfirmandoSaldoNegativo(true)
      return
    }
    setConfirmandoSaldoNegativo(false)

    setLoading(true)

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!session) {
        setErro('Sessão expirada. Faça login novamente.')
        setLoading(false)
        return
      }
      const userId = session.user.id

      // ------------------------------------------------------------------
      // CASO 1: DESPESA NO CARTÃO DE CRÉDITO (À vista, Parcelada ou Assinatura mensal)
      // ------------------------------------------------------------------
      if (ehCompraCredito && cartaoSelecionadoObj) {
        const baseYear = escolherFaturaManual ? faturaManualAno : faturaAuto.year
        const baseMonth = escolherFaturaManual ? faturaManualMes : faturaAuto.month
        const diaCompra = Number(data.split('-')[2]) || 1

        // Helper para gerar resgate ou transferência de cobertura no vencimento da fatura
        const gerarCoberturaProvisaoSeAplicavel = async (params: {
          valorCobertura: number
          periodoYear: number
          periodoMonth: number
          invoiceId: string
          txOrigemId: string | null
          ruleId?: string | null
          sufixo?: string
        }) => {
          if (
            !temProvisao ||
            params.valorCobertura <= 0 ||
            !gerarCoberturaPlanejamento ||
            provisaoMesmaContaCartao
          ) {
            return
          }
          const datasFat = getDatasFatura(
            params.periodoYear,
            params.periodoMonth,
            cartaoSelecionadoObj.closing_day,
            cartaoSelecionadoObj.due_day
          )
          const suf = params.sufixo || ''

          if (provisaoOrigemTipo === 'reserva' && provisaoReservaObj) {
            const { error: errCob } = await supabase!.from('transactions').insert({
              user_id: userId,
              kind: 'resgate_reserva',
              description: `Cobertura ${cartaoSelecionadoObj.name} (${provisaoReservaObj.name}) • ${descricao.trim()}${suf}`,
              amount: params.valorCobertura,
              date: datasFat.vencimentoIso,
              paid_date: null,
              status: 'a_receber',
              payment_method: 'transferencia',
              account_id: cartaoSelecionadoObj.linked_account_id,
              reserve_id: provisaoReservaObj.id,
              card_id: cartaoSelecionadoObj.id,
              invoice_id: params.invoiceId,
              recurring_rule_id: params.ruleId || null,
              related_transaction_id: params.txOrigemId,
              show_in_planning: true,
              notes: 'cobertura_fatura',
            })
            if (errCob) throw errCob
          } else if (
            provisaoOrigemTipo === 'conta' &&
            provisaoContaObj &&
            provisaoContaObj.id !== cartaoSelecionadoObj.linked_account_id
          ) {
            const { error: errCob } = await supabase!.from('transactions').insert({
              user_id: userId,
              kind: 'transferencia',
              description: `Transferência cobertura ${cartaoSelecionadoObj.name} • ${descricao.trim()}${suf}`,
              amount: params.valorCobertura,
              date: datasFat.vencimentoIso,
              paid_date: null,
              status: 'pendente',
              payment_method: 'transferencia',
              account_id: provisaoContaObj.id,
              destination_account_id: cartaoSelecionadoObj.linked_account_id,
              card_id: cartaoSelecionadoObj.id,
              invoice_id: params.invoiceId,
              recurring_rule_id: params.ruleId || null,
              related_transaction_id: params.txOrigemId,
              show_in_planning: true,
              notes: 'cobertura_fatura',
            })
            if (errCob) throw errCob
          }
        }

        // 1A. Assinatura / Recorrente mensal no cartão (valor cheio repete todo mês)
        if (assinaturaCartao) {
          const totalMeses =
            tipoAssinaturaCartao === 'todoMes'
              ? 24
              : Math.max(2, Math.min(60, parseInt(mesesAssinaturaCartao) || 12))

          const { data: rule, error: errRule } = await supabase
            .from('recurring_rules')
            .insert({
              user_id: userId,
              description: descricao.trim(),
              direction: 'despesa',
              default_amount: valorNumerico,
              day_of_month: diaCompra,
              category_id: null,
              account_id: cartaoSelecionadoObj.linked_account_id,
              is_fixed: tipoAssinaturaCartao === 'todoMes',
              total_occurrences: tipoAssinaturaCartao === 'quantidade' ? totalMeses : null,
              start_date: data,
            })
            .select('id')
            .single()

          if (errRule) throw errRule
          const ruleId = rule?.id || null

          for (let i = 0; i < totalMeses; i++) {
            const periodo = adicionarMeses(baseYear, baseMonth, i)
            const invoiceId = await garantirFaturaId(
              userId,
              cartaoSelecionadoObj,
              periodo.year,
              periodo.month
            )
            const dataOcorrencia =
              i === 0 ? data : montarDataDiaNoMes(periodo.year, periodo.month, diaCompra)

            const { data: txCriada, error: errTx } = await supabase
              .from('transactions')
              .insert({
                user_id: userId,
                kind: 'despesa',
                description: descricao.trim(),
                amount: valorNumerico,
                date: dataOcorrencia,
                paid_date: null,
                status: 'a_vencer',
                payment_method: 'credito',
                card_id: cartaoSelecionadoObj.id,
                invoice_id: invoiceId,
                category_id: null,
                recurring_rule_id: ruleId,
                third_party_amount: valorTerceiroNumerico,
                third_party_name: temTerceiro ? nomeTerceiro.trim() || 'Terceiro' : null,
                provision_amount: valorProvisaoNumerico,
                provision_source_type: valorProvisaoNumerico > 0 ? provisaoOrigemTipo : null,
                provision_source_name: valorProvisaoNumerico > 0 ? nomeOrigemProvisao : null,
                show_in_planning: false,
                notes: observacao.trim() ? `${observacao.trim()} • Assinatura mensal` : 'Assinatura mensal',
              })
              .select('id')
              .single()

            if (errTx) throw errTx

            if (valorTerceiroNumerico > 0 && gerarAReceberPlanejamento) {
              const datasFat = getDatasFatura(
                periodo.year,
                periodo.month,
                cartaoSelecionadoObj.closing_day,
                cartaoSelecionadoObj.due_day
              )
              const { error: errReemb } = await supabase.from('transactions').insert({
                user_id: userId,
                kind: 'reembolso_terceiro',
                description: `Reembolso ${nomeTerceiro.trim() || 'terceiro'} • ${descricao.trim()}`,
                amount: valorTerceiroNumerico,
                date: datasFat.vencimentoIso,
                paid_date: null,
                status: 'a_receber',
                payment_method: 'pix',
                account_id: cartaoSelecionadoObj.linked_account_id,
                card_id: cartaoSelecionadoObj.id,
                invoice_id: invoiceId,
                recurring_rule_id: ruleId,
                third_party_name: nomeTerceiro.trim() || 'Terceiro',
                related_transaction_id: txCriada?.id || null,
                show_in_planning: true,
                notes: 'Reembolso de assinatura compartilhada no cartão',
              })
              if (errReemb) throw errReemb
            }

            await gerarCoberturaProvisaoSeAplicavel({
              valorCobertura: valorProvisaoNumerico,
              periodoYear: periodo.year,
              periodoMonth: periodo.month,
              invoiceId,
              txOrigemId: txCriada?.id || null,
              ruleId,
            })
          }

          setLoading(false)
          resetForm()
          onSuccess(
            `Assinatura recorrente lançada por ${totalMeses} meses no cartão ${cartaoSelecionadoObj.name}!`
          )
          onClose()
          return
        }

        // 1B. Compra à vista ou parcelada (divide valor total em N parcelas)
        const groupId = numParcelas > 1 ? crypto.randomUUID() : null

        const valorParcelaBase = Number((valorNumerico / numParcelas).toFixed(2))
        const terceiroParcelaBase = Number((valorTerceiroNumerico / numParcelas).toFixed(2))
        const provisaoParcelaBase = Number((valorProvisaoNumerico / numParcelas).toFixed(2))

        for (let i = 0; i < numParcelas; i++) {
          const periodo = adicionarMeses(baseYear, baseMonth, i)
          const invoiceId = await garantirFaturaId(
            userId,
            cartaoSelecionadoObj,
            periodo.year,
            periodo.month
          )

          const valorDaParcela =
            i === numParcelas - 1
              ? Number((valorNumerico - valorParcelaBase * (numParcelas - 1)).toFixed(2))
              : valorParcelaBase

          const terceiroDaParcela =
            valorTerceiroNumerico > 0
              ? i === numParcelas - 1
                ? Number(
                    (valorTerceiroNumerico - terceiroParcelaBase * (numParcelas - 1)).toFixed(2)
                  )
                : terceiroParcelaBase
              : 0

          const provisaoDaParcela =
            valorProvisaoNumerico > 0
              ? i === numParcelas - 1
                ? Number(
                    (valorProvisaoNumerico - provisaoParcelaBase * (numParcelas - 1)).toFixed(2)
                  )
                : provisaoParcelaBase
              : 0

          // Parcela 1/N fica na data real da compra; parcelas 2/N+ ficam na abertura da fatura
          // (primeiro dia após virar o ciclo do cartão, igual ao extrato bancário)
          const datasCicloParcela = getDatasFatura(
            periodo.year,
            periodo.month,
            cartaoSelecionadoObj.closing_day,
            cartaoSelecionadoObj.due_day
          )
          const dataParcela = i === 0 ? data : datasCicloParcela.aberturaIso

          const { data: txCriada, error: errTx } = await supabase
            .from('transactions')
            .insert({
              user_id: userId,
              kind: 'despesa',
              description: descricao.trim(),
              amount: valorDaParcela,
              date: dataParcela,
              paid_date: null,
              status: 'a_vencer',
              payment_method: 'credito',
              card_id: cartaoSelecionadoObj.id,
              invoice_id: invoiceId,
              category_id: null,
              installment_group_id: groupId,
              installment_number: numParcelas > 1 ? i + 1 : null,
              installment_total: numParcelas > 1 ? numParcelas : null,
              third_party_amount: terceiroDaParcela,
              third_party_name: temTerceiro ? nomeTerceiro.trim() || 'Terceiro' : null,
              provision_amount: provisaoDaParcela,
              provision_source_type: provisaoDaParcela > 0 ? provisaoOrigemTipo : null,
              provision_source_name: provisaoDaParcela > 0 ? nomeOrigemProvisao : null,
              show_in_planning: false,
              notes: observacao.trim() || null,
            })
            .select('id')
            .single()

          if (errTx) throw errTx

          const sufixoParc = numParcelas > 1 ? ` (${i + 1}/${numParcelas})` : ''

          if (terceiroDaParcela > 0 && gerarAReceberPlanejamento) {
            const datasFat = getDatasFatura(
              periodo.year,
              periodo.month,
              cartaoSelecionadoObj.closing_day,
              cartaoSelecionadoObj.due_day
            )
            const { error: errReemb } = await supabase.from('transactions').insert({
              user_id: userId,
              kind: 'reembolso_terceiro',
              description: `Reembolso ${nomeTerceiro.trim() || 'terceiro'} • ${descricao.trim()}${sufixoParc}`,
              amount: terceiroDaParcela,
              date: datasFat.vencimentoIso,
              paid_date: null,
              status: 'a_receber',
              payment_method: 'pix',
              account_id: cartaoSelecionadoObj.linked_account_id,
              card_id: cartaoSelecionadoObj.id,
              invoice_id: invoiceId,
              third_party_name: nomeTerceiro.trim() || 'Terceiro',
              related_transaction_id: txCriada?.id || null,
              show_in_planning: true,
              notes: 'Reembolso de compra compartilhada no cartão (não conta como receita no Orçamento)',
            })
            if (errReemb) throw errReemb
          }

          await gerarCoberturaProvisaoSeAplicavel({
            valorCobertura: provisaoDaParcela,
            periodoYear: periodo.year,
            periodoMonth: periodo.month,
            invoiceId,
            txOrigemId: txCriada?.id || null,
            sufixo: sufixoParc,
          })
        }

        setLoading(false)
        resetForm()
        onSuccess(
          numParcelas > 1
            ? `Compra lançada em ${numParcelas}x na fatura de ${cartaoSelecionadoObj.name}!`
            : `Compra lançada na fatura de ${cartaoSelecionadoObj.name}!`
        )
        onClose()
        return
      }

      // ------------------------------------------------------------------
      // CASO 2: TRANSFERÊNCIA ENTRE CONTAS
      // ------------------------------------------------------------------
      if (tipo === 'Transferência') {
        const { error: errTransf } = await supabase.from('transactions').insert({
          user_id: userId,
          kind: 'transferencia',
          description: descricao.trim(),
          amount: valorNumerico,
          date: data,
          paid_date: statusEfetivado ? data : null,
          status: statusEfetivado ? 'concluida' : 'pendente',
          payment_method: 'transferencia',
          account_id: contaId,
          destination_account_id: contaDestinoId,
          show_in_planning: !statusEfetivado,
          notes: observacao.trim() || null,
        })
        if (errTransf) throw errTransf

        setLoading(false)
        resetForm()
        onSuccess('Transferência registrada com sucesso!')
        onClose()
        return
      }

      // ------------------------------------------------------------------
      // CASO 3: DESPESA EM CONTA, RECEITA OU INVESTIMENTO
      // ------------------------------------------------------------------
      const kindDb =
        tipo === 'Receita'
          ? 'receita'
          : tipo === 'Investimento'
          ? 'investimento'
          : 'despesa'

      const totalOcorrencias = repetir
        ? tipoRepeticao === 'todoMes'
          ? 24
          : Math.max(2, Math.min(60, parseInt(vezesRepetir) || 12))
        : 1

      let recurringRuleId: string | null = null
      const [anoIni, mesIni, diaIni] = data.split('-').map(Number)

      if (repetir && (tipo === 'Despesa' || tipo === 'Receita')) {
        const { data: rule, error: errRule } = await supabase
          .from('recurring_rules')
          .insert({
            user_id: userId,
            description: descricao.trim(),
            direction: tipo === 'Receita' ? 'receita' : 'despesa',
            default_amount: valorNumerico,
            day_of_month: diaIni || 1,
            category_id: categoriaId || null,
            account_id: contaId,
            is_fixed: tipoRepeticao === 'todoMes',
            total_occurrences: tipoRepeticao === 'quantidade' ? totalOcorrencias : null,
            start_date: data,
          })
          .select('id')
          .single()

        if (errRule) throw errRule
        recurringRuleId = rule?.id || null
      }

      const hojeIso = getHojeISO()
      const registros = Array.from({ length: totalOcorrencias }, (_, idx) => {
        const p = adicionarMeses(anoIni, mesIni, idx)
        const dataOcorrencia =
          idx === 0 ? data : montarDataDiaNoMes(p.year, p.month, diaIni || 1)

        const ehEfetivado = idx === 0 && statusEfetivado
        let statusDb: string
        if (ehEfetivado) {
          statusDb = tipo === 'Receita' ? 'recebido' : 'pago'
        } else if (tipo === 'Receita') {
          statusDb = dataOcorrencia < hojeIso ? 'pendente' : 'a_receber'
        } else {
          statusDb = dataOcorrencia < hojeIso ? 'atrasado' : 'a_vencer'
        }

        const mostrarEmPlanejamento = repetir || !ehEfetivado

        return {
          user_id: userId,
          kind: kindDb,
          description: descricao.trim(),
          amount: valorNumerico,
          date: dataOcorrencia,
          paid_date: ehEfetivado ? dataOcorrencia : null,
          status: statusDb,
          payment_method:
            tipo === 'Despesa'
              ? FORMA_PAGAMENTO_DB[formaPagamento]
              : 'transferencia',
          account_id: contaId,
          category_id: tipo === 'Investimento' ? null : categoriaId || null,
          recurring_rule_id: recurringRuleId,
          show_in_planning: mostrarEmPlanejamento,
          notes: observacao.trim() || null,
        }
      })

      const { error: errInsert } = await supabase.from('transactions').insert(registros)
      if (errInsert) throw errInsert

      setLoading(false)
      resetForm()
      onSuccess(
        totalOcorrencias > 1
          ? `Lançamento recorrente criado (${totalOcorrencias} meses projetados)!`
          : 'Movimentação salva no Supabase com sucesso!'
      )
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar movimentação.'
      setErro(msg)
      setLoading(false)
    }
  }

  const categoriaSelecionadaLabel =
    categoriasDaSecao.opcoes.find((o) => o.id === categoriaId)?.label || 'Selecione a categoria'
  const contaSelecionadaObj = contas.find((c) => c.id === contaId)
  const contaDestinoObj = contas.find((c) => c.id === contaDestinoId)

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#111827] border border-gray-800 rounded-3xl w-full max-w-xl shadow-2xl relative flex flex-col max-h-[90vh] overflow-hidden"
      >
        {/* Cabeçalho fixo */}
        <div className="p-5 pb-4 border-b border-gray-800/80 flex justify-between items-center bg-[#111827]">
          <div>
            <h2 className="text-lg font-bold text-white">Nova movimentação</h2>
            <p className="text-xs text-gray-400">
              Registre uma despesa, receita, transferência ou investimento.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo com scroll interno */}
        <div
          ref={modalBodyRef}
          className="p-5 overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full"
        >
          {/* Abas de Tipo */}
          <div className="flex bg-[#1f2937] p-1 rounded-2xl mb-4">
            {(['Despesa', 'Receita', 'Transferência', 'Investimento'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTipo(t)
                  setErro(null)
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-xl transition-all cursor-pointer ${
                  tipo === t
                    ? 'bg-[#111827] text-white shadow-md'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {erro && (
            <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{erro}</span>
            </div>
          )}

          {carregandoDados ? (
            <p className="text-xs text-gray-400 text-center py-8">
              Carregando contas, cartões e categorias...
            </p>
          ) : (
            <form id="form-movimentacao" onSubmit={handleSubmit} className="space-y-4">
              {/* 1. VALOR TOTAL + DATA DINÂMICA */}
              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Valor total (R$)
                  </label>
                  <input
                    type="text"
                    required
                    value={valor}
                    onChange={(e) => setValor(e.target.value)}
                    placeholder="0,00"
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    {LABEL_DATA_POR_TIPO[tipo]}
                  </label>
                  <input
                    type="date"
                    required
                    value={data}
                    onChange={(e) => setData(e.target.value)}
                    className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* 2. FORMA DE PAGAMENTO + CONTA/CARTÃO (Despesa) */}
              {tipo === 'Despesa' && (
                <>
                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="relative" data-custom-dropdown="true">
                      <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        Forma de pagamento
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'forma' ? null : 'forma')
                        }
                        className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer"
                      >
                        <span>{formaPagamento}</span>
                        <ChevronDown className="w-4 h-4 text-gray-400" />
                      </button>

                      {openDropdown === 'forma' && (
                        <div className="absolute left-0 right-0 mt-1 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                          {(['Pix', 'Débito', 'Crédito', 'Boleto', 'Dinheiro'] as const).map(
                            (fp) => (
                              <button
                                key={fp}
                                type="button"
                                onClick={() => {
                                  setFormaPagamento(fp)
                                  setOpenDropdown(null)
                                }}
                                className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                                  formaPagamento === fp
                                    ? 'bg-blue-600/25 text-blue-400 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700'
                                }`}
                              >
                                {fp}
                              </button>
                            )
                          )}
                        </div>
                      )}
                    </div>

                    <div className="relative" data-custom-dropdown="true">
                      <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        {ehCompraCredito ? 'Cartão' : 'Conta'}
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'contaCartao' ? null : 'contaCartao')
                        }
                        className={`w-full bg-[#1f2937] border rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer transition-colors ${
                          (!ehCompraCredito && saldoInsuficiente) ||
                          (ehCompraCredito && limiteInsuficiente)
                            ? 'border-amber-500/80 ring-1 ring-amber-500/40'
                            : 'border-gray-700/80 hover:border-gray-600'
                        }`}
                      >
                        <span className="truncate">
                          {ehCompraCredito
                            ? cartaoSelecionadoObj
                              ? `${cartaoSelecionadoObj.name} (Limite: ${formatarMoedaBR(
                                  limitesCartoes[cartaoSelecionadoObj.id] ?? 0
                                )})`
                              : 'Nenhum cartão'
                            : contaSelecionadaObj
                            ? `${contaSelecionadaObj.name} (Saldo: ${formatarMoedaBR(
                                saldosContas[contaSelecionadaObj.id] ?? 0
                              )})`
                            : 'Selecione'}
                        </span>
                        <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                      </button>

                      {openDropdown === 'contaCartao' && (
                        <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                          {ehCompraCredito ? (
                            cartoes.length === 0 ? (
                              <p className="px-3.5 py-2 text-xs text-gray-400">
                                Nenhum cartão cadastrado em /cartoes.
                              </p>
                            ) : (
                              cartoes.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => {
                                    setCartaoId(c.id)
                                    setConfirmandoSaldoNegativo(false)
                                    setOpenDropdown(null)
                                  }}
                                  className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                                    cartaoId === c.id
                                      ? 'bg-blue-600/25 text-blue-400 font-medium'
                                      : 'text-gray-200 hover:bg-gray-700'
                                  }`}
                                >
                                  <span className="truncate">{c.name}</span>
                                  <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                    Disp.: {formatarMoedaBR(limitesCartoes[c.id] ?? 0)}
                                  </span>
                                </button>
                              ))
                            )
                          ) : (
                            contas.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setContaId(c.id)
                                  setConfirmandoSaldoNegativo(false)
                                  setOpenDropdown(null)
                                }}
                                className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                                  contaId === c.id
                                    ? 'bg-blue-600/25 text-blue-400 font-medium'
                                    : 'text-gray-200 hover:bg-gray-700'
                                }`}
                              >
                                <span className="truncate">{c.name}</span>
                                <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                                  {formatarMoedaBR(saldosContas[c.id] ?? 0)}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                      {!ehCompraCredito && saldoInsuficiente && (
                        <p className="text-[10px] text-amber-400 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          Saldo insuficiente nesta conta (faltam{' '}
                          {formatarMoedaBR(valorNumerico - saldoOrigemAtual)}).
                        </p>
                      )}
                      {ehCompraCredito && limiteInsuficiente && (
                        <p className="text-[10px] text-amber-400 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          Valor acima do limite disponível (excede em{' '}
                          {formatarMoedaBR(valorNumerico - limiteCartaoAtual)}).
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Opções exclusivas de CRÉDITO */}
                  {ehCompraCredito && cartaoSelecionadoObj && datasFaturaPreview && (
                    <div className="space-y-3">
                      <div className="bg-[#1f2937]/60 border border-gray-700/50 rounded-2xl p-3 text-xs space-y-2">
                        <div className="flex justify-between items-center">
                          <div>
                            <p className="text-white font-medium">
                              Fatura: {cartaoSelecionadoObj.name} •{' '}
                              {MESES_PT[mesFaturaPreview - 1]}/{anoFaturaPreview}
                            </p>
                            <p className="text-[10px] text-gray-400">
                              Fecha {datasFaturaPreview.fechamentoLabel} • Vence{' '}
                              {datasFaturaPreview.vencimentoLabel} • Entra na linha de Cartões do Orçamento
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setEscolherFaturaManual((prev) => !prev)}
                            className="text-blue-400 hover:underline text-[11px] font-medium cursor-pointer shrink-0 ml-2"
                          >
                            {escolherFaturaManual ? 'Usar automática' : 'Escolher manual'}
                          </button>
                        </div>

                        {escolherFaturaManual && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <div className="relative" data-custom-dropdown="true">
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenDropdown(openDropdown === 'fatMes' ? null : 'fatMes')
                                }
                                className="w-full bg-[#111827] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white flex justify-between items-center cursor-pointer"
                              >
                                <span>{MESES_PT[faturaManualMes - 1]}</span>
                                <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                              </button>
                              {openDropdown === 'fatMes' && (
                                <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-lg shadow-xl py-1 z-40">
                                  {MESES_PT.map((m, i) => (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => {
                                        setFaturaManualMes(i + 1)
                                        setOpenDropdown(null)
                                      }}
                                      className="w-full text-left px-3 py-1.5 text-xs text-gray-200 hover:bg-gray-700 cursor-pointer"
                                    >
                                      {m}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            <input
                              type="number"
                              value={faturaManualAno}
                              onChange={(e) =>
                                setFaturaManualAno(parseInt(e.target.value) || 2026)
                              }
                              className="w-full bg-[#111827] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white text-center"
                            />
                          </div>
                        )}
                      </div>

                      {/* Assinatura / Recorrente mensal no cartão */}
                      <div className="bg-[#0d1322] border border-gray-800 rounded-2xl p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div>
                            <span className="text-xs font-medium text-gray-200 block">
                              Assinatura / Recorrente no cartão
                            </span>
                            <span className="text-[10px] text-gray-500">
                              Para streamings, apps e cobranças que repetem todo mês na fatura.
                            </span>
                          </div>
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              checked={assinaturaCartao}
                              onChange={(e) => {
                                const ativo = e.target.checked
                                setAssinaturaCartao(ativo)
                                if (ativo) {
                                  setQtdParcelas('1')
                                  setIsParcelaPersonalizada(false)
                                }
                              }}
                              className="sr-only peer"
                            />
                            <div className="w-9 h-5 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                          </label>
                        </div>

                        {assinaturaCartao && (
                          <div className="bg-[#1f2937]/50 p-3 rounded-xl space-y-2 text-xs">
                            <div className="flex gap-4">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="tipoAssinaturaCartao"
                                  checked={tipoAssinaturaCartao === 'todoMes'}
                                  onChange={() => setTipoAssinaturaCartao('todoMes')}
                                  className="text-blue-600"
                                />
                                <span className="text-gray-200">Todo mês (24 meses)</span>
                              </label>
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="tipoAssinaturaCartao"
                                  checked={tipoAssinaturaCartao === 'quantidade'}
                                  onChange={() => setTipoAssinaturaCartao('quantidade')}
                                  className="text-blue-600"
                                />
                                <span className="text-gray-200">Definir quantidade</span>
                              </label>
                            </div>

                            {tipoAssinaturaCartao === 'quantidade' && (
                              <div className="flex items-center justify-between pt-1">
                                <span className="text-gray-400">Quantos meses repetir?</span>
                                <input
                                  type="number"
                                  min="2"
                                  max="60"
                                  value={mesesAssinaturaCartao}
                                  onChange={(e) => setMesesAssinaturaCartao(e.target.value)}
                                  className="w-20 bg-[#111827] border border-gray-700 rounded-lg px-2 py-1 text-white text-center"
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Parcelamento (oculto quando for Assinatura mensal) */}
                      {!assinaturaCartao && (
                        <div data-custom-dropdown="true">
                          <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                            Parcelamento
                          </label>
                          {!isParcelaPersonalizada ? (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() =>
                                  setOpenDropdown(openDropdown === 'parcelas' ? null : 'parcelas')
                                }
                                className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex justify-between items-center cursor-pointer"
                              >
                                <span>
                                  {numParcelas}x de {formatarMoedaBR(valorParcelaNum)}
                                  {numParcelas > 1
                                    ? ` (Total: ${formatarMoedaBR(valorNumerico)})`
                                    : ' (À vista)'}
                                </span>
                                <ChevronDown className="w-4 h-4 text-gray-400" />
                              </button>

                              {openDropdown === 'parcelas' && (
                                <div className="absolute left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                                  {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                                    <button
                                      key={n}
                                      type="button"
                                      onClick={() => {
                                        setQtdParcelas(String(n))
                                        setOpenDropdown(null)
                                      }}
                                      className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer ${
                                        numParcelas === n
                                          ? 'bg-blue-600/25 text-blue-400 font-medium'
                                          : 'text-gray-200 hover:bg-gray-700'
                                      }`}
                                    >
                                      {n}x de {formatarMoedaBR(valorNumerico / n)}
                                      {n === 1 ? ' (À vista)' : ''}
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsParcelaPersonalizada(true)
                                      setOpenDropdown(null)
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs text-blue-400 hover:bg-gray-700 border-t border-gray-700 cursor-pointer"
                                  >
                                    Outro número de parcelas...
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex gap-2 items-center">
                              <input
                                type="number"
                                min="1"
                                max="99"
                                value={qtdParcelas}
                                onChange={(e) => setQtdParcelas(e.target.value)}
                                className="flex-1 bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => setIsParcelaPersonalizada(false)}
                                className="text-xs text-blue-400 hover:underline px-2 cursor-pointer"
                              >
                                Voltar lista
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Compra de terceiro / Dividir valor */}
                      <div className="bg-[#0d1322] border border-gray-800 rounded-2xl p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-gray-200 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-blue-400" />
                            Compra de terceiro / Dividir valor
                          </span>
                          <label className="relative inline-flex items-center cursor-pointer">
                            <input
                              type="checkbox"
                              checked={temTerceiro}
                              onChange={(e) => setTemTerceiro(e.target.checked)}
                              className="sr-only peer"
                            />
                            <div className="w-9 h-5 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                          </label>
                        </div>

                        {temTerceiro && (
                          <div className="space-y-2.5 pt-1 text-xs">
                            <label className="flex items-center gap-2 text-gray-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={terceiroTotal}
                                onChange={(e) => setTerceiroTotal(e.target.checked)}
                                className="rounded bg-gray-800 border-gray-600 text-blue-600 cursor-pointer"
                              />
                              <span>
                                100% da compra é de terceiro ({formatarMoedaBR(valorNumerico)})
                              </span>
                            </label>

                            <div className="grid grid-cols-2 gap-2.5">
                              {!terceiroTotal && (
                                <div>
                                  <label className="block text-[10px] text-gray-400 mb-1">
                                    Valor do terceiro (R$)
                                  </label>
                                  <input
                                    type="text"
                                    value={valorTerceiro}
                                    onChange={(e) => setValorTerceiro(e.target.value)}
                                    placeholder="0,00"
                                    className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                  />
                                </div>
                              )}
                              <div className={terceiroTotal ? 'col-span-2' : ''}>
                                <label className="block text-[10px] text-gray-400 mb-1">
                                  Quem vai pagar?
                                </label>
                                <input
                                  type="text"
                                  value={nomeTerceiro}
                                  onChange={(e) => setNomeTerceiro(e.target.value)}
                                  placeholder="Ex: Mãe, João, Amigo..."
                                  className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                />
                              </div>
                            </div>

                            <label className="flex items-center gap-2 text-gray-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={gerarAReceberPlanejamento}
                                onChange={(e) => setGerarAReceberPlanejamento(e.target.checked)}
                                className="rounded bg-gray-800 border-gray-600 text-blue-600 cursor-pointer"
                              />
                              <span>Gerar &ldquo;A receber&rdquo; automaticamente em Planejamento</span>
                            </label>

                            <p className="text-[10px] text-blue-400">
                              Sua parte após terceiro:{' '}
                              <strong>
                                {formatarMoedaBR(
                                  Math.max(0, valorNumerico - valorTerceiroNumerico - valorProvisaoNumerico)
                                )}
                              </strong>
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Abater com provisão / reserva (Gasolina, Manut. Carro, Tablet, etc.) */}
                      <div className="pt-2 border-t border-gray-800/80 space-y-2">
                        <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={temProvisao}
                            onChange={(e) => {
                              const checked = e.target.checked
                              setTemProvisao(checked)
                              if (checked && !provisaoOrigemId) {
                                if (reservas.length > 0) {
                                  setProvisaoOrigemTipo('reserva')
                                  setProvisaoOrigemId(reservas[0].id)
                                } else if (contas.length > 0) {
                                  setProvisaoOrigemTipo('conta')
                                  setProvisaoOrigemId(contas[0].id)
                                }
                              }
                            }}
                            className="rounded bg-gray-800 border-gray-600 text-violet-500 cursor-pointer"
                          />
                          <PiggyBank className="w-3.5 h-3.5 text-violet-400" />
                          <span>Abater com provisão / reserva (já separado)</span>
                        </label>

                        {temProvisao && (
                          <div className="pl-5 space-y-2.5 text-xs">
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setProvisaoTotal(true)}
                                className={`flex-1 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                  provisaoTotal
                                    ? 'bg-violet-600/20 border-violet-500/40 text-violet-300'
                                    : 'bg-[#1f2937] border-gray-700 text-gray-400'
                                }`}
                              >
                                Total (100% da minha parte)
                              </button>
                              <button
                                type="button"
                                onClick={() => setProvisaoTotal(false)}
                                className={`flex-1 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                                  !provisaoTotal
                                    ? 'bg-violet-600/20 border-violet-500/40 text-violet-300'
                                    : 'bg-[#1f2937] border-gray-700 text-gray-400'
                                }`}
                              >
                                Valor parcial
                              </button>
                            </div>

                            {!provisaoTotal && (
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-1">
                                  Quanto abater com provisão? (R$)
                                </label>
                                <input
                                  type="text"
                                  value={valorProvisao}
                                  onChange={(e) => setValorProvisao(e.target.value)}
                                  placeholder="0,00"
                                  className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                />
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] text-gray-400 mb-1">
                                  Tipo de origem
                                </label>
                                <div className="flex bg-[#1f2937] p-0.5 rounded-lg border border-gray-700 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setProvisaoOrigemTipo('reserva')
                                      setProvisaoOrigemId(reservas[0]?.id || '')
                                    }}
                                    className={`flex-1 py-1 rounded-md font-medium cursor-pointer ${
                                      provisaoOrigemTipo === 'reserva'
                                        ? 'bg-violet-600/30 text-violet-200'
                                        : 'text-gray-400 hover:text-white'
                                    }`}
                                  >
                                    Reserva
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setProvisaoOrigemTipo('conta')
                                      setProvisaoOrigemId(contas[0]?.id || '')
                                    }}
                                    className={`flex-1 py-1 rounded-md font-medium cursor-pointer ${
                                      provisaoOrigemTipo === 'conta'
                                        ? 'bg-violet-600/30 text-violet-200'
                                        : 'text-gray-400 hover:text-white'
                                    }`}
                                  >
                                    Conta
                                  </button>
                                </div>
                              </div>

                              <div>
                                <label className="block text-[10px] text-gray-400 mb-1">
                                  {provisaoOrigemTipo === 'reserva'
                                    ? 'Qual reserva?'
                                    : 'Qual conta?'}
                                </label>
                                <select
                                  value={provisaoOrigemId}
                                  onChange={(e) => setProvisaoOrigemId(e.target.value)}
                                  className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-violet-500"
                                >
                                  {provisaoOrigemTipo === 'reserva' ? (
                                    reservas.length === 0 ? (
                                      <option value="">Nenhuma reserva criada</option>
                                    ) : (
                                      reservas.map((r) => (
                                        <option key={r.id} value={r.id}>
                                          {r.name} ({formatarMoedaBR(saldosReservas[r.id] ?? 0)})
                                        </option>
                                      ))
                                    )
                                  ) : (
                                    contas.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name} ({formatarMoedaBR(saldosContas[c.id] ?? 0)})
                                      </option>
                                    ))
                                  )}
                                </select>
                              </div>
                            </div>

                            {provisaoMesmaContaCartao ? (
                              <p className="text-[10px] text-gray-400">
                                O dinheiro já está na conta vinculada ao cartão — vai abater da sua
                                parte estimada sem gerar transferência extra.
                              </p>
                            ) : (
                              <label className="flex items-center gap-2 text-gray-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={gerarCoberturaPlanejamento}
                                  onChange={(e) => setGerarCoberturaPlanejamento(e.target.checked)}
                                  className="rounded bg-gray-800 border-gray-600 text-violet-500 cursor-pointer"
                                />
                                <span>
                                  {provisaoOrigemTipo === 'reserva'
                                    ? 'Gerar resgate de cobertura no vencimento (Planejamento)'
                                    : 'Gerar transferência prevista no vencimento (Planejamento)'}
                                </span>
                              </label>
                            )}

                            <p className="text-[10px] text-violet-300">
                              Abatido por provisão:{' '}
                              <strong>{formatarMoedaBR(valorProvisaoNumerico)}</strong> • Sua parte
                              líquida no orçamento:{' '}
                              <strong className="text-blue-300">
                                {formatarMoedaBR(
                                  Math.max(
                                    0,
                                    valorNumerico - valorTerceiroNumerico - valorProvisaoNumerico
                                  )
                                )}
                              </strong>
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* 2b. CONTA PARA RECEITA ou INVESTIMENTO */}
              {(tipo === 'Receita' || tipo === 'Investimento') && (
                <div className="relative" data-custom-dropdown="true">
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    {tipo === 'Receita' ? 'Conta de destino' : 'Conta de origem (saída do dinheiro)'}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenDropdown(openDropdown === 'contaUnica' ? null : 'contaUnica')
                    }
                    className={`w-full bg-[#1f2937] border rounded-xl px-3.5 py-2.5 text-white text-xs flex justify-between items-center cursor-pointer transition-colors ${
                      tipo === 'Investimento' && saldoInsuficiente
                        ? 'border-amber-500/80 ring-1 ring-amber-500/40'
                        : 'border-gray-700/80 hover:border-gray-600'
                    }`}
                  >
                    <span className="truncate">
                      {contaSelecionadaObj
                        ? `${contaSelecionadaObj.name} (Saldo: ${formatarMoedaBR(
                            saldosContas[contaSelecionadaObj.id] ?? 0
                          )})`
                        : 'Selecione a conta'}
                    </span>
                    <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                  </button>
                  {openDropdown === 'contaUnica' && (
                    <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                      {contas.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setContaId(c.id)
                            setConfirmandoSaldoNegativo(false)
                            setOpenDropdown(null)
                          }}
                          className={`w-full text-left px-3.5 py-2 text-xs cursor-pointer flex justify-between gap-2 ${
                            contaId === c.id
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
                  {tipo === 'Investimento' && saldoInsuficiente && (
                    <p className="text-[10px] text-amber-400 mt-1 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      Saldo insuficiente nesta conta (faltam{' '}
                      {formatarMoedaBR(valorNumerico - saldoOrigemAtual)}).
                    </p>
                  )}
                  {tipo === 'Investimento' && (
                    <p className="text-[10px] text-gray-400 mt-1">
                      Sai do saldo da conta escolhida e entra em Orçamento → Reservas → Investimentos.
                    </p>
                  )}
                </div>
              )}

              {/* 2c. ORIGEM E DESTINO PARA TRANSFERÊNCIA */}
              {tipo === 'Transferência' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="relative" data-custom-dropdown="true">
                      <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        Conta de origem
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'transfOrig' ? null : 'transfOrig')
                        }
                        className={`w-full bg-[#1f2937] border rounded-xl px-3.5 py-2.5 text-white text-xs flex justify-between items-center cursor-pointer transition-colors ${
                          saldoInsuficiente
                            ? 'border-amber-500/80 ring-1 ring-amber-500/40'
                            : 'border-gray-700/80 hover:border-gray-600'
                        }`}
                      >
                        <span className="truncate">
                          {contaSelecionadaObj
                            ? `${contaSelecionadaObj.name} (${formatarMoedaBR(
                                saldosContas[contaSelecionadaObj.id] ?? 0
                              )})`
                            : 'Selecione'}
                        </span>
                        <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                      </button>
                      {openDropdown === 'transfOrig' && (
                        <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                          {contas.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setContaId(c.id)
                                setConfirmandoSaldoNegativo(false)
                                setOpenDropdown(null)
                              }}
                              className="w-full text-left px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-700 cursor-pointer flex justify-between gap-2"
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

                    <div className="relative" data-custom-dropdown="true">
                      <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                        Conta de destino
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'transfDest' ? null : 'transfDest')
                        }
                        className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex justify-between items-center cursor-pointer"
                      >
                        <span className="truncate">{contaDestinoObj?.name || 'Selecione'}</span>
                        <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                      </button>
                      {openDropdown === 'transfDest' && (
                        <div className="absolute left-0 right-0 mt-1 max-h-44 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30">
                          {contas.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setContaDestinoId(c.id)
                                setOpenDropdown(null)
                              }}
                              className="w-full text-left px-3.5 py-2 text-xs text-gray-200 hover:bg-gray-700 cursor-pointer"
                            >
                              {c.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="text-[10px] text-gray-400">
                    Transferência entre suas contas não afeta o Orçamento Mensal.
                  </p>
                </div>
              )}

              {/* 3. CATEGORIA / LINHA DO ORÇAMENTO (Receita e Despesa EXCETO Crédito) */}
              {mostrarCategoria && (
                <div data-custom-dropdown="true">
                  <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                    Categoria / Linha do Orçamento
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDropdown(openDropdown === 'categoria' ? null : 'categoria')
                        }
                        className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-xs flex items-center justify-between cursor-pointer hover:border-gray-600"
                      >
                        <span className="truncate">{categoriaSelecionadaLabel}</span>
                        <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                      </button>

                      {openDropdown === 'categoria' && (
                        <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl py-1 z-30 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-600 [&::-webkit-scrollbar-thumb]:rounded-full">
                          {categoriasDaSecao.opcoes.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setCategoriaId(opt.id)
                                setOpenDropdown(null)
                              }}
                              className={`w-full text-left px-3.5 py-2 text-xs transition-colors cursor-pointer ${
                                opt.isChild ? 'pl-6' : 'font-medium'
                              } ${
                                categoriaId === opt.id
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
                      onClick={() => setIsCriandoCategoria((prev) => !prev)}
                      className="bg-gray-800 hover:bg-gray-700 text-blue-400 px-3.5 rounded-xl text-xs font-medium border border-gray-700 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" /> Nova
                    </button>
                  </div>

                  {isCriandoCategoria && (
                    <div className="mt-2 bg-[#0d1322] border border-blue-500/30 rounded-xl p-3 space-y-2">
                      <p className="text-[11px] font-semibold text-blue-300">
                        Criar nova linha/sublinha no Orçamento ({tipo})
                      </p>
                      <input
                        type="text"
                        value={novaCatNome}
                        onChange={(e) => setNovaCatNome(e.target.value)}
                        placeholder="Nome (ex: Copasa, Pets, Bônus...)"
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500"
                      />
                      <div className="relative" data-custom-dropdown="true">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenDropdown(openDropdown === 'novaCatPai' ? null : 'novaCatPai')
                          }
                          className="w-full bg-[#1f2937] border border-gray-700 rounded-lg px-3 py-1.5 text-xs text-gray-200 flex items-center justify-between cursor-pointer"
                        >
                          <span>
                            {novaCatPaiId
                              ? `Sublinha de: ${
                                  categoriasDaSecao.pais.find((p) => p.id === novaCatPaiId)?.name
                                }`
                              : 'Linha principal (sem grupo pai)'}
                          </span>
                          <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
                        </button>
                        {openDropdown === 'novaCatPai' && (
                          <div className="absolute left-0 right-0 mt-1 max-h-40 overflow-y-auto bg-[#1f2937] border border-gray-700 rounded-lg shadow-xl py-1 z-40">
                            <button
                              type="button"
                              onClick={() => {
                                setNovaCatPaiId('')
                                setOpenDropdown(null)
                              }}
                              className="w-full text-left px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700 cursor-pointer"
                            >
                              Linha principal (sem grupo pai)
                            </button>
                            {categoriasDaSecao.pais.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  setNovaCatPaiId(p.id)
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
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setIsCriandoCategoria(false)}
                          className="px-3 py-1 text-[11px] text-gray-400 hover:text-white cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={handleCriarCategoriaRapida}
                          className="px-3 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[11px] font-medium cursor-pointer"
                        >
                          Adicionar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 4. DESCRIÇÃO */}
              <div>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Descrição
                </label>
                <input
                  type="text"
                  required
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder={
                    tipo === 'Investimento'
                      ? 'Ex: Aporte Rico • Tesouro Selic, FIIs...'
                      : tipo === 'Receita'
                      ? 'Ex: Salário, Freela...'
                      : 'Ex: Supermercado, gasolina, aluguel...'
                  }
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2.5 text-white text-sm focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* 5. LINHA SEPARADORA + REPETIR MOVIMENTAÇÃO (Recorrente) */}
              {tipo !== 'Transferência' && !ehCompraCredito && (
                <div className="border-t border-gray-800 pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <span className="text-xs font-medium text-gray-200 block">
                        Repetir movimentação (Recorrente)
                      </span>
                      <span className="text-[10px] text-gray-500">
                        Projeta automaticamente em Planejamento e no Orçamento Mensal.
                      </span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={repetir}
                        onChange={(e) => setRepetir(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                    </label>
                  </div>

                  {repetir && (
                    <div className="bg-[#1f2937]/50 p-3 rounded-xl space-y-2.5 text-xs">
                      <div className="flex gap-4">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="tipoRepeticao"
                            checked={tipoRepeticao === 'todoMes'}
                            onChange={() => setTipoRepeticao('todoMes')}
                            className="text-blue-600"
                          />
                          <span className="text-gray-200">Todo mês (24 meses)</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="radio"
                            name="tipoRepeticao"
                            checked={tipoRepeticao === 'quantidade'}
                            onChange={() => setTipoRepeticao('quantidade')}
                            className="text-blue-600"
                          />
                          <span className="text-gray-200">Definir quantidade</span>
                        </label>
                      </div>

                      {tipoRepeticao === 'quantidade' && (
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-gray-400">Quantos meses repetir?</span>
                          <input
                            type="number"
                            min="2"
                            max="60"
                            value={vezesRepetir}
                            onChange={(e) => setVezesRepetir(e.target.value)}
                            className="w-20 bg-[#111827] border border-gray-700 rounded-lg px-2 py-1 text-white text-center"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 6. OBSERVAÇÃO (OPCIONAL) */}
              <div className={ehCompraCredito || tipo === 'Transferência' ? 'border-t border-gray-800 pt-3' : ''}>
                <label className="block text-[11px] font-medium text-gray-400 uppercase tracking-wider mb-1">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  value={observacao}
                  onChange={(e) => setObservacao(e.target.value)}
                  placeholder="Adicionar uma observação..."
                  className="w-full bg-[#1f2937] border border-gray-700/80 rounded-xl px-3.5 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* 7. POR ÚLTIMO: JÁ PAGO / JÁ RECEBIDO / EFETIVADO (nunca exibido para Crédito, começa desmarcado) */}
              {!ehCompraCredito && (
                <div className="flex items-center justify-between bg-[#1f2937]/50 border border-gray-700/60 p-3 rounded-2xl">
                  <div>
                    <span className="text-xs font-medium text-white block">
                      {tipo === 'Receita'
                        ? 'Já recebido'
                        : tipo === 'Despesa'
                        ? 'Já pago'
                        : 'Efetivado na conta'}
                    </span>
                    <span className="text-[10px] text-gray-400">
                      {statusEfetivado
                        ? 'Altera o saldo real da conta imediatamente.'
                        : 'Ficará previsto (pendente) e entra apenas no saldo projetado.'}
                    </span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={statusEfetivado}
                      onChange={(e) => setStatusEfetivado(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
                  </label>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Alerta de confirmação quando "Já pago" vai deixar a conta negativa OU compra excede limite do cartão */}
        {confirmandoSaldoNegativo && (contaSelecionadaObj || cartaoSelecionadoObj) && (
          <div className="mx-5 mb-2 bg-amber-500/15 border border-amber-500/40 rounded-2xl p-3 text-xs text-amber-200 space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                {ehCompraCredito && cartaoSelecionadoObj ? (
                  <>
                    <p className="font-semibold text-amber-300">
                      Limite insuficiente no cartão {cartaoSelecionadoObj.name}
                    </p>
                    <p className="text-[11px] text-amber-200/90 mt-0.5">
                      O limite disponível é de{' '}
                      <strong>{formatarMoedaBR(limiteCartaoAtual)}</strong> e esta compra de{' '}
                      <strong>{formatarMoedaBR(valorNumerico)}</strong> excede o limite em{' '}
                      <strong>{formatarMoedaBR(valorNumerico - limiteCartaoAtual)}</strong>. Deseja lançar mesmo assim?
                    </p>
                  </>
                ) : (
                  contaSelecionadaObj && (
                    <>
                      <p className="font-semibold text-amber-300">
                        Saldo insuficiente na conta selecionada
                      </p>
                      <p className="text-[11px] text-amber-200/90 mt-0.5">
                        A conta <strong>{contaSelecionadaObj.name}</strong> tem{' '}
                        <strong>{formatarMoedaBR(saldoOrigemAtual)}</strong> e ficará em{' '}
                        <strong>{formatarMoedaBR(saldoOrigemAtual - valorNumerico)}</strong>. Deseja confirmar o pagamento mesmo assim?
                      </p>
                    </>
                  )
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmandoSaldoNegativo(false)}
                className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-[11px] font-medium cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="submit"
                form="form-movimentacao"
                disabled={loading}
                className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-gray-950 rounded-lg text-[11px] font-bold cursor-pointer"
              >
                {loading ? 'Salvando...' : 'Confirmar mesmo assim'}
              </button>
            </div>
          </div>
        )}

        {/* Rodapé fixo */}
        <div className="p-5 pt-3.5 border-t border-gray-800/80 flex gap-3 bg-[#111827]">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2.5 rounded-xl text-sm transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="form-movimentacao"
            disabled={loading || carregandoDados}
            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl text-sm transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
          >
            {loading
              ? 'Salvando...'
              : confirmandoSaldoNegativo
              ? 'Confirmar mesmo assim'
              : 'Salvar'}
          </button>
        </div>
      </div>
    </div>
  )
}
