import {
  DbCardInvoice,
  DbCreditCard,
  DbTransaction,
  calcularPeriodoFatura,
  calcularResumoFaturaCiclo,
  formatarDataCurtaBR,
  getDatasFatura,
  isStatusEfetivado,
  normalizarMoeda,
  ordenarTransacoesFatura,
} from './monex-helpers'

export type TipoLinhaRelatorioCartao =
  | 'parcela_anterior'
  | 'compra'
  | 'abatimento_provisao'
  | 'abatimento_terceiro'
  | 'estorno'
  | 'adiantamento'

export interface LinhaRelatorioCartao {
  id: string
  dataColuna: string
  descricaoColuna: string
  valorNumerico: number
  tipoLinha: TipoLinhaRelatorioCartao
}

export interface ResultadoRelatorioFatura {
  linhas: LinhaRelatorioCartao[]
  totalCompras: number
  totalTerceiros: number
  totalProvisoes: number
  totalEstornos: number
  totalAdiantamentos: number
  faturaAtual: number
  suaParteEstimada: number
  somaColunaValor: number
  fechamentoLabel: string
  vencimentoLabel: string
}

export function formatarDataCompletaBR(isoDate: string): string {
  if (!isoDate) return ''
  const partes = isoDate.split('-')
  if (partes.length < 3) return isoDate
  return `${partes[2]}/${partes[1]}/${partes[0]}`
}

export function formatarNumeroExcelBR(valor: number): string {
  const limpo = normalizarMoeda(valor)
  return limpo.toFixed(2).replace('.', ',')
}

function formatarDescricaoComParcela(tx: DbTransaction): string {
  const base = tx.description.trim()
  if (tx.installment_total && tx.installment_total > 1) {
    // Evita duplicar se o usuário já escreveu (01/03) ou (1/3) no texto
    if (/\(\d{1,2}\/\d{1,2}\)\s*$/.test(base)) {
      return base
    }
    const num = String(tx.installment_number ?? 1).padStart(2, '0')
    const tot = String(tx.installment_total).padStart(2, '0')
    return `${base} (${num}/${tot})`
  }
  return base
}

/**
 * Monta o relatório de fatura de cartão no formato exato de 3 colunas (Data | Descrição | Valor)
 * compatível com planilha Excel:
 * - Filtrado estritamente pelo ciclo da fatura (`card` + `year` + `month1To12`), sem vazar mês anterior.
 * - Parcelas 2/N+ no início, seguidas das compras do ciclo em ordem crescente.
 * - Abatimentos de terceiro e de provisão/reserva logo abaixo da respectiva compra (valor negativo).
 * - Estornos/créditos e adiantamentos listados no final da fatura (valor negativo).
 * - A soma exata da coluna `Valor` bate no centavo com `Sua parte estimada` de Cartões e Orçamento!
 */
export function montarRelatorioFaturaCartao(params: {
  card: DbCreditCard
  year: number
  month1To12: number
  transactions: DbTransaction[]
  invoices: DbCardInvoice[]
}): ResultadoRelatorioFatura {
  const { card, year, month1To12, transactions, invoices } = params

  const invMap: Record<string, DbCardInvoice> = {}
  invoices.forEach((f) => {
    invMap[f.id] = f
  })

  const faturaDb = invoices.find(
    (f) => f.card_id === card.id && f.reference_year === year && f.reference_month === month1To12
  )
  const datasCalc = getDatasFatura(year, month1To12, card.closing_day, card.due_day)
  const fechamentoIso = faturaDb?.closing_date || datasCalc.fechamentoIso
  const vencimentoIso = faturaDb?.due_date || datasCalc.vencimentoIso

  const pertenceAoCicloCompraOuEstorno = (tx: DbTransaction): boolean => {
    if (tx.card_id !== card.id) return false
    const per =
      tx.invoice_id && invMap[tx.invoice_id]
        ? {
            year: invMap[tx.invoice_id].reference_year,
            month: invMap[tx.invoice_id].reference_month,
          }
        : calcularPeriodoFatura(tx.date, card.closing_day)
    return per.year === year && per.month === month1To12
  }

  const comprasBrutas = transactions.filter(
    (tx) => tx.kind === 'despesa' && tx.payment_method === 'credito' && pertenceAoCicloCompraOuEstorno(tx)
  )
  const comprasOrdenadas = ordenarTransacoesFatura(comprasBrutas, 'asc')

  const estornos = transactions
    .filter((tx) => tx.kind === 'credito_fatura' && pertenceAoCicloCompraOuEstorno(tx))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))

  const adiantamentos = transactions
    .filter((tx) => {
      if (tx.kind !== 'pagamento_fatura' || tx.card_id !== card.id) return false
      const pertence =
        (tx.invoice_id && faturaDb && tx.invoice_id === faturaDb.id) ||
        (tx.invoice_id &&
          invMap[tx.invoice_id] &&
          invMap[tx.invoice_id].reference_year === year &&
          invMap[tx.invoice_id].reference_month === month1To12)
      if (!pertence) return false
      return tx.notes === 'adiantamento' || tx.date < fechamentoIso
    })
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))

  // Indexa transações vinculadas (reembolso_terceiro e cobertura_fatura) por related_transaction_id
  const reembolsoPorOrigem: Record<string, DbTransaction> = {}
  const coberturaPorOrigem: Record<string, DbTransaction> = {}
  transactions.forEach((tx) => {
    if (!tx.related_transaction_id) return
    if (tx.kind === 'reembolso_terceiro') {
      reembolsoPorOrigem[tx.related_transaction_id] = tx
    } else if (tx.notes === 'cobertura_fatura') {
      coberturaPorOrigem[tx.related_transaction_id] = tx
    }
  })

  const linhas: LinhaRelatorioCartao[] = []

  for (const tx of comprasOrdenadas) {
    const ehParcelaAnt =
      !tx.recurring_rule_id &&
      Number(tx.installment_total || 0) > 1 &&
      Number(tx.installment_number || 0) > 1

    linhas.push({
      id: tx.id,
      dataColuna: formatarDataCompletaBR(tx.date),
      descricaoColuna: formatarDescricaoComParcela(tx),
      valorNumerico: normalizarMoeda(Number(tx.amount) || 0),
      tipoLinha: ehParcelaAnt ? 'parcela_anterior' : 'compra',
    })

    // Linha imediata abaixo: abatimento de terceiro (se houver)
    const valTerceiro = normalizarMoeda(Number(tx.third_party_amount || 0))
    if (valTerceiro > 0) {
      const reemb = reembolsoPorOrigem[tx.id]
      const dataTerc =
        reemb && isStatusEfetivado(reemb.status)
          ? `Recebido ${formatarDataCurtaBR(reemb.paid_date || reemb.date)}`
          : 'A receber'
      const nomeTerc = tx.third_party_name?.trim() || 'Terceiro'

      linhas.push({
        id: `${tx.id}-terc`,
        dataColuna: dataTerc,
        descricaoColuna: `Receber de ${nomeTerc}`,
        valorNumerico: -valTerceiro,
        tipoLinha: 'abatimento_terceiro',
      })
    }

    // Linha imediata abaixo: abatimento com provisão / reserva / conta (se houver)
    const valProvisao = normalizarMoeda(Number(tx.provision_amount || 0))
    if (valProvisao > 0) {
      const cob = coberturaPorOrigem[tx.id]
      const dataProv =
        cob && isStatusEfetivado(cob.status)
          ? `Enviado ${formatarDataCurtaBR(cob.paid_date || cob.date)}`
          : 'A enviar'
      const tipoLabel = tx.provision_source_type === 'conta' ? 'conta' : 'reserva'
      const nomeOrigem =
        tx.provision_source_name?.trim() ||
        (tx.provision_source_type === 'conta' ? 'Conta' : 'Reserva')

      linhas.push({
        id: `${tx.id}-prov`,
        dataColuna: dataProv,
        descricaoColuna: `Abater com ${tipoLabel} ${nomeOrigem}`,
        valorNumerico: -valProvisao,
        tipoLinha: 'abatimento_provisao',
      })
    }
  }

  // No final da lista: estornos / créditos na fatura
  for (const est of estornos) {
    linhas.push({
      id: est.id,
      dataColuna: formatarDataCompletaBR(est.date),
      descricaoColuna: `Estorno / Crédito • ${est.description.trim()}`,
      valorNumerico: -normalizarMoeda(Number(est.amount) || 0),
      tipoLinha: 'estorno',
    })
  }

  // No final da lista: adiantamentos realizados antes do fechamento
  for (const adi of adiantamentos) {
    linhas.push({
      id: adi.id,
      dataColuna: formatarDataCompletaBR(adi.paid_date || adi.date),
      descricaoColuna: `Adiantamento • ${adi.description.trim()}`,
      valorNumerico: -normalizarMoeda(Number(adi.amount) || 0),
      tipoLinha: 'adiantamento',
    })
  }

  const resumo = calcularResumoFaturaCiclo({
    card,
    year,
    month1To12,
    transactions,
    invoices,
  })

  const somaColunaValor = normalizarMoeda(
    linhas.reduce((acc, item) => acc + item.valorNumerico, 0)
  )

  return {
    linhas,
    totalCompras: resumo.compras,
    totalTerceiros: resumo.terceiros,
    totalProvisoes: resumo.provisoes,
    totalEstornos: resumo.estornos,
    totalAdiantamentos: resumo.adiantamentos,
    faturaAtual: resumo.faturaAtual,
    suaParteEstimada: resumo.suaParteEstimada,
    somaColunaValor,
    fechamentoLabel: formatarDataCurtaBR(fechamentoIso),
    vencimentoLabel: formatarDataCurtaBR(vencimentoIso),
  }
}

function limparCelulaTsv(texto: string): string {
  return texto.replace(/[\t\r\n]+/g, ' ').trim()
}

function escaparCelulaCsv(texto: string): string {
  const limpo = texto.replace(/\r?\n/g, ' ')
  if (limpo.includes(';') || limpo.includes('"')) {
    return `"${limpo.replace(/"/g, '""')}"`
  }
  return limpo
}

/**
 * Gera texto separado por TAB (TSV) para colar direto com Ctrl+V dentro do Excel
 * caindo exatamente nas 3 colunas (Data | Descrição | Valor) com número PT-BR.
 */
export function gerarTsvFaturaExcel(
  linhas: LinhaRelatorioCartao[],
  incluirCabecalho = false
): string {
  const rows: string[] = []
  if (incluirCabecalho) {
    rows.push(['Data', 'Descrição', 'Valor'].join('\t'))
  }
  linhas.forEach((l) => {
    rows.push(
      [
        limparCelulaTsv(l.dataColuna),
        limparCelulaTsv(l.descricaoColuna),
        formatarNumeroExcelBR(l.valorNumerico),
      ].join('\t')
    )
  })
  return rows.join('\r\n')
}

/**
 * Gera conteúdo CSV UTF-8 com BOM e separador ";" (padrão Excel PT-BR).
 */
export function gerarCsvFaturaExcel(linhas: LinhaRelatorioCartao[]): string {
  const rows: string[] = ['Data;Descrição;Valor']
  linhas.forEach((l) => {
    rows.push(
      [
        escaparCelulaCsv(l.dataColuna),
        escaparCelulaCsv(l.descricaoColuna),
        formatarNumeroExcelBR(l.valorNumerico),
      ].join(';')
    )
  })
  return '\uFEFF' + rows.join('\r\n')
}

export function gerarCsvGenericoExcel(cabecalhos: string[], linhas: string[][]): string {
  const rows: string[] = [cabecalhos.map(escaparCelulaCsv).join(';')]
  linhas.forEach((cols) => {
    rows.push(cols.map(escaparCelulaCsv).join(';'))
  })
  return '\uFEFF' + rows.join('\r\n')
}

export function gerarTsvGenericoExcel(
  cabecalhos: string[],
  linhas: string[][],
  incluirCabecalho = false
): string {
  const rows: string[] = []
  if (incluirCabecalho) {
    rows.push(cabecalhos.map(limparCelulaTsv).join('\t'))
  }
  linhas.forEach((cols) => {
    rows.push(cols.map(limparCelulaTsv).join('\t'))
  })
  return rows.join('\r\n')
}
