'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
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
  formatarMoedaBR,
  isStatusEfetivado,
  normalizarMoeda,
  ordenarTransacoesFatura,
} from '@/lib/monex-helpers'
import {
  formatarDataCompletaBR,
  formatarNumeroExcelBR,
  gerarCsvFaturaExcel,
  gerarCsvGenericoExcel,
  gerarTsvFaturaExcel,
  gerarTsvGenericoExcel,
  montarRelatorioFaturaCartao,
} from '@/lib/relatorios-export'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
} from 'lucide-react'

type AbaRelatorio = 'fatura' | 'extrato'
type FiltroExtrato = 'Todos' | 'Receitas' | 'Despesas' | 'Cartões'

function baixarArquivoTexto(nomeArquivo: string, conteudo: string, mimeType: string) {
  const blob = new Blob([conteudo], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = nomeArquivo
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function getStatusTextoSimples(
  tx: DbTransaction,
  mapaFaturas: Record<string, DbCardInvoice>
): string {
  if (tx.payment_method === 'credito' && tx.kind === 'despesa') {
    const inv = tx.invoice_id ? mapaFaturas[tx.invoice_id] : undefined
    return inv?.status === 'paga' ? 'Fatura paga' : 'Na fatura'
  }
  switch (tx.status) {
    case 'pago':
      return 'Pago'
    case 'recebido':
      return 'Recebido'
    case 'concluida':
      return 'Concluída'
    case 'pendente':
      return 'Pendente'
    case 'a_vencer':
      return 'A vencer'
    case 'a_receber':
      return 'A receber'
    case 'atrasado':
      return 'Atrasado'
  }
}

export default function RelatoriosPage() {
  const [aba, setAba] = useState<AbaRelatorio>('fatura')
  const [mesSelecionado, setMesSelecionado] = useState(0)
  const [anoSelecionado, setAnoSelecionado] = useState(2026)
  const [periodoInicializado, setPeriodoInicializado] = useState(false)

  const [loading, setLoading] = useState(true)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)

  const [cartoes, setCartoes] = useState<DbCreditCard[]>([])
  const [faturas, setFaturas] = useState<DbCardInvoice[]>([])
  const [contas, setContas] = useState<DbAccount[]>([])
  const [categorias, setCategorias] = useState<DbBudgetCategory[]>([])
  const [transacoes, setTransacoes] = useState<DbTransaction[]>([])

  const [cartaoSelecionadoId, setCartaoSelecionadoId] = useState<string>('')
  const [incluirCabecalhoCopia, setIncluirCabecalhoCopia] = useState(false)
  const [copiadoRecentemente, setCopiadoRecentemente] = useState(false)
  const [filtroExtrato, setFiltroExtrato] = useState<FiltroExtrato>('Todos')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const agora = new Date()
      setMesSelecionado(agora.getMonth())
      setAnoSelecionado(agora.getFullYear())
      setPeriodoInicializado(true)
    }, 0)
    return () => window.clearTimeout(timer)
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

    const [resCartoes, resFaturas, resContas, resCats, resTx] = await Promise.all([
      supabase
        .from('credit_cards')
        .select('*')
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      supabase.from('card_invoices').select('*'),
      supabase.from('accounts').select('*').order('created_at', { ascending: true }),
      supabase.from('budget_categories').select('*'),
      fetchAllTransactions(supabase, {
        orderBy: [
          { column: 'date', ascending: true },
          { column: 'created_at', ascending: true },
        ],
      }),
    ])

    if (resTx.error) {
      setErroGeral('Erro ao carregar movimentações: ' + resTx.error.message)
    } else {
      setTransacoes((resTx.data as DbTransaction[]) ?? [])
    }

    if (!resCartoes.error) {
      const lista = (resCartoes.data as DbCreditCard[]) ?? []
      setCartoes(lista)
      setCartaoSelecionadoId((atual) =>
        atual && lista.some((c) => c.id === atual) ? atual : lista[0]?.id || ''
      )
    }
    if (!resFaturas.error) setFaturas((resFaturas.data as DbCardInvoice[]) ?? [])
    if (!resContas.error) setContas((resContas.data as DbAccount[]) ?? [])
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
    const onGlobalUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ message?: string }>).detail
      void carregarDados()
      if (detail?.message) mostrarFeedback(detail.message)
    }
    window.addEventListener('monex:data-updated', onGlobalUpdate)
    return () => window.removeEventListener('monex:data-updated', onGlobalUpdate)
  }, [carregarDados])

  const cartaoAtivo = useMemo(
    () => cartoes.find((c) => c.id === cartaoSelecionadoId) ?? cartoes[0] ?? null,
    [cartoes, cartaoSelecionadoId]
  )

  const mapaContas = useMemo(() => {
    const m: Record<string, string> = {}
    contas.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [contas])

  const mapaCartoes = useMemo(() => {
    const m: Record<string, string> = {}
    cartoes.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [cartoes])

  const mapaCategorias = useMemo(() => {
    const m: Record<string, string> = {}
    categorias.forEach((c) => {
      m[c.id] = c.name
    })
    return m
  }, [categorias])

  const mapaFaturas = useMemo(() => {
    const m: Record<string, DbCardInvoice> = {}
    faturas.forEach((f) => {
      m[f.id] = f
    })
    return m
  }, [faturas])

  // Relatório 1: Fatura de Cartão no formato exato de 3 colunas (Data | Descrição | Valor)
  const relatorioFatura = useMemo(() => {
    if (!periodoInicializado || !cartaoAtivo) return null
    return montarRelatorioFaturaCartao({
      card: cartaoAtivo,
      year: anoSelecionado,
      month1To12: mesSelecionado + 1,
      transactions: transacoes,
      invoices: faturas,
    })
  }, [periodoInicializado, cartaoAtivo, anoSelecionado, mesSelecionado, transacoes, faturas])

  // Relatório 2: Extrato Geral do Mês
  const extratoMensal = useMemo(() => {
    if (!periodoInicializado) return { itens: [] as DbTransaction[], entradas: 0, saidas: 0, saldo: 0 }
    const prefixo = `${anoSelecionado}-${String(mesSelecionado + 1).padStart(2, '0')}`
    const doMes = transacoes.filter((tx) => tx.date.startsWith(prefixo))
    const filtradas = doMes.filter((tx) => {
      const ehCred = tx.payment_method === 'credito' && tx.kind === 'despesa'
      if (filtroExtrato === 'Receitas') {
        return (
          tx.kind === 'receita' ||
          tx.kind === 'reembolso_terceiro' ||
          tx.kind === 'rendimento_reserva' ||
          (tx.kind === 'ajuste_saldo' && tx.status === 'recebido')
        )
      }
      if (filtroExtrato === 'Despesas') {
        return (
          (tx.kind === 'despesa' && !ehCred) ||
          tx.kind === 'pagamento_fatura' ||
          tx.kind === 'investimento' ||
          (tx.kind === 'ajuste_saldo' && tx.status === 'pago')
        )
      }
      if (filtroExtrato === 'Cartões') {
        return ehCred || tx.kind === 'pagamento_fatura' || tx.kind === 'credito_fatura'
      }
      return true
    })

    const ordenadas = ordenarTransacoesFatura(filtradas, 'asc')
    let entradas = 0
    let saidas = 0
    ordenadas.forEach((tx) => {
      if (!isStatusEfetivado(tx.status)) return
      const v = Number(tx.amount) || 0
      if (tx.payment_method === 'credito' && tx.kind === 'despesa') return
      if (
        tx.kind === 'receita' ||
        tx.kind === 'reembolso_terceiro' ||
        tx.kind === 'resgate_reserva' ||
        tx.kind === 'rendimento_reserva' ||
        (tx.kind === 'ajuste_saldo' && tx.status === 'recebido')
      ) {
        entradas += v
      } else if (
        tx.kind === 'despesa' ||
        tx.kind === 'pagamento_fatura' ||
        tx.kind === 'investimento' ||
        tx.kind === 'aporte_reserva' ||
        (tx.kind === 'ajuste_saldo' && tx.status === 'pago')
      ) {
        saidas += v
      }
    })

    return {
      itens: ordenadas,
      entradas: normalizarMoeda(entradas),
      saidas: normalizarMoeda(saidas),
      saldo: normalizarMoeda(entradas - saidas),
    }
  }, [periodoInicializado, anoSelecionado, mesSelecionado, transacoes, filtroExtrato])

  // Ações de exportação — Fatura de Cartão
  const handleCopiarFaturaExcel = async () => {
    if (!relatorioFatura || relatorioFatura.linhas.length === 0) return
    const tsv = gerarTsvFaturaExcel(relatorioFatura.linhas, incluirCabecalhoCopia)
    try {
      await navigator.clipboard.writeText(tsv)
      setCopiadoRecentemente(true)
      mostrarFeedback(
        `Copiadas ${relatorioFatura.linhas.length} linhas! Dê Ctrl+V direto no Excel (3 colunas).`
      )
      window.setTimeout(() => setCopiadoRecentemente(false), 2200)
    } catch {
      setErroGeral('Não foi possível acessar a área de transferência do navegador.')
    }
  }

  const handleBaixarFaturaCsv = () => {
    if (!relatorioFatura || !cartaoAtivo || relatorioFatura.linhas.length === 0) return
    const csv = gerarCsvFaturaExcel(relatorioFatura.linhas)
    const slugCard = cartaoAtivo.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .toLowerCase()
    const mesStr = String(mesSelecionado + 1).padStart(2, '0')
    baixarArquivoTexto(
      `monex-fatura-${slugCard}-${anoSelecionado}-${mesStr}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    )
    mostrarFeedback('Arquivo CSV (padrão Excel PT-BR) baixado!')
  }

  const handleExportarFaturaPdf = () => {
    if (!relatorioFatura || !cartaoAtivo) return
    const win = window.open('', '_blank', 'width=900,height=720')
    if (!win) {
      setErroGeral('Permita pop-ups no navegador para abrir a visualização de PDF.')
      return
    }
    const periodoTitulo = `${MESES_PT[mesSelecionado]}/${anoSelecionado}`
    const linhasHtml = relatorioFatura.linhas
      .map((l) => {
        const isNeg = l.valorNumerico < 0
        const rowClass =
          l.tipoLinha === 'abatimento_provisao' || l.tipoLinha === 'abatimento_terceiro'
            ? ' class="sub"'
            : l.tipoLinha === 'estorno' || l.tipoLinha === 'adiantamento'
              ? ' class="cred"'
              : ''
        return `<tr${rowClass}>
          <td>${escaparHtml(l.dataColuna)}</td>
          <td>${escaparHtml(l.descricaoColuna)}</td>
          <td class="num${isNeg ? ' neg' : ''}">${formatarNumeroExcelBR(l.valorNumerico)}</td>
        </tr>`
      })
      .join('')

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Monex — Fatura ${escaparHtml(cartaoAtivo.name)} (${periodoTitulo})</title>
  <style>
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 28px; font-size: 12px; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 18px; }
    .meta { color: #4b5563; font-size: 11px; margin-top: 4px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #d1d5db; border-radius: 8px; padding: 8px 10px; background: #f9fafb; }
    .kpi span { display: block; font-size: 10px; color: #6b7280; text-transform: uppercase; }
    .kpi strong { font-size: 14px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
    th { background: #111827; color: #ffffff; font-size: 11px; text-transform: uppercase; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    tr.sub { background: #f8fafc; color: #374151; font-style: italic; }
    tr.cred { background: #ecfdf5; color: #065f46; }
    td.neg { color: #059669; font-weight: 600; }
    tfoot td { background: #f3f4f6; font-weight: 700; font-size: 13px; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>MONEX • Fatura ${escaparHtml(cartaoAtivo.name)} — ${periodoTitulo}</h1>
      <div class="meta">Fechamento: ${relatorioFatura.fechamentoLabel} • Vencimento: ${relatorioFatura.vencimentoLabel}</div>
    </div>
    <div class="meta">Relatório conferido em 3 colunas</div>
  </header>

  <div class="kpis">
    <div class="kpi"><span>Compras</span><strong>${formatarMoedaBR(relatorioFatura.totalCompras)}</strong></div>
    <div class="kpi"><span>Estornos / Adiant.</span><strong>- ${formatarMoedaBR(relatorioFatura.totalEstornos + relatorioFatura.totalAdiantamentos)}</strong></div>
    <div class="kpi"><span>Terceiros + Provisões</span><strong>- ${formatarMoedaBR(relatorioFatura.totalTerceiros + relatorioFatura.totalProvisoes)}</strong></div>
    <div class="kpi"><span>Sua parte líquida</span><strong>${formatarMoedaBR(relatorioFatura.somaColunaValor)}</strong></div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 120px;">Data</th>
        <th>Descrição</th>
        <th class="num" style="width: 110px;">Valor (R$)</th>
      </tr>
    </thead>
    <tbody>
      ${linhasHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="2">TOTAL LÍQUIDO (SUA PARTE)</td>
        <td class="num">${formatarNumeroExcelBR(relatorioFatura.somaColunaValor)}</td>
      </tr>
    </tfoot>
  </table>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`
    win.document.open()
    win.document.write(html)
    win.document.close()
  }

  // Ações de exportação — Extrato Geral do Mês
  const montarLinhasExtratoTabela = (): { cabecalhos: string[]; rows: string[][] } => {
    const cabecalhos = ['Data', 'Descrição', 'Categoria', 'Conta / Cartão', 'Status', 'Valor']
    const rows = extratoMensal.itens.map((tx) => {
      const ehCred = tx.payment_method === 'credito' && tx.kind === 'despesa'
      const cat =
        ehCred || tx.kind === 'pagamento_fatura'
          ? 'Cartão / Fatura'
          : tx.category_id
            ? mapaCategorias[tx.category_id] || '—'
            : '—'
      const origem = tx.card_id
        ? mapaCartoes[tx.card_id] || 'Cartão'
        : tx.account_id
          ? mapaContas[tx.account_id] || 'Conta'
          : '—'
      const ehSaida =
        tx.kind === 'despesa' ||
        tx.kind === 'pagamento_fatura' ||
        tx.kind === 'investimento' ||
        tx.kind === 'aporte_reserva' ||
        (tx.kind === 'ajuste_saldo' && tx.status === 'pago')
      const val = ehSaida ? -Math.abs(Number(tx.amount) || 0) : Math.abs(Number(tx.amount) || 0)
      return [
        formatarDataCompletaBR(tx.date),
        tx.description,
        cat,
        origem,
        getStatusTextoSimples(tx, mapaFaturas),
        formatarNumeroExcelBR(val),
      ]
    })
    return { cabecalhos, rows }
  }

  const handleCopiarExtratoExcel = async () => {
    if (extratoMensal.itens.length === 0) return
    const { cabecalhos, rows } = montarLinhasExtratoTabela()
    const tsv = gerarTsvGenericoExcel(cabecalhos, rows, incluirCabecalhoCopia)
    try {
      await navigator.clipboard.writeText(tsv)
      setCopiadoRecentemente(true)
      mostrarFeedback(`Copiadas ${rows.length} linhas do extrato! Dê Ctrl+V no Excel.`)
      window.setTimeout(() => setCopiadoRecentemente(false), 2200)
    } catch {
      setErroGeral('Não foi possível acessar a área de transferência do navegador.')
    }
  }

  const handleBaixarExtratoCsv = () => {
    if (extratoMensal.itens.length === 0) return
    const { cabecalhos, rows } = montarLinhasExtratoTabela()
    const csv = gerarCsvGenericoExcel(cabecalhos, rows)
    const mesStr = String(mesSelecionado + 1).padStart(2, '0')
    baixarArquivoTexto(
      `monex-extrato-${anoSelecionado}-${mesStr}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    )
    mostrarFeedback('Extrato CSV baixado!')
  }

  const handleExportarExtratoPdf = () => {
    if (extratoMensal.itens.length === 0) return
    const win = window.open('', '_blank', 'width=960,height=720')
    if (!win) {
      setErroGeral('Permita pop-ups no navegador para abrir a visualização de PDF.')
      return
    }
    const { cabecalhos, rows } = montarLinhasExtratoTabela()
    const periodoTitulo = `${MESES_PT[mesSelecionado]}/${anoSelecionado}`
    const linhasHtml = rows
      .map(
        (cols) =>
          `<tr>${cols
            .map((c, idx) => `<td${idx === 5 ? ' class="num"' : ''}>${escaparHtml(c)}</td>`)
            .join('')}</tr>`
      )
      .join('')

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Monex — Extrato ${periodoTitulo}</title>
  <style>
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 28px; font-size: 11px; }
    header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    h1 { margin: 0; font-size: 18px; }
    .meta { color: #4b5563; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #d1d5db; padding: 5px 7px; text-align: left; }
    th { background: #111827; color: #fff; text-transform: uppercase; font-size: 10px; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <header>
    <h1>MONEX • Extrato Mensal — ${periodoTitulo} (${filtroExtrato})</h1>
    <div class="meta">Entradas efetivadas: ${formatarMoedaBR(extratoMensal.entradas)} • Saídas efetivadas: ${formatarMoedaBR(extratoMensal.saidas)} • Resultado: ${formatarMoedaBR(extratoMensal.saldo)}</div>
  </header>
  <table>
    <thead>
      <tr>${cabecalhos
        .map((h, idx) => `<th${idx === 5 ? ' class="num"' : ''}>${escaparHtml(h)}</th>`)
        .join('')}</tr>
    </thead>
    <tbody>${linhasHtml}</tbody>
  </table>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`
    win.document.open()
    win.document.write(html)
    win.document.close()
  }

  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      <Sidebar />

      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col flex-1 lg:h-full gap-3 min-h-0">
          {/* Cabeçalho */}
          <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
            <div>
              <h1 className="text-xl font-bold flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                Relatórios & Exportação
              </h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Exporte sua fatura de cartão em 3 colunas (Data, Descrição e Valor) pronta para colar no Excel ou salvar em PDF.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="flex bg-[#111827] border border-gray-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setAba('fatura')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                    aba === 'fatura'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Fatura de Cartão
                </button>
                <button
                  type="button"
                  onClick={() => setAba('extrato')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                    aba === 'extrato'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Extrato do Mês
                </button>
              </div>
            </div>
          </header>

          {erroGeral && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 shrink-0">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{erroGeral}</span>
            </div>
          )}

          {/* ===============================================================
              ABA 1: FATURA DE CARTÃO (FORMATO PLANILHA 3 COLUNAS)
             =============================================================== */}
          {aba === 'fatura' && (
            <>
              {/* Barra de Filtros + Botões de Exportação */}
              <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                      Cartão:
                    </span>
                    <select
                      value={cartaoAtivo?.id || ''}
                      onChange={(e) => setCartaoSelecionadoId(e.target.value)}
                      className="bg-[#1f2937] border border-gray-700 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                    >
                      {cartoes.length === 0 ? (
                        <option value="">Nenhum cartão cadastrado</option>
                      ) : (
                        cartoes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} (fecha dia {String(c.closing_day).padStart(2, '0')})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {periodoInicializado && (
                    <SeletorMesAno
                      mes={mesSelecionado}
                      ano={anoSelecionado}
                      onChange={(m, a) => {
                        setMesSelecionado(m)
                        setAnoSelecionado(a)
                      }}
                    />
                  )}

                  {relatorioFatura && (
                    <span className="text-[11px] text-gray-400 hidden xl:inline">
                      Fecha {relatorioFatura.fechamentoLabel} • Vence {relatorioFatura.vencimentoLabel}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer mr-1 select-none">
                    <input
                      type="checkbox"
                      checked={incluirCabecalhoCopia}
                      onChange={(e) => setIncluirCabecalhoCopia(e.target.checked)}
                      className="rounded bg-gray-800 border-gray-600 text-blue-500 cursor-pointer"
                    />
                    <span>Incluir cabeçalho ao copiar</span>
                  </label>

                  <button
                    type="button"
                    disabled={!relatorioFatura || relatorioFatura.linhas.length === 0}
                    onClick={() => void handleCopiarFaturaExcel()}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow-lg shadow-blue-600/20 cursor-pointer"
                  >
                    {copiadoRecentemente ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Copiar p/ Excel
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!relatorioFatura || relatorioFatura.linhas.length === 0}
                    onClick={handleBaixarFaturaCsv}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 border border-emerald-500/35 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Baixar Excel (.csv)
                  </button>

                  <button
                    type="button"
                    disabled={!relatorioFatura || relatorioFatura.linhas.length === 0}
                    onClick={handleExportarFaturaPdf}
                    className="px-3 py-1.5 rounded-xl bg-[#1f2937] hover:bg-gray-700 disabled:opacity-40 border border-gray-700 text-gray-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> PDF
                  </button>
                </div>
              </div>

              {/* KPIs de conferência matemática (bate no centavo com Cartões e Orçamento) */}
              {relatorioFatura && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0">
                  <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                    <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                      Compras na fatura
                    </span>
                    <strong className="text-base font-bold text-white tabular-nums mt-0.5 block">
                      {formatarMoedaBR(relatorioFatura.totalCompras)}
                    </strong>
                  </div>

                  <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                    <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                      Estornos / Adiantamentos
                    </span>
                    <strong className="text-base font-bold text-emerald-400 tabular-nums mt-0.5 block">
                      {relatorioFatura.totalEstornos + relatorioFatura.totalAdiantamentos > 0
                        ? '- '
                        : ''}
                      {formatarMoedaBR(
                        relatorioFatura.totalEstornos + relatorioFatura.totalAdiantamentos
                      )}
                    </strong>
                  </div>

                  <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                    <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                      Terceiros + Provisões
                    </span>
                    <strong className="text-base font-bold text-violet-300 tabular-nums mt-0.5 block">
                      {relatorioFatura.totalTerceiros + relatorioFatura.totalProvisoes > 0
                        ? '- '
                        : ''}
                      {formatarMoedaBR(
                        relatorioFatura.totalTerceiros + relatorioFatura.totalProvisoes
                      )}
                    </strong>
                  </div>

                  <div className="bg-[#111827] border border-amber-500/30 p-3 rounded-2xl">
                    <span className="text-[10px] font-medium text-amber-300 uppercase tracking-wider block">
                      Total líquido (Sua parte)
                    </span>
                    <strong className="text-base font-bold text-amber-300 tabular-nums mt-0.5 block">
                      {formatarMoedaBR(relatorioFatura.somaColunaValor)}
                    </strong>
                  </div>
                </div>
              )}

              {/* Tabela Prévia Exata de 3 Colunas */}
              <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="px-4 py-2.5 border-b border-gray-800/80 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-semibold text-white">
                    Prévia da tabela (3 colunas) • {cartaoAtivo?.name || 'Cartão'} —{' '}
                    {MESES_PT[mesSelecionado]}/{anoSelecionado}
                  </span>
                  <span className="text-[11px] text-gray-400">
                    {relatorioFatura?.linhas.length ?? 0}{' '}
                    {(relatorioFatura?.linhas.length ?? 0) === 1 ? 'linha' : 'linhas'}
                  </span>
                </div>

                <div className="overflow-y-auto flex-1 min-h-0 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                  {loading || !periodoInicializado ? (
                    <div className="py-12 text-center text-xs text-gray-500">
                      Carregando dados da fatura...
                    </div>
                  ) : !cartaoAtivo ? (
                    <div className="py-12 text-center text-xs text-gray-400">
                      Cadastre um cartão de crédito na tela de Cartões para gerar este relatório.
                    </div>
                  ) : !relatorioFatura || relatorioFatura.linhas.length === 0 ? (
                    <div className="py-12 text-center text-xs text-gray-400">
                      Nenhuma movimentação na fatura de {MESES_PT[mesSelecionado]}/{anoSelecionado}{' '}
                      para o cartão {cartaoAtivo.name}.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-[#111827] z-10 border-b border-gray-800">
                        <tr className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                          <th className="py-2.5 px-4 w-36">Data</th>
                          <th className="py-2.5 px-4">Descrição</th>
                          <th className="py-2.5 px-4 text-right w-36">Valor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-800/50 text-xs">
                        {relatorioFatura.linhas.map((linha) => {
                          const isAbatProv = linha.tipoLinha === 'abatimento_provisao'
                          const isAbatTerc = linha.tipoLinha === 'abatimento_terceiro'
                          const isEstornoOuAdiant =
                            linha.tipoLinha === 'estorno' || linha.tipoLinha === 'adiantamento'

                          const rowBg = isAbatProv
                            ? 'bg-violet-500/[0.06]'
                            : isAbatTerc
                              ? 'bg-sky-500/[0.06]'
                              : isEstornoOuAdiant
                                ? 'bg-emerald-500/[0.06]'
                                : 'hover:bg-gray-800/35'

                          const dataColor = isAbatProv
                            ? 'text-violet-300 font-medium'
                            : isAbatTerc
                              ? 'text-sky-300 font-medium'
                              : isEstornoOuAdiant
                                ? 'text-emerald-300'
                                : 'text-gray-400'

                          const descColor = isAbatProv
                            ? 'text-violet-200 pl-7'
                            : isAbatTerc
                              ? 'text-sky-200 pl-7'
                              : isEstornoOuAdiant
                                ? 'text-emerald-200'
                                : 'text-white font-medium'

                          const valorColor =
                            linha.valorNumerico < 0 ? 'text-emerald-400' : 'text-white'

                          return (
                            <tr key={linha.id} className={`${rowBg} transition-colors`}>
                              <td className={`py-2 px-4 tabular-nums whitespace-nowrap ${dataColor}`}>
                                {linha.dataColuna}
                                {linha.tipoLinha === 'parcela_anterior' && (
                                  <span className="ml-1.5 text-[9px] font-medium text-sky-400 bg-sky-500/10 border border-sky-500/25 px-1 py-0.5 rounded">
                                    Parc.
                                  </span>
                                )}
                              </td>
                              <td className={`py-2 px-4 ${descColor}`}>{linha.descricaoColuna}</td>
                              <td
                                className={`py-2 px-4 text-right font-semibold tabular-nums whitespace-nowrap ${valorColor}`}
                              >
                                {formatarNumeroExcelBR(linha.valorNumerico)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot className="sticky bottom-0 bg-[#0d1322] border-t border-gray-700/80">
                        <tr className="text-xs font-bold">
                          <td colSpan={2} className="py-2.5 px-4 text-amber-300">
                            TOTAL LÍQUIDO (SOMA DA COLUNA VALOR — BATE COM SUA PARTE NO ORÇAMENTO)
                          </td>
                          <td className="py-2.5 px-4 text-right text-amber-300 tabular-nums">
                            {formatarNumeroExcelBR(relatorioFatura.somaColunaValor)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ===============================================================
              ABA 2: EXTRATO GERAL DO MÊS
             =============================================================== */}
          {aba === 'extrato' && (
            <>
              <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex bg-[#1f2937]/60 p-1 rounded-xl">
                    {(['Todos', 'Receitas', 'Despesas', 'Cartões'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFiltroExtrato(f)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-all ${
                          filtroExtrato === f
                            ? 'bg-blue-600 text-white'
                            : 'text-gray-400 hover:text-white'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  {periodoInicializado && (
                    <SeletorMesAno
                      mes={mesSelecionado}
                      ano={anoSelecionado}
                      onChange={(m, a) => {
                        setMesSelecionado(m)
                        setAnoSelecionado(a)
                      }}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={extratoMensal.itens.length === 0}
                    onClick={() => void handleCopiarExtratoExcel()}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar p/ Excel
                  </button>
                  <button
                    type="button"
                    disabled={extratoMensal.itens.length === 0}
                    onClick={handleBaixarExtratoCsv}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 border border-emerald-500/35 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Baixar Excel (.csv)
                  </button>
                  <button
                    type="button"
                    disabled={extratoMensal.itens.length === 0}
                    onClick={handleExportarExtratoPdf}
                    className="px-3 py-1.5 rounded-xl bg-[#1f2937] hover:bg-gray-700 disabled:opacity-40 border border-gray-700 text-gray-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> PDF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 shrink-0">
                <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                  <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                    Entradas efetivadas
                  </span>
                  <strong className="text-base font-bold text-emerald-400 tabular-nums mt-0.5 block">
                    + {formatarMoedaBR(extratoMensal.entradas)}
                  </strong>
                </div>
                <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                  <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                    Saídas efetivadas
                  </span>
                  <strong className="text-base font-bold text-red-400 tabular-nums mt-0.5 block">
                    - {formatarMoedaBR(extratoMensal.saidas)}
                  </strong>
                </div>
                <div className="bg-[#111827] border border-gray-800/80 p-3 rounded-2xl">
                  <span className="text-[10px] font-medium text-gray-400 uppercase tracking-wider block">
                    Resultado do mês
                  </span>
                  <strong
                    className={`text-base font-bold tabular-nums mt-0.5 block ${
                      extratoMensal.saldo < 0 ? 'text-red-400' : 'text-white'
                    }`}
                  >
                    {formatarMoedaBR(extratoMensal.saldo)}
                  </strong>
                </div>
              </div>

              <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="overflow-y-auto flex-1 min-h-0 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-gray-700 [&::-webkit-scrollbar-thumb]:rounded-full">
                  {extratoMensal.itens.length === 0 ? (
                    <div className="py-12 text-center text-xs text-gray-400">
                      Nenhuma movimentação encontrada para {MESES_PT[mesSelecionado]}/
                      {anoSelecionado}.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-[#111827] z-10 border-b border-gray-800">
                        <tr className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                          <th className="py-2.5 px-4">Data</th>
                          <th className="py-2.5 px-4">Descrição</th>
                          <th className="py-2.5 px-4">Categoria</th>
                          <th className="py-2.5 px-4">Conta / Cartão</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Valor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-800/50 text-xs">
                        {extratoMensal.itens.map((tx) => {
                          const ehCred = tx.payment_method === 'credito' && tx.kind === 'despesa'
                          const cat =
                            ehCred || tx.kind === 'pagamento_fatura'
                              ? 'Cartão / Fatura'
                              : tx.category_id
                                ? mapaCategorias[tx.category_id] || '—'
                                : '—'
                          const origem = tx.card_id
                            ? mapaCartoes[tx.card_id] || 'Cartão'
                            : tx.account_id
                              ? mapaContas[tx.account_id] || 'Conta'
                              : '—'
                          const ehSaida =
                            tx.kind === 'despesa' ||
                            tx.kind === 'pagamento_fatura' ||
                            tx.kind === 'investimento' ||
                            tx.kind === 'aporte_reserva' ||
                            (tx.kind === 'ajuste_saldo' && tx.status === 'pago')
                          const val = ehSaida
                            ? -Math.abs(Number(tx.amount) || 0)
                            : Math.abs(Number(tx.amount) || 0)

                          return (
                            <tr key={tx.id} className="hover:bg-gray-800/35 transition-colors">
                              <td className="py-2 px-4 text-gray-400 tabular-nums whitespace-nowrap">
                                {formatarDataCompletaBR(tx.date)}
                              </td>
                              <td className="py-2 px-4 text-white font-medium">{tx.description}</td>
                              <td className="py-2 px-4 text-gray-300">{cat}</td>
                              <td className="py-2 px-4 text-gray-300">{origem}</td>
                              <td className="py-2 px-4 text-gray-400">
                                {getStatusTextoSimples(tx, mapaFaturas)}
                              </td>
                              <td
                                className={`py-2 px-4 text-right font-semibold tabular-nums whitespace-nowrap ${
                                  ehCred
                                    ? 'text-white'
                                    : val < 0
                                      ? 'text-red-400'
                                      : 'text-emerald-400'
                                }`}
                              >
                                {formatarNumeroExcelBR(val)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>

      {feedbackToast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-emerald-500/40 text-gray-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}
    </div>
  )
}
