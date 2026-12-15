'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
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
  adicionarMeses,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarDataCurtaBR,
  getDatasFatura,
  getImpactoTransacaoNaConta,
  getUltimoDiaMesISO,
  isStatusEfetivado,
} from '@/lib/monex-helpers'
import { AlertCircle, CheckCircle2, MoreVertical, RotateCcw, X } from 'lucide-react'

const MESES_CURTOS = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
]

function formatarMoeda(valor: number, comCentavos = false): string {
  return valor.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: comCentavos ? 2 : 0,
    maximumFractionDigits: comCentavos ? 2 : 0,
  })
}

function getCorProgressoReserva(pct: number): string {
  if (pct < 25) return 'bg-gradient-to-r from-red-500 to-orange-500'
  if (pct < 45) return 'bg-gradient-to-r from-orange-500 via-amber-400 to-yellow-400'
  if (pct < 65) return 'bg-gradient-to-r from-sky-500 to-blue-500'
  if (pct < 80) return 'bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400'
  return 'bg-gradient-to-r from-emerald-500 to-green-400'
}

export default function DashboardPage() {
  const router = useRouter()
  const [isModalOpen, setIsModalOpen] = useState(false)

  // Inicialização estática segura para cacheComponents do Next.js 16; ajustada no useEffect
  const [mesCorrenteReal, setMesCorrenteReal] = useState(0)
  const [anoCorrenteReal, setAnoCorrenteReal] = useState(2026)
  const [mesSelecionado, setMesSelecionado] = useState(0)
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [periodoInicializado, setPeriodoInicializado] = useState(false)

  const [loading, setLoading] = useState(true)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [contas, setContas] = useState<DbAccount[]>([])
  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])
  const [reservas, setReservas] = useState<DbReserve[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])

  // Filtro de contas somadas no card "Saldo em contas"
  const [isFiltroContasOpen, setIsFiltroContasOpen] = useState(false)
  const [contasConsideradas, setContasConsideradas] = useState<Record<string, boolean>>({})
  const filtroContasRef = useRef<HTMLDivElement>(null)

  // Tooltip do gráfico de Evolução Financeira
  const [barraHoverIdx, setBarraHoverIdx] = useState<number | null>(null)

  useEffect(() => {
    const agora = new Date()
    const m = agora.getMonth()
    const a = agora.getFullYear()
    setMesCorrenteReal(m)
    setAnoCorrenteReal(a)
    setMesSelecionado(m)
    setAnoSelecionado(a)
    setPeriodoInicializado(true)
  }, [])

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (filtroContasRef.current && !filtroContasRef.current.contains(event.target as Node)) {
        setIsFiltroContasOpen(false)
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

    const [resContas, resCartoes, resFaturas, resTx, resRes, resCats] = await Promise.all([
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
      supabase
        .from('reserves')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase
        .from('budget_categories')
        .select('*')
        .eq('is_archived', false),
    ])

    if (resContas.error) setErroGeral(resContas.error.message)
    else {
      const listaContas = (resContas.data as DbAccount[]) ?? []
      setContas(listaContas)
      setContasConsideradas((prev) => {
        const next: Record<string, boolean> = {}
        listaContas.forEach((c) => {
          next[c.id] = prev[c.id] !== undefined ? prev[c.id] : c.include_in_total
        })
        return next
      })
    }

    if (!resCartoes.error) setCartoes((resCartoes.data as DbCreditCard[]) ?? [])
    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])
    if (!resTx.error) setTransacoes((resTx.data as DbTransaction[]) ?? [])
    if (!resRes.error) setReservas((resRes.data as DbReserve[]) ?? [])
    if (!resCats.error) setCategorias((resCats.data as DbBudgetCategory[]) ?? [])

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

  const mapaFaturasPorId = useMemo(() => {
    const m: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      m[f.id] = f
    })
    return m
  }, [faturas])

  const mapaCategoriasPorId = useMemo(() => {
    const m: Record<string, DbBudgetCategory> = {}
    categorias.forEach((c) => {
      m[c.id] = c
    })
    return m
  }, [categorias])

  // Helper: despesa total de cartões no mês (100% idêntico ao Orçamento Mensal:
  // Sua parte das faturas vencendo no mês + adiantamentos realizados no mês)
  const getDespesaCartoesNoMes = useCallback(
    (year: number, month1To12: number): number => {
      const periodoRef = adicionarMeses(year, month1To12, -1)
      const prefixoMes = `${year}-${String(month1To12).padStart(2, '0')}`
      let total = 0

      cartoes.forEach((card) => {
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

        let compras = 0
        let estornos = 0
        let terceiros = 0
        let adiantamentosDaFatura = 0
        let adiantamentosPagosNesteMes = 0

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
            const val = Number(tx.amount) || 0
            const inv = tx.invoice_id ? mapaFaturasPorId[tx.invoice_id] : undefined
            const ehAdiantamentoTx =
              tx.notes === 'adiantamento' ||
              (inv?.closing_date ? tx.date < inv.closing_date : false)

            // 1) Adiantamento que abate a fatura de referência deste ciclo
            const pertenceCiclo =
              (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) ||
              (inv &&
                inv.reference_year === periodoRef.year &&
                inv.reference_month === periodoRef.month)
            if (pertenceCiclo && (tx.notes === 'adiantamento' || tx.date < fechamentoIso)) {
              adiantamentosDaFatura += val
            }

            // 2) Adiantamento cuja data de pagamento caiu neste mês
            if (ehAdiantamentoTx && tx.date.startsWith(prefixoMes)) {
              adiantamentosPagosNesteMes += val
            }
          }
        })

        const faturaAtual = Math.max(0, compras - estornos - adiantamentosDaFatura)
        const suaParte = Math.max(0, faturaAtual - terceiros)
        total += suaParte + adiantamentosPagosNesteMes
      })

      return total
    },
    [cartoes, faturas, transacoes, mapaFaturasPorId]
  )

  // Helper: receitas e despesas de um mês (alinhado 100% ao Orçamento Mensal)
  const getTotaisMes = useCallback(
    (year: number, month1To12: number) => {
      const prefixo = `${year}-${String(month1To12).padStart(2, '0')}`
      let receitas = 0
      let receitasRecebidas = 0
      let despesasSemCartao = 0

      transacoes.forEach((tx) => {
        if (!tx.date.startsWith(prefixo)) return
        const val = Number(tx.amount) || 0

        if (tx.kind === 'receita') {
          receitas += val
          if (isStatusEfetivado(tx.status)) receitasRecebidas += val
        } else if (tx.kind === 'despesa' && tx.payment_method !== 'credito') {
          despesasSemCartao += val
        }
      })

      const despesasCartoes = getDespesaCartoesNoMes(year, month1To12)
      return {
        receitas,
        receitasRecebidas,
        despesasSemCartao,
        despesasCartoes,
        despesas: despesasSemCartao + despesasCartoes,
      }
    },
    [transacoes, getDespesaCartoesNoMes]
  )

  const estaNoMesAtual =
    mesSelecionado === mesCorrenteReal && anoSelecionado === anoCorrenteReal

  // Contas com saldo real atual para o dropdown do card "Saldo em contas"
  const contasComSaldoReal = useMemo(() => {
    return contas.map((c) => ({
      ...c,
      saldoReal: calcularSaldoRealConta(c, transacoes),
    }))
  }, [contas, transacoes])

  // Card 1: Saldo em contas (real no mês atual, fechamento em meses passados, projetado em meses futuros)
  const saldoContasExibido = useMemo(() => {
    const contasAtivas = contasComSaldoReal.filter((c) => contasConsideradas[c.id])
    const fimMesIso = getUltimoDiaMesISO(anoSelecionado, mesSelecionado + 1)
    const offset =
      (anoSelecionado - anoCorrenteReal) * 12 + (mesSelecionado - mesCorrenteReal)

    if (offset === 0) {
      const totalReal = contasAtivas.reduce((acc, c) => acc + c.saldoReal, 0)
      const prefixoAtual = `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
      let variacaoMes = 0
      transacoes.forEach((tx) => {
        if (!tx.date.startsWith(prefixoAtual) || !isStatusEfetivado(tx.status)) return
        contasAtivas.forEach((c) => {
          variacaoMes += getImpactoTransacaoNaConta(tx, c.id)
        })
      })
      const sinal = variacaoMes >= 0 ? '+' : '-'
      return {
        valor: totalReal,
        prefixoLegenda: 'Saldo real atual',
        variacaoLegenda: `${sinal} ${formatarMoeda(Math.abs(variacaoMes), true)} no mês`,
        corVariacao: variacaoMes >= 0 ? 'text-emerald-400' : 'text-rose-400',
        corLegenda: 'text-gray-400',
      }
    }

    if (offset < 0) {
      // Fechamento efetivado até o último dia do mês passado
      const totalFechamento = contasAtivas.reduce((acc, c) => {
        const base = Number(c.initial_balance) || 0
        const soma = transacoes.reduce((s, tx) => {
          if (!isStatusEfetivado(tx.status) || tx.date > fimMesIso) return s
          return s + getImpactoTransacaoNaConta(tx, c.id)
        }, base)
        return acc + soma
      }, 0)

      return {
        valor: totalFechamento,
        prefixoLegenda: `Fechamento de ${MESES_PT[mesSelecionado]}/${anoSelecionado}`,
        variacaoLegenda: null as string | null,
        corVariacao: '',
        corLegenda: 'text-gray-400',
      }
    }

    // Mês futuro: saldo projetado incluindo transações pendentes + saldo restante de faturas vinculadas até o fim do mês
    const totalProjetado = contasAtivas.reduce((acc, c) => {
      const base = Number(c.initial_balance) || 0
      const comTxs = transacoes.reduce((s, tx) => {
        if (tx.date > fimMesIso) return s
        return s + getImpactoTransacaoNaConta(tx, c.id)
      }, base)

      // Subtrai faturas em aberto de cartões vinculados a esta conta com vencimento <= fimMesIso
      let faturasAbertasConta = 0
      cartoes
        .filter((card) => card.linked_account_id === c.id)
        .forEach((card) => {
          const periodosVistos = new Set<string>()
          transacoes.forEach((tx) => {
            if (tx.card_id !== card.id) return
            if (tx.kind !== 'despesa' && tx.kind !== 'credito_fatura') return
            const p =
              tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
                ? {
                    year: mapaFaturasPorId[tx.invoice_id].reference_year,
                    month: mapaFaturasPorId[tx.invoice_id].reference_month,
                  }
                : calcularPeriodoFatura(tx.date, card.closing_day)
            periodosVistos.add(`${p.year}-${p.month}`)
          })

          periodosVistos.forEach((chave) => {
            const [y, m] = chave.split('-').map(Number)
            const invDb = faturas.find(
              (f) => f.card_id === card.id && f.reference_year === y && f.reference_month === m
            )
            const datas = getDatasFatura(y, m, card.closing_day, card.due_day)
            const vencIso = invDb?.due_date || datas.vencimentoIso
            if (vencIso > fimMesIso) return

            let compras = 0
            let abatimentos = 0
            transacoes.forEach((tx) => {
              if (tx.card_id !== card.id) return
              if (tx.kind === 'despesa' || tx.kind === 'credito_fatura') {
                const p =
                  tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
                    ? {
                        year: mapaFaturasPorId[tx.invoice_id].reference_year,
                        month: mapaFaturasPorId[tx.invoice_id].reference_month,
                      }
                    : calcularPeriodoFatura(tx.date, card.closing_day)
                if (p.year === y && p.month === m) {
                  if (tx.kind === 'despesa') compras += Number(tx.amount) || 0
                  else abatimentos += Number(tx.amount) || 0
                }
              } else if (tx.kind === 'pagamento_fatura' && tx.invoice_id) {
                const inv = mapaFaturasPorId[tx.invoice_id]
                if (inv && inv.reference_year === y && inv.reference_month === m) {
                  abatimentos += Number(tx.amount) || 0
                }
              }
            })

            faturasAbertasConta += Math.max(0, compras - abatimentos)
          })
        })

      return acc + (comTxs - faturasAbertasConta)
    }, 0)

    return {
      valor: totalProjetado,
      prefixoLegenda: `Saldo projetado • ${MESES_PT[mesSelecionado]}/${anoSelecionado}`,
      variacaoLegenda: null as string | null,
      corVariacao: '',
      corLegenda: 'text-blue-400',
    }
  }, [
    contasComSaldoReal,
    contasConsideradas,
    anoSelecionado,
    mesSelecionado,
    anoCorrenteReal,
    mesCorrenteReal,
    transacoes,
    cartoes,
    faturas,
    mapaFaturasPorId,
  ])

  // Todos os painéis do Dashboard calculados ao vivo do Supabase
  const dadosMes = useMemo(() => {
    if (!periodoInicializado) {
      return {
        receitasMes: 0,
        receitasRecebidas: 0,
        despesasMes: 0,
        reservasTotal: 0,
        pctMetasReservas: 0,
        qtdReservasComMeta: 0,
        pctDespesasSobreReceitas: 0,
        evolucao6Meses: [],
        maxValorGrafico: 1,
        categoriasTop: [],
        faturasMes: [],
        reservasDestaque: [],
        movimentacoesRecentes: [],
      }
    }

    const totaisAtual = getTotaisMes(anoSelecionado, mesSelecionado + 1)
    const pctDespesasSobreReceitas =
      totaisAtual.receitas > 0
        ? Math.round((totaisAtual.despesas / totaisAtual.receitas) * 100)
        : 0

    // Reservas totais + progresso das metas
    const reservasComDados = reservas.map((r) => {
      const atual = Math.max(0, calcularSaldoReserva(r.id, transacoes))
      const meta = Number(r.target_amount) || 0
      const porcentagem = meta > 0 ? Math.min(100, Math.round((atual / meta) * 100)) : 0
      return {
        id: r.id,
        nome: r.name,
        atual,
        meta,
        porcentagem,
        cor: getCorProgressoReserva(porcentagem),
      }
    })
    const reservasTotal = reservasComDados.reduce((acc, r) => acc + r.atual, 0)
    const comMeta = reservasComDados.filter((r) => r.meta > 0)
    const somaMetas = comMeta.reduce((acc, r) => acc + r.meta, 0)
    const somaAtualComMeta = comMeta.reduce((acc, r) => acc + Math.min(r.atual, r.meta), 0)
    const pctMetasReservas = somaMetas > 0 ? Math.round((somaAtualComMeta / somaMetas) * 100) : 0

    // Evolução dos últimos 6 meses terminando no mês selecionado
    const evolucao6Meses = Array.from({ length: 6 }, (_, i) => {
      const p = adicionarMeses(anoSelecionado, mesSelecionado + 1, i - 5)
      const label = `${MESES_CURTOS[p.month - 1]}/${String(p.year).slice(2)}`
      const t = getTotaisMes(p.year, p.month)
      return { label, receita: t.receitas, despesa: t.despesas }
    })

    const maxValorGrafico = Math.max(
      ...evolucao6Meses.flatMap((m) => [m.receita, m.despesa]),
      1
    )

    // Despesas por categoria (agrupadas pelo grupo pai + linha Cartões)
    const prefixoMes = `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
    const porGrupo: Record<string, { nome: string; valor: number; cor: string }> = {}

    if (totaisAtual.despesasCartoes > 0) {
      porGrupo['__cartoes__'] = {
        nome: 'Cartões',
        valor: totaisAtual.despesasCartoes,
        cor: 'bg-rose-500',
      }
    }

    transacoes.forEach((tx) => {
      if (!tx.date.startsWith(prefixoMes)) return
      if (tx.kind !== 'despesa' || tx.payment_method === 'credito') return
      const val = Number(tx.amount) || 0
      if (val <= 0) return

      let nomeGrupo = 'Outros'
      let chave = '__outros__'
      if (tx.category_id && mapaCategoriasPorId[tx.category_id]) {
        const cat = mapaCategoriasPorId[tx.category_id]
        const pai = cat.parent_id ? mapaCategoriasPorId[cat.parent_id] : cat
        if (pai) {
          nomeGrupo = pai.name
          chave = pai.id
        }
      }

      if (!porGrupo[chave]) {
        porGrupo[chave] = { nome: nomeGrupo, valor: 0, cor: 'bg-sky-400' }
      }
      porGrupo[chave].valor += val
    })

    const ordenadas = Object.values(porGrupo).sort((a, b) => b.valor - a.valor)
    const top4 = ordenadas.slice(0, 4)
    const resto = ordenadas.slice(4).reduce((acc, g) => acc + g.valor, 0)
    const listaGrupos =
      resto > 0 ? [...top4, { nome: 'Outros', valor: resto, cor: 'bg-sky-400' }] : top4

    const totalDespCat = Math.max(
      1,
      ordenadas.reduce((acc, g) => acc + g.valor, 0)
    )
    const categoriasTop = listaGrupos.map((g) => ({
      ...g,
      porcentagem: Math.round((g.valor / totalDespCat) * 100),
    }))

    // Faturas de cartões que vencem no mês selecionado (fatura de referência M-1, ex.: em Dezembro mostra fatura Nov que vence em Dez)
    const periodoFaturaVencendoNoMes = adicionarMeses(anoSelecionado, mesSelecionado + 1, -1)
    const faturasMes = cartoes.map((card) => {
      let compras = 0
      let estornos = 0
      let adiantamentos = 0
      let terceiros = 0
      const invDb = faturas.find(
        (f) =>
          f.card_id === card.id &&
          f.reference_year === periodoFaturaVencendoNoMes.year &&
          f.reference_month === periodoFaturaVencendoNoMes.month
      )
      const datas = getDatasFatura(
        periodoFaturaVencendoNoMes.year,
        periodoFaturaVencendoNoMes.month,
        card.closing_day,
        card.due_day
      )
      const fechIso = invDb?.closing_date || datas.fechamentoIso
      const vencIso = invDb?.due_date || datas.vencimentoIso

      transacoes.forEach((tx) => {
        if (tx.card_id !== card.id) return
        if (tx.kind === 'despesa' || tx.kind === 'credito_fatura') {
          const p =
            tx.invoice_id && mapaFaturasPorId[tx.invoice_id]
              ? {
                  year: mapaFaturasPorId[tx.invoice_id].reference_year,
                  month: mapaFaturasPorId[tx.invoice_id].reference_month,
                }
              : calcularPeriodoFatura(tx.date, card.closing_day)
          if (
            p.year === periodoFaturaVencendoNoMes.year &&
            p.month === periodoFaturaVencendoNoMes.month
          ) {
            if (tx.kind === 'despesa') {
              compras += Number(tx.amount) || 0
              terceiros +=
                (Number(tx.third_party_amount) || 0) + (Number(tx.provision_amount) || 0)
            } else {
              estornos += Number(tx.amount) || 0
            }
          }
        } else if (tx.kind === 'pagamento_fatura' && tx.invoice_id) {
          const inv = mapaFaturasPorId[tx.invoice_id]
          if (
            inv &&
            inv.reference_year === periodoFaturaVencendoNoMes.year &&
            inv.reference_month === periodoFaturaVencendoNoMes.month
          ) {
            if (tx.notes === 'adiantamento' || tx.date < fechIso) {
              adiantamentos += Number(tx.amount) || 0
            }
          }
        }
      })

      const faturaAtual = Math.max(0, compras - estornos - adiantamentos)
      const suaParte = Math.max(0, faturaAtual - terceiros)

      return {
        id: card.id,
        nome: card.name,
        valor: faturaAtual,
        suaParte,
        fechamento: formatarDataCurtaBR(fechIso),
        vencimento: formatarDataCurtaBR(vencIso),
      }
    })

    // Reservas em destaque (prioriza as com meta, máximo 3)
    const reservasDestaque = [
      ...reservasComDados.filter((r) => r.meta > 0),
      ...reservasComDados.filter((r) => r.meta <= 0),
    ].slice(0, 3)

    // Movimentações recentes do mês selecionado (até 20 com rolagem interna)
    const movimentacoesRecentes = transacoes
      .filter((tx) => tx.date.startsWith(prefixoMes))
      .slice(0, 20)
      .map((tx) => {
        const ehReceita =
          tx.kind === 'receita' ||
          tx.kind === 'reembolso_terceiro' ||
          tx.kind === 'resgate_reserva' ||
          tx.kind === 'rendimento_reserva'
        const ehCredito = tx.payment_method === 'credito' && tx.kind === 'despesa'
        const categoriaLabel = ehCredito
          ? 'Cartão / Fatura'
          : tx.category_id && mapaCategoriasPorId[tx.category_id]
          ? mapaCategoriasPorId[tx.category_id].name
          : tx.kind === 'pagamento_fatura'
          ? 'Fatura'
          : tx.kind === 'aporte_reserva' || tx.kind === 'resgate_reserva'
          ? 'Reserva'
          : tx.kind === 'transferencia'
          ? 'Transferência'
          : 'Geral'

        return {
          id: tx.id,
          data: formatarDataCurtaBR(tx.date),
          descricao: tx.description,
          categoria: categoriaLabel,
          ehReceita,
          ehCredito,
          valor: Number(tx.amount) || 0,
        }
      })

    return {
      receitasMes: totaisAtual.receitas,
      receitasRecebidas: totaisAtual.receitasRecebidas,
      despesasMes: totaisAtual.despesas,
      reservasTotal,
      pctMetasReservas,
      qtdReservasComMeta: comMeta.length,
      pctDespesasSobreReceitas,
      evolucao6Meses,
      maxValorGrafico,
      categoriasTop,
      faturasMes,
      reservasDestaque,
      movimentacoesRecentes,
    }
  }, [
    periodoInicializado,
    anoSelecionado,
    mesSelecionado,
    getTotaisMes,
    reservas,
    transacoes,
    cartoes,
    faturas,
    mapaFaturasPorId,
    mapaCategoriasPorId,
  ])

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      <Sidebar />

      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col lg:h-full gap-3">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5 shrink-0">
            <div>
              <h1 className="text-xl font-bold">Visão geral</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                {MESES_PT[mesSelecionado]} de {anoSelecionado}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {periodoInicializado && !estaNoMesAtual && (
                <button
                  type="button"
                  onClick={() => {
                    setMesSelecionado(mesCorrenteReal)
                    setAnoSelecionado(anoCorrenteReal)
                  }}
                  className="bg-[#111827] hover:bg-gray-800 border border-blue-500/40 text-blue-400 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Mês atual
                </button>
              )}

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
                onClick={() => setIsModalOpen(true)}
                className="bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-2 rounded-xl font-medium text-xs transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
              >
                + Nova movimentação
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

          {/* 4 Cards de Resumo Superior */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 shrink-0">
            {/* Saldo em Contas + filtro real */}
            <div
              className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm relative"
              ref={filtroContasRef}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-gray-400">Saldo em contas</span>
                <button
                  type="button"
                  onClick={() => setIsFiltroContasOpen((prev) => !prev)}
                  className="text-gray-500 hover:text-white p-0.5 rounded-lg transition-colors cursor-pointer"
                  aria-label="Filtrar contas somadas"
                >
                  <MoreVertical className="w-3.5 h-3.5" />
                </button>
              </div>

              {isFiltroContasOpen && (
                <div className="absolute right-3 top-10 w-56 bg-[#1f2937] border border-gray-700 rounded-xl shadow-2xl p-3 z-30">
                  <p className="text-[11px] font-semibold text-gray-300 mb-2">
                    Contas somadas no saldo:
                  </p>
                  <div className="space-y-1.5 text-xs">
                    {contasComSaldoReal.map((c) => (
                      <label
                        key={c.id}
                        className="flex items-center justify-between text-gray-300 cursor-pointer hover:text-white gap-2"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={Boolean(contasConsideradas[c.id])}
                            onChange={(e) =>
                              setContasConsideradas({
                                ...contasConsideradas,
                                [c.id]: e.target.checked,
                              })
                            }
                            className="rounded bg-gray-800 border-gray-600 text-blue-600 focus:ring-0 cursor-pointer"
                          />
                          <span className="truncate">{c.name}</span>
                        </span>
                        <span className="text-[10px] text-gray-400 tabular-nums shrink-0">
                          {formatarMoeda(c.saldoReal, true)}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <h3 className="text-xl font-bold text-white mt-1 tabular-nums">
                {formatarMoeda(saldoContasExibido.valor, true)}
              </h3>
              <span className="text-[11px] mt-0.5 block truncate">
                <span className={saldoContasExibido.corLegenda}>
                  {saldoContasExibido.prefixoLegenda}
                </span>
                {saldoContasExibido.variacaoLegenda && (
                  <>
                    <span className="text-gray-500"> • </span>
                    <span className={saldoContasExibido.corVariacao}>
                      {saldoContasExibido.variacaoLegenda}
                    </span>
                  </>
                )}
              </span>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400">Receitas do mês</span>
              <h3 className="text-xl font-bold text-white mt-1 tabular-nums">
                {formatarMoeda(dadosMes.receitasMes, true)}
              </h3>
              <span className="text-[11px] text-blue-400 mt-0.5 block">
                {dadosMes.receitasMes > 0
                  ? `${formatarMoeda(dadosMes.receitasRecebidas)} já recebido`
                  : 'Nenhuma receita no mês'}
              </span>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400">Despesas do mês</span>
              <h3 className="text-xl font-bold text-white mt-1 tabular-nums">
                {formatarMoeda(dadosMes.despesasMes, true)}
              </h3>
              <span className="text-[11px] text-rose-400 mt-0.5 block">
                {dadosMes.receitasMes > 0
                  ? `${dadosMes.pctDespesasSobreReceitas}% das receitas`
                  : 'Inclui sua parte nos cartões'}
              </span>
            </div>

            <div className="bg-[#111827] border border-gray-800/80 p-3.5 rounded-2xl shadow-sm">
              <span className="text-[11px] font-medium text-gray-400">Reservas & metas</span>
              <h3 className="text-xl font-bold text-white mt-1 tabular-nums">
                {formatarMoeda(dadosMes.reservasTotal, true)}
              </h3>
              <span className="text-[11px] text-purple-400 mt-0.5 block">
                {dadosMes.qtdReservasComMeta > 0
                  ? `${dadosMes.pctMetasReservas}% das metas`
                  : `${reservas.length} reserva(s) ativa(s)`}
              </span>
            </div>
          </div>

          {/* Seção Central: Evolução Financeira & Despesas por Categoria */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 shrink-0">
            {/* Evolução Financeira */}
            <div className="lg:col-span-2 bg-[#111827] border border-gray-800/80 p-4 rounded-2xl flex flex-col justify-between">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <h3 className="text-sm font-semibold">Evolução financeira</h3>
                  <p className="text-[11px] text-gray-400">
                    Receitas, despesas e saldo • últimos 6 meses
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-gray-400">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-sky-400 inline-block" />
                    Receitas
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" />
                    Despesas
                  </span>
                </div>
              </div>

              <div className="h-[124px] flex items-end justify-around gap-3 pt-5 pb-0.5 px-2 relative">
                {dadosMes.evolucao6Meses.map((item, idx) => {
                  const alturaRec =
                    item.receita > 0
                      ? Math.max(10, Math.round((item.receita / dadosMes.maxValorGrafico) * 100))
                      : 4
                  const alturaDesp =
                    item.despesa > 0
                      ? Math.max(10, Math.round((item.despesa / dadosMes.maxValorGrafico) * 100))
                      : 4
                  const saldo = item.receita - item.despesa
                  const isHover = barraHoverIdx === idx
                  const isUltimo = idx === 5

                  return (
                    <div
                      key={item.label}
                      onMouseEnter={() => setBarraHoverIdx(idx)}
                      onMouseLeave={() => setBarraHoverIdx(null)}
                      className="flex flex-col items-center gap-1.5 flex-1 h-full justify-end relative cursor-pointer group"
                    >
                      {isHover && (
                        <div className="absolute -top-6 z-20 bg-[#1f2937] border border-gray-700 rounded-xl px-2.5 py-1.5 text-[10px] shadow-xl whitespace-nowrap pointer-events-none">
                          <div className="font-semibold text-white mb-0.5">{item.label}</div>
                          <div className="text-sky-400">
                            Rec: {formatarMoeda(item.receita, true)}
                          </div>
                          <div className="text-rose-400">
                            Desp: {formatarMoeda(item.despesa, true)}
                          </div>
                          <div
                            className={`font-semibold border-t border-gray-700 mt-0.5 pt-0.5 ${
                              saldo >= 0 ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            Saldo: {saldo >= 0 ? '+' : '-'}
                            {formatarMoeda(Math.abs(saldo), true)}
                          </div>
                        </div>
                      )}

                      <div className="flex items-end gap-1.5 h-[94px]">
                        <div
                          className={`w-4 rounded-t-md bg-sky-400 transition-all duration-300 ${
                            item.receita === 0
                              ? 'opacity-20'
                              : isHover
                              ? 'brightness-110 scale-y-[1.02]'
                              : 'opacity-95'
                          }`}
                          style={{ height: `${alturaRec}%` }}
                        />
                        <div
                          className={`w-4 rounded-t-md bg-rose-500 transition-all duration-300 ${
                            item.despesa === 0
                              ? 'opacity-20'
                              : isHover
                              ? 'brightness-110 scale-y-[1.02]'
                              : 'opacity-95'
                          }`}
                          style={{ height: `${alturaDesp}%` }}
                        />
                      </div>

                      <span
                        className={`text-[10px] tabular-nums ${
                          isUltimo ? 'text-blue-400 font-semibold' : 'text-gray-500'
                        }`}
                      >
                        {item.label}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Despesas por Categoria */}
            <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-semibold mb-0.5">Despesas por categoria</h3>
                <p className="text-[11px] text-gray-400 mb-3">
                  Onde seu dinheiro foi usado neste mês
                </p>
              </div>

              {loading ? (
                <p className="text-xs text-gray-500 py-6 text-center">Carregando...</p>
              ) : dadosMes.categoriasTop.length === 0 ? (
                <p className="text-xs text-gray-500 py-6 text-center">
                  Nenhuma despesa lançada em {MESES_PT[mesSelecionado]}/{anoSelecionado}.
                </p>
              ) : (
                <div className="space-y-2.5 my-auto">
                  {dadosMes.categoriasTop.map((cat) => (
                    <div
                      key={cat.nome}
                      className="grid grid-cols-[84px_76px_32px_1fr] items-center gap-2 text-xs"
                    >
                      <span className="text-gray-300 truncate" title={cat.nome}>
                        {cat.nome}
                      </span>
                      <span className="text-white font-semibold tabular-nums text-right">
                        {formatarMoeda(cat.valor)}
                      </span>
                      <span className="text-[11px] text-gray-500 tabular-nums text-right">
                        {cat.porcentagem}%
                      </span>
                      <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden">
                        <div
                          className={`${cat.cor} h-full rounded-full transition-all duration-300`}
                          style={{ width: `${Math.max(4, Math.min(100, cat.porcentagem))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Seção Intermediária: Faturas de Cartões & Reservas e Metas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 shrink-0">
            {/* Faturas de Cartões */}
            <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-sm font-semibold">Faturas de cartões</h3>
                <button
                  type="button"
                  onClick={() => router.push('/cartoes')}
                  className="text-[11px] text-blue-400 hover:underline font-medium cursor-pointer"
                >
                  Ver cartões →
                </button>
              </div>

              {dadosMes.faturasMes.length === 0 ? (
                <p className="text-xs text-gray-500 py-4 text-center">
                  Nenhum cartão cadastrado ainda.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <div className="min-w-[360px]">
                    <div className="grid grid-cols-[1fr_88px_88px_98px] items-center px-1.5 pb-1.5 mb-1 border-b border-gray-800 text-[10px] font-medium uppercase tracking-wider text-gray-500">
                      <span>Cartão</span>
                      <span className="text-right">Fatura atual</span>
                      <span className="text-right">Sua parte</span>
                      <span className="text-right">Fech. / Venc.</span>
                    </div>
                    <div className="space-y-1 max-h-[120px] lg:max-h-[92px] overflow-y-auto overflow-x-hidden pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                      {dadosMes.faturasMes.map((fatura) => (
                        <div
                          key={fatura.id}
                          onClick={() => router.push('/cartoes')}
                          className="grid grid-cols-[1fr_88px_88px_98px] items-center py-1.5 border-b border-gray-800/50 last:border-b-0 text-xs hover:bg-gray-800/30 rounded-lg px-1.5 transition-colors cursor-pointer"
                        >
                          <span className="text-white font-medium truncate pr-2">{fatura.nome}</span>
                          <span className="text-white font-semibold tabular-nums text-right">
                            {formatarMoeda(fatura.valor, true)}
                          </span>
                          <span className="text-blue-400 font-semibold tabular-nums text-right">
                            {formatarMoeda(fatura.suaParte, true)}
                          </span>
                          <span className="text-[11px] text-gray-400 text-right tabular-nums whitespace-nowrap">
                            {fatura.fechamento} • {fatura.vencimento}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Reservas & Metas */}
            <div className="bg-[#111827] border border-gray-800/80 p-4 rounded-2xl">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-sm font-semibold">Reservas & metas</h3>
                <button
                  type="button"
                  onClick={() => router.push('/reservas')}
                  className="text-[11px] text-blue-400 hover:underline font-medium cursor-pointer"
                >
                  Ver reservas →
                </button>
              </div>

              {dadosMes.reservasDestaque.length === 0 ? (
                <p className="text-xs text-gray-500 py-4 text-center">
                  Nenhuma reserva cadastrada ainda.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {dadosMes.reservasDestaque.map((reserva) => (
                    <div
                      key={reserva.id}
                      onClick={() => router.push('/reservas')}
                      className="cursor-pointer group"
                    >
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-white font-medium group-hover:text-blue-400 transition-colors truncate pr-2">
                          {reserva.nome}
                        </span>
                        <span className="text-gray-400 tabular-nums shrink-0">
                          {reserva.meta > 0
                            ? `${formatarMoeda(reserva.atual)} / ${formatarMoeda(reserva.meta)}`
                            : formatarMoeda(reserva.atual)}
                        </span>
                      </div>
                      <div className="w-full bg-gray-800 h-1.5 rounded-full overflow-hidden">
                        <div
                          className={`${reserva.cor} h-full rounded-full transition-all duration-300`}
                          style={{
                            width: `${reserva.meta > 0 ? reserva.porcentagem : 100}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Movimentações Recentes (até 20 lançamentos com rolagem interna discreta) */}
          <div className="bg-[#111827] border border-gray-800/80 px-4 py-3.5 rounded-2xl lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between mb-1.5 shrink-0">
              <h3 className="text-sm font-semibold">Movimentações recentes</h3>
              <button
                type="button"
                onClick={() => router.push('/movimentacoes')}
                className="text-[11px] text-blue-400 hover:underline font-medium cursor-pointer"
              >
                Ver todas →
              </button>
            </div>

            {dadosMes.movimentacoesRecentes.length === 0 ? (
              <div className="py-6 lg:flex-1 lg:min-h-0 flex items-center justify-center">
                <p className="text-xs text-gray-500">
                  Nenhuma movimentação registrada em {MESES_PT[mesSelecionado]}/{anoSelecionado}.
                </p>
              </div>
            ) : (
              <div className="lg:flex-1 lg:min-h-0 flex flex-col overflow-hidden">
                <div className="grid grid-cols-[50px_1fr_96px] sm:grid-cols-[64px_1fr_160px_115px] items-center px-1.5 pb-1.5 mb-0.5 border-b border-gray-800 text-[10px] font-medium uppercase tracking-wider text-gray-500 shrink-0">
                  <span>Data</span>
                  <span>Descrição</span>
                  <span className="hidden sm:block">Categoria</span>
                  <span className="text-right">Valor</span>
                </div>
                <div className="max-h-[320px] lg:max-h-none lg:flex-1 lg:min-h-0 overflow-y-auto overflow-x-hidden pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                  {dadosMes.movimentacoesRecentes.map((mov) => (
                    <div
                      key={mov.id}
                      onClick={() => router.push('/movimentacoes')}
                      className="grid grid-cols-[50px_1fr_96px] sm:grid-cols-[64px_1fr_160px_115px] items-center py-1.5 border-b border-gray-800/40 last:border-b-0 text-xs hover:bg-gray-800/30 rounded-lg px-1.5 transition-colors cursor-pointer"
                    >
                      <span className="text-gray-400 tabular-nums">{mov.data}</span>
                      <span
                        className={`truncate pr-2 sm:pr-3 ${
                          mov.ehReceita
                            ? 'text-emerald-400 font-medium'
                            : 'text-white font-medium'
                        }`}
                      >
                        {mov.descricao}
                      </span>
                      <span className="hidden sm:block text-gray-400 truncate pr-2">{mov.categoria}</span>
                      <span
                        className={`font-semibold tabular-nums text-right ${
                          mov.ehCredito
                            ? 'text-white'
                            : mov.ehReceita
                            ? 'text-emerald-400'
                            : 'text-gray-200'
                        }`}
                      >
                        {mov.ehCredito ? '' : mov.ehReceita ? '+ ' : '- '}
                        {formatarMoeda(mov.valor, true)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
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
    </div>
  )
}
