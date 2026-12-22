import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { fetchAllTransactions } from '@/lib/fetch-all-transactions'
import {
  DbAccount,
  DbBudgetCategory,
  DbCardInvoice,
  DbCreditCard,
  DbReserve,
  DbTelegramLink,
  DbTransaction,
  TelegramLinkRole,
  adicionarMeses,
  calcularLimiteDisponivelCartao,
  calcularPeriodoFatura,
  calcularSaldoRealConta,
  calcularSaldoReserva,
  formatarDataCurtaBR,
  formatarMoedaBR,
  getDatasFatura,
  normalizarMoeda,
  selecionarUltimasComprasCartao,
  selecionarUltimasReceitas,
} from '@/lib/monex-helpers'
import {
  baixarAudioTelegramBase64,
  encontrarPorNomeAproximado,
  enviarMensagemTelegram,
  escaparHtmlTelegram,
  extrairCodigoVinculo,
  interpretarMensagemComGemini,
  normalizarTextoBusca,
  obterDataHojeBRT,
  verificarSecretTelegram,
} from '@/lib/telegram-bot'
import type { SupabaseClient } from '@supabase/supabase-js'

const MENSAGEM_AJUDA = `👋 <b>Monex no Telegram</b>

Mande gastos, receitas, transferências ou reservas em <b>texto ou áudio</b>:
• <i>"Gastei 35,90 no Uber no crédito C6"</i>
• <i>"Comprei fone de 300 em 3x no C6"</i>
• <i>"Gastei 100 de gasolina no crédito C6 abatendo da reserva Gasolina"</i>
• <i>"Gastei 200 no C6, metade é da minha namorada"</i>
• <i>"Paguei 120 de supermercado no Pix Nubank"</i>
• <i>"Resgatei 65 da reserva Manutenção para o Santander"</i>
• <i>"Guardei 300 na reserva Emergência saindo do C6"</i>
• <i>"Transferi 200 do Nubank para o C6"</i>

<b>Comandos rápidos:</b>
• /saldo — saldo real das suas contas
• /reservas — saldo atual das suas reservas/caixinhas
• /ultimos — lista os últimos 5 lançamentos feitos por aqui
• /desfazer — apaga o último lançamento feito por aqui (pode repetir para ir apagando os anteriores)
• /ajuda — exibe este guia novamente

<b>Consultas por texto ou áudio:</b>
• <i>"Me mande as últimas 10 compras no C6"</i>
• <i>"Últimas 15 compras gerais nos cartões"</i>
• <i>"Me mande as últimas 10 receitas"</i>`

interface TelegramUpdate {
  update_id?: number
  message?: {
    message_id?: number
    text?: string
    voice?: {
      file_id: string
      duration?: number
      mime_type?: string
    }
    audio?: {
      file_id: string
      duration?: number
      mime_type?: string
    }
    chat?: {
      id: number
      type?: string
      username?: string
      first_name?: string
    }
    from?: {
      id: number
      username?: string
      first_name?: string
    }
  }
}

async function garantirFaturaIdAdmin(
  admin: SupabaseClient,
  userId: string,
  card: DbCreditCard,
  year: number,
  month1To12: number
): Promise<string> {
  const datas = getDatasFatura(year, month1To12, card.closing_day, card.due_day)
  const { data: inv, error } = await admin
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
    throw new Error('Não foi possível localizar/criar a fatura: ' + (error?.message || ''))
  }
  return inv.id as string
}

async function montarResumoSaldos(admin: SupabaseClient, userId: string): Promise<string> {
  const [resContas, resTx] = await Promise.all([
    admin
      .from('accounts')
      .select('*')
      .eq('user_id', userId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true }),
    fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    }),
  ])

  const contas = (resContas.data as DbAccount[]) ?? []
  const txs = (resTx.data as DbTransaction[]) ?? []

  if (contas.length === 0) {
    return 'Você ainda não tem contas bancárias cadastradas no Monex.'
  }

  let total = 0
  const linhas = contas.map((c) => {
    const saldo = calcularSaldoRealConta(c, txs)
    if (c.include_in_total) total += saldo
    return `• <b>${escaparHtmlTelegram(c.name)}</b>: ${formatarMoedaBR(saldo)}`
  })

  return `💰 <b>Saldo real atual</b>\n\n${linhas.join('\n')}\n\n<b>Total geral:</b> ${formatarMoedaBR(
    normalizarMoeda(total)
  )}`
}

async function montarUltimasComprasCartao(params: {
  admin: SupabaseClient
  userId: string
  cartoes: DbCreditCard[]
  hojeIso: string
  cardScope?: 'specific' | 'all' | 'unspecified' | null
  cardName?: string | null
  limit?: number | null
}): Promise<string> {
  const { admin, userId, cartoes, hojeIso, cardScope, cardName, limit } = params

  if (cartoes.length === 0) {
    return 'Você ainda não tem cartões de crédito cadastrados no Monex.'
  }

  const qtd = Math.min(30, Math.max(1, Math.round(Number(limit) || 10)))
  const modoGeral = cardScope === 'all'
  let cartaoAlvo: DbCreditCard | null = null

  if (!modoGeral && cardName) {
    cartaoAlvo = encontrarPorNomeAproximado(cartoes, cardName)
  }

  // Se o usuário tem só 1 cartão e não especificou, usa direto o único cartão dele
  if (!modoGeral && !cartaoAlvo && cartoes.length === 1) {
    cartaoAlvo = cartoes[0]
  }

  // Se tem 2+ cartões e não especificou nem pediu "geral", mostra a lista de cartões + instrução clara
  if (!modoGeral && !cartaoAlvo) {
    const listaCartoes = cartoes.map((c) => `• <b>${escaparHtmlTelegram(c.name)}</b>`).join('\n')
    const exemploCard = escaparHtmlTelegram(cartoes[0].name)
    return `💳 <b>Qual cartão você quer consultar?</b>\n\nSeus cartões ativos:\n${listaCartoes}\n\nEspecifique o cartão ou peça no modo <b>geral</b> (todos juntos), por exemplo:\n• <i>"Últimas ${qtd} compras no ${exemploCard}"</i>\n• <i>"Últimas ${qtd} compras gerais nos cartões"</i>`
  }

  const [resTx, resFaturas] = await Promise.all([
    fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    }),
    admin.from('card_invoices').select('*').eq('user_id', userId),
  ])

  const txs = (resTx.data as DbTransaction[]) ?? []
  const faturas = (resFaturas.data as DbCardInvoice[]) ?? []
  const itens = selecionarUltimasComprasCartao({
    transactions: txs,
    cards: cartoes,
    invoices: faturas,
    hojeIso,
    cardId: modoGeral ? null : cartaoAlvo?.id ?? null,
    limit: qtd,
  })

  const tituloEscopo = modoGeral
    ? 'Todos os cartões (Geral)'
    : escaparHtmlTelegram(cartaoAlvo?.name || 'Cartão')

  if (itens.length === 0) {
    return `💳 Nenhuma compra encontrada até hoje (${formatarDataCurtaBR(
      hojeIso
    )}) em <b>${tituloEscopo}</b>.`
  }

  const mapaCartoes: Record<string, string> = {}
  cartoes.forEach((c) => {
    mapaCartoes[c.id] = c.name
  })

  let soma = 0
  const linhas = itens.map(({ tx, dataEfetiva, ehParcelaAnterior }, idx) => {
    soma += Number(tx.amount) || 0
    const parcStr =
      tx.installment_total && tx.installment_total > 1
        ? ` (${tx.installment_number ?? 1}/${tx.installment_total})`
        : ''
    const tagCard =
      modoGeral && tx.card_id && mapaCartoes[tx.card_id]
        ? ` <i>[${escaparHtmlTelegram(mapaCartoes[tx.card_id])}]</i>`
        : ''
    const tagParc = ehParcelaAnterior ? ' <i>(parc. início fatura)</i>' : ''

    return `${idx + 1}. <code>${formatarDataCurtaBR(dataEfetiva)}</code> • <b>${escaparHtmlTelegram(
      tx.description
    )}</b>${parcStr} — <b>${formatarMoedaBR(Number(tx.amount))}</b>${tagCard}${tagParc}`
  })

  return `💳 <b>Últimas ${itens.length} compras • ${tituloEscopo}</b>\n<i>(até hoje, ${formatarDataCurtaBR(
    hojeIso
  )})</i>\n\n${linhas.join('\n')}\n\n<b>Total listado:</b> ${formatarMoedaBR(
    normalizarMoeda(soma)
  )}`
}

async function montarUltimasReceitas(params: {
  admin: SupabaseClient
  userId: string
  contas: DbAccount[]
  hojeIso: string
  accountName?: string | null
  limit?: number | null
}): Promise<string> {
  const { admin, userId, contas, hojeIso, accountName, limit } = params
  const qtd = Math.min(30, Math.max(1, Math.round(Number(limit) || 10)))

  let contaAlvo: DbAccount | null = null
  if (accountName) {
    contaAlvo = encontrarPorNomeAproximado(contas, accountName)
    if (!contaAlvo) {
      const listaContas = contas.map((c) => `• <b>${escaparHtmlTelegram(c.name)}</b>`).join('\n')
      return `🏦 Não encontrei a conta <b>${escaparHtmlTelegram(
        accountName
      )}</b>.\n\nSuas contas ativas:\n${listaContas}\n\nOu peça <i>"Últimas ${qtd} receitas"</i> para ver de todas as contas.`
    }
  }

  const resTx = await fetchAllTransactions(admin, {
    inFilter: { column: 'user_id', values: [userId] },
  })
  const txs = (resTx.data as DbTransaction[]) ?? []

  const itens = selecionarUltimasReceitas({
    transactions: txs,
    hojeIso,
    accountId: contaAlvo?.id ?? null,
    limit: qtd,
  })

  const tituloEscopo = contaAlvo
    ? escaparHtmlTelegram(contaAlvo.name)
    : 'Todas as contas'

  if (itens.length === 0) {
    return `📈 Nenhuma receita recebida até hoje (${formatarDataCurtaBR(
      hojeIso
    )}) em <b>${tituloEscopo}</b>.`
  }

  const mapaContas: Record<string, string> = {}
  contas.forEach((c) => {
    mapaContas[c.id] = c.name
  })

  let soma = 0
  const linhas = itens.map((tx, idx) => {
    soma += Number(tx.amount) || 0
    const dataRef = tx.paid_date || tx.date
    const tagConta =
      !contaAlvo && tx.account_id && mapaContas[tx.account_id]
        ? ` <i>[${escaparHtmlTelegram(mapaContas[tx.account_id])}]</i>`
        : ''
    const tagTipo =
      tx.kind === 'reembolso_terceiro'
        ? ' <i>(reembolso)</i>'
        : tx.kind === 'rendimento_reserva'
          ? ' <i>(rendimento)</i>'
          : ''

    return `${idx + 1}. <code>${formatarDataCurtaBR(dataRef)}</code> • <b>${escaparHtmlTelegram(
      tx.description
    )}</b> — <b>+ ${formatarMoedaBR(Number(tx.amount))}</b>${tagConta}${tagTipo}`
  })

  return `📈 <b>Últimas ${itens.length} receitas • ${tituloEscopo}</b>\n<i>(recebidas até hoje, ${formatarDataCurtaBR(
    hojeIso
  )})</i>\n\n${linhas.join('\n')}\n\n<b>Total listado:</b> + ${formatarMoedaBR(
    normalizarMoeda(soma)
  )}`
}

async function montarResumoReservas(admin: SupabaseClient, userId: string): Promise<string> {
  const [resRes, resTx] = await Promise.all([
    admin
      .from('reserves')
      .select('*')
      .eq('user_id', userId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true }),
    fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    }),
  ])

  const reservas = (resRes.data as DbReserve[]) ?? []
  const txs = (resTx.data as DbTransaction[]) ?? []

  if (reservas.length === 0) {
    return 'Você ainda não tem reservas/caixinhas cadastradas no Monex.'
  }

  let total = 0
  const linhas = reservas.map((r) => {
    const saldo = calcularSaldoReserva(r.id, txs)
    total += saldo
    const metaStr = r.target_amount ? ` <i>(meta ${formatarMoedaBR(Number(r.target_amount))})</i>` : ''
    return `• <b>${escaparHtmlTelegram(r.name)}</b>: ${formatarMoedaBR(saldo)}${metaStr}`
  })

  return `🐷 <b>Saldo atual das reservas</b>\n\n${linhas.join(
    '\n'
  )}\n\n<b>Total reservado:</b> ${formatarMoedaBR(normalizarMoeda(total))}`
}

const MSG_SEM_PERMISSAO_CONSULTA =
  '🔒 Seu vínculo está configurado como <b>Só lançamentos</b>. Você pode registrar movimentações e usar /ultimos ou /desfazer normalmente; peça ao administrador da conta para liberar consultas de saldo e extratos se precisar.'

function extrairAutorTelegram(notes: string | null): string | null {
  if (!notes || !notes.startsWith('via_telegram:')) return null
  const nome = notes.slice('via_telegram:'.length).trim()
  return nome || null
}

async function listarUltimosLancamentosTelegram(
  admin: SupabaseClient,
  userId: string,
  filtroNotaExata?: string | null
): Promise<string> {
  let query = admin
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(15)

  query = filtroNotaExata ? query.eq('notes', filtroNotaExata) : query.like('notes', 'via_telegram%')

  const { data, error } = await query

  if (error || !data || data.length === 0) {
    return 'Você ainda não fez nenhum lançamento pelo Telegram.'
  }

  const txs = data as DbTransaction[]
  // Agrupa compras parceladas pelo installment_group_id para não repetir a mesma compra 3x
  const vistosGrupo = new Set<string>()
  const unicos: DbTransaction[] = []
  for (const tx of txs) {
    if (tx.installment_group_id) {
      if (vistosGrupo.has(tx.installment_group_id)) continue
      vistosGrupo.add(tx.installment_group_id)
    }
    unicos.push(tx)
    if (unicos.length >= 5) break
  }

  const linhas = unicos.map((tx, idx) => {
    const parc =
      tx.installment_total && tx.installment_total > 1 ? ` (${tx.installment_total}x)` : ''
    const autor = extrairAutorTelegram(tx.notes)
    const autorTag = autor ? ` • <i>por ${escaparHtmlTelegram(autor)}</i>` : ''
    return `${idx + 1}. <b>${escaparHtmlTelegram(tx.description)}</b>${parc} — ${formatarMoedaBR(
      Number(tx.amount)
    )} <i>(${formatarDataCurtaBR(tx.date)})</i>${autorTag}`
  })

  return `🧾 <b>Últimos lançamentos via Telegram</b>\n\n${linhas.join(
    '\n'
  )}\n\n<i>Envie /desfazer para apagar o nº 1 da lista (você pode repetir /desfazer para ir apagando os anteriores em sequência).</i>`
}

async function desfazerUltimoLancamentoTelegram(
  admin: SupabaseClient,
  userId: string,
  filtroNotaExata?: string | null
): Promise<string> {
  let query = admin
    .from('transactions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)

  query = filtroNotaExata ? query.eq('notes', filtroNotaExata) : query.like('notes', 'via_telegram%')

  const { data: ultimas, error } = await query

  if (error || !ultimas || ultimas.length === 0) {
    return 'Não encontrei nenhum lançamento recente feito pelo Telegram para desfazer.'
  }

  const alvo = ultimas[0] as DbTransaction

  if (alvo.installment_group_id) {
    const { data: parcelas } = await admin
      .from('transactions')
      .select('id')
      .eq('user_id', userId)
      .eq('installment_group_id', alvo.installment_group_id)

    const idsParcelas = ((parcelas ?? []) as { id: string }[]).map((p) => p.id)
    if (idsParcelas.length > 0) {
      await admin
        .from('transactions')
        .delete()
        .eq('user_id', userId)
        .in('related_transaction_id', idsParcelas)
    }

    await admin
      .from('transactions')
      .delete()
      .eq('user_id', userId)
      .eq('installment_group_id', alvo.installment_group_id)

    return `↩️ Compra parcelada removida: <b>${escaparHtmlTelegram(alvo.description)}</b> (${alvo.installment_total}x).`
  }

  // Remove também reembolsos/coberturas vinculados à compra, se houver
  await admin
    .from('transactions')
    .delete()
    .eq('user_id', userId)
    .eq('related_transaction_id', alvo.id)

  await admin.from('transactions').delete().eq('user_id', userId).eq('id', alvo.id)
  return `↩️ Lançamento removido: <b>${escaparHtmlTelegram(alvo.description)}</b> (${formatarMoedaBR(
    Number(alvo.amount)
  )}).`
}

/**
 * GET /api/webhooks/telegram
 * Endpoint de verificação rápida de saúde (healthcheck) do webhook.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'monex-telegram-webhook',
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.GEMINI_API_KEY),
  })
}

/**
 * POST /api/webhooks/telegram
 * Recebe updates oficiais da Telegram Bot API, valida o header secreto
 * `X-Telegram-Bot-Api-Secret-Token`, identifica o usuário vinculado, interpreta com Gemini
 * e registra no Supabase.
 */
export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (expectedSecret) {
    const headerSecret = request.headers.get('x-telegram-bot-api-secret-token')
    if (!verificarSecretTelegram(headerSecret, expectedSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  let update: TelegramUpdate
  try {
    update = (await request.json()) as TelegramUpdate
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const msg = update.message
  if (!msg || !msg.chat?.id) {
    return NextResponse.json({ ok: true, ignored: true })
  }

  const chatId = String(msg.chat.id)
  const username = msg.from?.username || msg.chat.username || null
  const admin = getSupabaseAdmin()

  if (!admin) {
    console.error('[Monex Telegram] SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.')
    return NextResponse.json({ ok: true, status: 'server_misconfigured' })
  }

  const textoBruto = msg.text?.trim() || ''
  const audioFileId = msg.voice?.file_id || msg.audio?.file_id || null

  if (!textoBruto && !audioFileId) {
    await enviarMensagemTelegram({
      chatId,
      text: 'Envie uma mensagem de <b>texto</b> ou <b>áudio</b>! Exemplo: <i>"Gastei 35,90 no Uber no crédito C6"</i>.',
    })
    return NextResponse.json({ ok: true })
  }

  const texto = textoBruto

  try {
    // 1. Fluxo de vínculo seguro: usuário enviou MONEX-XXXXXX (ou /start MONEX-XXXXXX)
    // Procura primeiro na tabela multi-membros `telegram_links` e mantém fallback em `profiles`.
    const codigoVinculo = texto ? extrairCodigoVinculo(texto) : null
    if (codigoVinculo) {
      const { data: linkRow, error: errBuscaLink } = await admin
        .from('telegram_links')
        .select('*')
        .eq('link_code', codigoVinculo)
        .maybeSingle()

      if (!errBuscaLink && linkRow) {
        const alvo = linkRow as DbTelegramLink
        if (alvo.link_expires_at && new Date(alvo.link_expires_at).getTime() < Date.now()) {
          await enviarMensagemTelegram({
            chatId,
            text: '⏰ Esse código expirou. Gere um novo código no Monex em <b>Perfil → Automação Telegram</b>.',
          })
          return NextResponse.json({ ok: true })
        }

        const { error: errAtiv } = await admin
          .from('telegram_links')
          .update({
            telegram_chat_id: chatId,
            telegram_username: username ? `@${username}` : null,
            verified_at: new Date().toISOString(),
            link_code: null,
            link_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', alvo.id)

        if (errAtiv) {
          await enviarMensagemTelegram({
            chatId,
            text: '⚠️ Este Telegram já está vinculado a uma conta Monex. Desvincule lá primeiro antes de vincular novamente.',
          })
          return NextResponse.json({ ok: true })
        }

        const papelTexto = alvo.role === 'member' ? 'Só lançamentos' : 'Acesso completo'
        await enviarMensagemTelegram({
          chatId,
          text: `✅ <b>Telegram vinculado com sucesso como ${escaparHtmlTelegram(
            alvo.label
          )}!</b>\n<i>Permissão: ${papelTexto}</i>\n\nAgora é só mandar seus gastos aqui em texto ou áudio. Exemplo:\n• <i>"Gastei 35,90 no Uber no crédito C6"</i>\n• <i>"Paguei 80 de mercado no Pix Nubank"</i>\n\nDigite /ajuda a qualquer momento para ver os comandos.`,
        })
        return NextResponse.json({ ok: true })
      }

      // Fallback legado em `profiles` (caso a tabela `telegram_links` ainda não tenha sido criada)
      const { data: perfilCodigo } = await admin
        .from('profiles')
        .select('id, full_name, telegram_link_expires_at')
        .eq('telegram_link_code', codigoVinculo)
        .maybeSingle()

      if (!perfilCodigo) {
        await enviarMensagemTelegram({
          chatId,
          text: '❌ Código não encontrado. Abra o Monex → <b>Perfil</b> → <b>Automação Telegram</b> e gere um novo código.',
        })
        return NextResponse.json({ ok: true })
      }

      if (
        perfilCodigo.telegram_link_expires_at &&
        new Date(perfilCodigo.telegram_link_expires_at).getTime() < Date.now()
      ) {
        await enviarMensagemTelegram({
          chatId,
          text: '⏰ Esse código expirou. Gere um novo código no Monex em <b>Perfil → Automação Telegram</b>.',
        })
        return NextResponse.json({ ok: true })
      }

      const { error: errLink } = await admin
        .from('profiles')
        .update({
          telegram_chat_id: chatId,
          telegram_username: username ? `@${username}` : null,
          telegram_verified_at: new Date().toISOString(),
          telegram_link_code: null,
          telegram_link_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', perfilCodigo.id)

      if (errLink) {
        await enviarMensagemTelegram({
          chatId,
          text: '⚠️ Este Telegram já está vinculado a outra conta Monex. Desvincule lá primeiro.',
        })
        return NextResponse.json({ ok: true })
      }

      const primeiroNome = perfilCodigo.full_name
        ? `, ${escaparHtmlTelegram(perfilCodigo.full_name.split(' ')[0])}`
        : ''
      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Telegram vinculado com sucesso${primeiroNome}!</b>\n\nAgora é só mandar seus gastos aqui em texto ou áudio. Exemplo:\n• <i>"Gastei 35,90 no Uber no crédito C6"</i>\n• <i>"Paguei 80 de mercado no Pix Nubank"</i>\n\nDigite /ajuda a qualquer momento para ver os comandos.`,
      })
      return NextResponse.json({ ok: true })
    }

    // 2. Identifica usuário e permissão pelo chat_id (prioriza `telegram_links`, fallback em `profiles`)
    let userId: string | null = null
    let memberLabel = ''
    let memberRole: TelegramLinkRole = 'admin'

    const { data: linkVerificado, error: errLinkVerif } = await admin
      .from('telegram_links')
      .select('user_id, label, role')
      .eq('telegram_chat_id', chatId)
      .not('verified_at', 'is', null)
      .maybeSingle()

    if (!errLinkVerif && linkVerificado) {
      userId = linkVerificado.user_id as string
      memberLabel = String(linkVerificado.label || '').trim()
      memberRole = linkVerificado.role === 'member' ? 'member' : 'admin'
    } else {
      const { data: perfil } = await admin
        .from('profiles')
        .select('id, full_name')
        .eq('telegram_chat_id', chatId)
        .not('telegram_verified_at', 'is', null)
        .maybeSingle()

      if (perfil) {
        userId = perfil.id as string
        memberLabel = String(perfil.full_name || '').split(' ')[0]?.trim() || ''
        memberRole = 'admin'
      }
    }

    if (!userId) {
      await enviarMensagemTelegram({
        chatId,
        text: '🔒 Seu Telegram ainda não está vinculado ao Monex.\n\n<b>Como ativar em 10 segundos:</b>\n1. Abra o Monex e clique no seu <b>Perfil</b>.\n2. Em <b>Automação Telegram</b>, clique em <b>Adicionar pessoa / Gerar código</b>.\n3. Envie o código <code>MONEX-XXXXXX</code> aqui nesta conversa.',
      })
      return NextResponse.json({ ok: true })
    }

    const notaOrigem = memberLabel ? `via_telegram:${memberLabel}` : 'via_telegram'
    const filtroNotaPropria = memberRole === 'member' ? notaOrigem : null
    const textoNorm = normalizarTextoBusca(texto.replace(/^\//, ''))

    // 3. Comandos rápidos em texto (instantâneos e sem gastar cota de IA)
    if (texto) {
      if (['start', 'ajuda', 'help', 'menu', 'oi', 'ola', 'comandos'].includes(textoNorm)) {
        await enviarMensagemTelegram({ chatId, text: MENSAGEM_AJUDA })
        return NextResponse.json({ ok: true })
      }

      if (['saldo', 'saldos', 'meu saldo', 'quanto tenho'].includes(textoNorm)) {
        if (memberRole === 'member') {
          await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
          return NextResponse.json({ ok: true })
        }
        const resumo = await montarResumoSaldos(admin, userId)
        await enviarMensagemTelegram({ chatId, text: resumo })
        return NextResponse.json({ ok: true })
      }

      if (['reservas', 'reserva', 'caixinhas', 'caixinha', 'metas'].includes(textoNorm)) {
        if (memberRole === 'member') {
          await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
          return NextResponse.json({ ok: true })
        }
        const resumo = await montarResumoReservas(admin, userId)
        await enviarMensagemTelegram({ chatId, text: resumo })
        return NextResponse.json({ ok: true })
      }

      if (['ultimos', 'ultimo', 'historico', 'recentes'].includes(textoNorm)) {
        const lista = await listarUltimosLancamentosTelegram(admin, userId, filtroNotaPropria)
        await enviarMensagemTelegram({ chatId, text: lista })
        return NextResponse.json({ ok: true })
      }

      if (['desfazer', 'cancelar ultimo', 'apagar ultimo'].includes(textoNorm)) {
        const msgDesf = await desfazerUltimoLancamentoTelegram(admin, userId, filtroNotaPropria)
        await enviarMensagemTelegram({ chatId, text: msgDesf })
        return NextResponse.json({ ok: true })
      }
    }

    // Se veio áudio/voz, baixa do Telegram em base64 para enviar direto ao Gemini multimodal
    let audioPayload: { base64: string; mimeType: string } | null = null
    if (!texto && audioFileId) {
      audioPayload = await baixarAudioTelegramBase64({ fileId: audioFileId })
      if (!audioPayload) {
        await enviarMensagemTelegram({
          chatId,
          text: '⚠️ Não consegui baixar o seu áudio do Telegram. Tente gravar novamente ou enviar em texto.',
        })
        return NextResponse.json({ ok: true })
      }
    }

    // 4. Carrega contexto real do usuário (contas, cartões, reservas, categorias) para o Gemini
    const [resContas, resCartoes, resReservas, resCats] = await Promise.all([
      admin
        .from('accounts')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      admin
        .from('credit_cards')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      admin
        .from('reserves')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false)
        .order('created_at', { ascending: true }),
      admin
        .from('budget_categories')
        .select('*')
        .eq('user_id', userId)
        .eq('is_archived', false),
    ])

    const contas = (resContas.data as DbAccount[]) ?? []
    const cartoes = (resCartoes.data as DbCreditCard[]) ?? []
    const reservas = (resReservas.data as DbReserve[]) ?? []
    const categorias = (resCats.data as DbBudgetCategory[]) ?? []
    const mapaCatsPorId: Record<string, string> = {}
    categorias.forEach((c) => {
      mapaCatsPorId[c.id] = c.name
    })

    const hojeIso = obterDataHojeBRT()

    const intent = await interpretarMensagemComGemini(
      texto,
      {
        hojeIso,
        contas: contas.map((c) => ({ id: c.id, name: c.name, account_type: c.account_type })),
        cartoes: cartoes.map((c) => ({ id: c.id, name: c.name })),
        reservas: reservas.map((r) => ({ id: r.id, name: r.name })),
        categorias: categorias
          .filter((c) => c.system_key !== 'cards_total')
          .map((c) => ({
            id: c.id,
            name: c.name,
            section: c.section,
            parent_name: c.parent_id ? mapaCatsPorId[c.parent_id] ?? null : null,
          })),
      },
      audioPayload
    )

    if (intent.action === 'help') {
      await enviarMensagemTelegram({ chatId, text: MENSAGEM_AJUDA })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'balance_summary') {
      if (memberRole === 'member') {
        await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
        return NextResponse.json({ ok: true })
      }
      const resumo = await montarResumoSaldos(admin, userId)
      await enviarMensagemTelegram({ chatId, text: resumo })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'reserves_summary') {
      if (memberRole === 'member') {
        await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
        return NextResponse.json({ ok: true })
      }
      const resumo = await montarResumoReservas(admin, userId)
      await enviarMensagemTelegram({ chatId, text: resumo })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'recent_card_purchases') {
      if (memberRole === 'member') {
        await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
        return NextResponse.json({ ok: true })
      }
      const listaCompras = await montarUltimasComprasCartao({
        admin,
        userId,
        cartoes,
        hojeIso,
        cardScope: intent.card_scope,
        cardName: intent.card_name,
        limit: intent.limit,
      })
      await enviarMensagemTelegram({ chatId, text: listaCompras })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'recent_incomes') {
      if (memberRole === 'member') {
        await enviarMensagemTelegram({ chatId, text: MSG_SEM_PERMISSAO_CONSULTA })
        return NextResponse.json({ ok: true })
      }
      const listaReceitas = await montarUltimasReceitas({
        admin,
        userId,
        contas,
        hojeIso,
        accountName: intent.account_name,
        limit: intent.limit,
      })
      await enviarMensagemTelegram({ chatId, text: listaReceitas })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'undo_last') {
      const msgDesf = await desfazerUltimoLancamentoTelegram(admin, userId, filtroNotaPropria)
      await enviarMensagemTelegram({ chatId, text: msgDesf })
      return NextResponse.json({ ok: true })
    }

    if (intent.action === 'clarify' || !intent.amount || intent.amount <= 0) {
      await enviarMensagemTelegram({
        chatId,
        text: escaparHtmlTelegram(
          intent.reply_message ||
            'Não consegui identificar o valor ou os detalhes. Tente: "Gastei 40 no mercado no Pix C6".'
        ),
      })
      return NextResponse.json({ ok: true })
    }

    // 5. Executa a gravação no Supabase usando exatamente as regras do Monex
    const valorTotal = normalizarMoeda(Number(intent.amount))
    const descricao = (intent.description || 'Lançamento via Telegram').trim()
    const dataIso =
      intent.date && /^\d{4}-\d{2}-\d{2}$/.test(intent.date) ? intent.date : hojeIso
    const kind = intent.kind || 'despesa'
    const paymentMethod = intent.payment_method || (intent.card_name ? 'credito' : 'pix')
    const alreadyPaid = intent.already_paid ?? dataIso <= hojeIso

    // 5A. Compra no Cartão de Crédito (à vista ou parcelada, com suporte a terceiro e provisão)
    if (kind === 'despesa' && paymentMethod === 'credito') {
      const cartao =
        encontrarPorNomeAproximado(cartoes, intent.card_name) ||
        (cartoes.length === 1 ? cartoes[0] : null)

      if (!cartao) {
        const opcoes = cartoes.map((c) => escaparHtmlTelegram(c.name)).join(', ') || 'nenhum cadastrado'
        await enviarMensagemTelegram({
          chatId,
          text: `💳 Qual cartão você usou? Seus cartões ativos: <b>${opcoes}</b>.\nEx.: <i>"Gastei ${valorTotal
            .toFixed(2)
            .replace('.', ',')} em ${escaparHtmlTelegram(descricao)} no crédito ${escaparHtmlTelegram(
            cartoes[0]?.name || 'C6'
          )}"</i>.`,
        })
        return NextResponse.json({ ok: true })
      }

      // Valida parte de terceiro (se informada)
      const valorTerceiroTotal =
        intent.third_party_amount && Number(intent.third_party_amount) > 0
          ? Math.min(valorTotal, normalizarMoeda(Number(intent.third_party_amount)))
          : 0
      const nomeTerceiro =
        valorTerceiroTotal > 0 ? (intent.third_party_name?.trim() || 'Terceiro') : null

      // Valida provisão / abatimento (se informado)
      const restanteAposTerceiro = Math.max(0, normalizarMoeda(valorTotal - valorTerceiroTotal))
      let valorProvisaoTotal = 0
      let provTipoFinal: 'reserva' | 'conta' | null = null
      let provNomeFinal: string | null = null
      let provReservaObj: DbReserve | null = null
      let provContaObj: DbAccount | null = null

      if (
        restanteAposTerceiro > 0 &&
        (Number(intent.provision_amount || 0) > 0 || intent.provision_source_name)
      ) {
        const brutoProv =
          Number(intent.provision_amount || 0) > 0
            ? Number(intent.provision_amount)
            : restanteAposTerceiro
        const provSolicitada = Math.min(restanteAposTerceiro, normalizarMoeda(brutoProv))

        if (intent.provision_source_type === 'conta') {
          provContaObj = encontrarPorNomeAproximado(contas, intent.provision_source_name)
          if (!provContaObj) {
            provReservaObj = encontrarPorNomeAproximado(reservas, intent.provision_source_name)
          }
        } else {
          provReservaObj = encontrarPorNomeAproximado(reservas, intent.provision_source_name)
          if (!provReservaObj) {
            provContaObj = encontrarPorNomeAproximado(contas, intent.provision_source_name)
          }
        }

        if (provReservaObj) {
          valorProvisaoTotal = provSolicitada
          provTipoFinal = 'reserva'
          provNomeFinal = provReservaObj.name
        } else if (provContaObj) {
          valorProvisaoTotal = provSolicitada
          provTipoFinal = 'conta'
          provNomeFinal = provContaObj.name
        } else {
          const opRes = reservas.map((r) => escaparHtmlTelegram(r.name)).join(', ') || 'nenhuma'
          const opAcc = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ') || 'nenhuma'
          await enviarMensagemTelegram({
            chatId,
            text: `🐷 Não encontrei a reserva ou conta <b>${escaparHtmlTelegram(
              intent.provision_source_name || ''
            )}</b> para abater.\n• Reservas: <b>${opRes}</b>\n• Contas: <b>${opAcc}</b>`,
          })
          return NextResponse.json({ ok: true })
        }
      }

      const numParcelas = Math.min(48, Math.max(1, Math.round(Number(intent.installments) || 1)))
      const periodoBase = calcularPeriodoFatura(dataIso, cartao.closing_day)
      const groupId = numParcelas > 1 ? crypto.randomUUID() : null
      const valorParcelaBase = normalizarMoeda(valorTotal / numParcelas)
      const terceiroParcelaBase = normalizarMoeda(valorTerceiroTotal / numParcelas)
      const provisaoParcelaBase = normalizarMoeda(valorProvisaoTotal / numParcelas)

      for (let i = 0; i < numParcelas; i++) {
        const periodo = adicionarMeses(periodoBase.year, periodoBase.month, i)
        const invoiceId = await garantirFaturaIdAdmin(
          admin,
          userId,
          cartao,
          periodo.year,
          periodo.month
        )
        const valorParcela =
          i === numParcelas - 1
            ? normalizarMoeda(valorTotal - valorParcelaBase * (numParcelas - 1))
            : valorParcelaBase
        const terceiroParcela =
          valorTerceiroTotal > 0
            ? i === numParcelas - 1
              ? normalizarMoeda(valorTerceiroTotal - terceiroParcelaBase * (numParcelas - 1))
              : terceiroParcelaBase
            : 0
        const provisaoParcela =
          valorProvisaoTotal > 0
            ? i === numParcelas - 1
              ? normalizarMoeda(valorProvisaoTotal - provisaoParcelaBase * (numParcelas - 1))
              : provisaoParcelaBase
            : 0
        const datasCicloParcela = getDatasFatura(
          periodo.year,
          periodo.month,
          cartao.closing_day,
          cartao.due_day
        )
        const dataParcela = i === 0 ? dataIso : datasCicloParcela.aberturaIso

        const { data: txCriada, error: errIns } = await admin
          .from('transactions')
          .insert({
            user_id: userId,
            kind: 'despesa',
            description: descricao,
            amount: valorParcela,
            date: dataParcela,
            paid_date: null,
            status: 'a_vencer',
            payment_method: 'credito',
            card_id: cartao.id,
            invoice_id: invoiceId,
            category_id: null,
            installment_group_id: groupId,
            installment_number: numParcelas > 1 ? i + 1 : null,
            installment_total: numParcelas > 1 ? numParcelas : null,
            third_party_amount: terceiroParcela,
            third_party_name: nomeTerceiro,
            provision_amount: provisaoParcela,
            provision_source_type: provisaoParcela > 0 ? provTipoFinal : null,
            provision_source_name: provisaoParcela > 0 ? provNomeFinal : null,
            show_in_planning: false,
            notes: notaOrigem,
          })
          .select('id')
          .single()
        if (errIns) throw errIns

        const sufixoParc = numParcelas > 1 ? ` (${i + 1}/${numParcelas})` : ''
        const datasFat = getDatasFatura(
          periodo.year,
          periodo.month,
          cartao.closing_day,
          cartao.due_day
        )

        if (terceiroParcela > 0 && txCriada?.id) {
          await admin.from('transactions').insert({
            user_id: userId,
            kind: 'reembolso_terceiro',
            description: `Reembolso ${nomeTerceiro || 'terceiro'} • ${descricao}${sufixoParc}`,
            amount: terceiroParcela,
            date: datasFat.vencimentoIso,
            paid_date: null,
            status: 'a_receber',
            payment_method: 'pix',
            account_id: cartao.linked_account_id,
            card_id: cartao.id,
            invoice_id: invoiceId,
            third_party_name: nomeTerceiro || 'Terceiro',
            related_transaction_id: txCriada.id,
            show_in_planning: true,
            notes: 'Reembolso de compra compartilhada no cartão (não conta como receita no Orçamento)',
          })
        }

        if (provisaoParcela > 0 && txCriada?.id) {
          if (provTipoFinal === 'reserva' && provReservaObj) {
            await admin.from('transactions').insert({
              user_id: userId,
              kind: 'resgate_reserva',
              description: `Cobertura ${cartao.name} (${provReservaObj.name}) • ${descricao}${sufixoParc}`,
              amount: provisaoParcela,
              date: datasFat.vencimentoIso,
              paid_date: null,
              status: 'a_receber',
              payment_method: 'transferencia',
              account_id: cartao.linked_account_id,
              reserve_id: provReservaObj.id,
              card_id: cartao.id,
              invoice_id: invoiceId,
              related_transaction_id: txCriada.id,
              show_in_planning: true,
              notes: 'cobertura_fatura',
            })
          } else if (
            provTipoFinal === 'conta' &&
            provContaObj &&
            provContaObj.id !== cartao.linked_account_id
          ) {
            await admin.from('transactions').insert({
              user_id: userId,
              kind: 'transferencia',
              description: `Transferência cobertura ${cartao.name} • ${descricao}${sufixoParc}`,
              amount: provisaoParcela,
              date: datasFat.vencimentoIso,
              paid_date: null,
              status: 'pendente',
              payment_method: 'transferencia',
              account_id: provContaObj.id,
              destination_account_id: cartao.linked_account_id,
              card_id: cartao.id,
              invoice_id: invoiceId,
              related_transaction_id: txCriada.id,
              show_in_planning: true,
              notes: 'cobertura_fatura',
            })
          }
        }
      }

      const resTxs = await fetchAllTransactions(admin, {
        inFilter: { column: 'user_id', values: [userId] },
      })
      const limiteDisponivel = calcularLimiteDisponivelCartao(
        cartao,
        (resTxs.data as DbTransaction[]) ?? [],
        hojeIso
      )

      const parcLabel =
        numParcelas > 1
          ? ` (${numParcelas}x de ${formatarMoedaBR(valorParcelaBase)})`
          : ' (à vista)'

      const suaParteLiquida = Math.max(
        0,
        normalizarMoeda(valorTotal - valorTerceiroTotal - valorProvisaoTotal)
      )
      const extrasLinhas: string[] = []
      if (valorTerceiroTotal > 0) {
        extrasLinhas.push(
          `• Terceiro (${escaparHtmlTelegram(nomeTerceiro || 'Terceiro')}): <b>${formatarMoedaBR(
            valorTerceiroTotal
          )}</b> <i>(A receber no Planejamento)</i>`
        )
      }
      if (valorProvisaoTotal > 0 && provNomeFinal) {
        extrasLinhas.push(
          `• Abatido com ${provTipoFinal === 'reserva' ? 'reserva' : 'conta'} <b>${escaparHtmlTelegram(
            provNomeFinal
          )}</b>: <b>${formatarMoedaBR(valorProvisaoTotal)}</b>`
        )
      }
      if (extrasLinhas.length > 0) {
        extrasLinhas.push(`• Sua parte líquida: <b>${formatarMoedaBR(suaParteLiquida)}</b>`)
      }

      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Compra no crédito lançada!</b>\n\n• <b>${escaparHtmlTelegram(
          descricao
        )}</b>: ${formatarMoedaBR(valorTotal)}${parcLabel}\n• Cartão: <b>${escaparHtmlTelegram(
          cartao.name
        )}</b> (Fatura ${String(periodoBase.month).padStart(2, '0')}/${
          periodoBase.year
        })\n• Data: ${formatarDataCurtaBR(dataIso)}${
          extrasLinhas.length > 0 ? `\n${extrasLinhas.join('\n')}` : ''
        }\n• Limite disponível: <b>${formatarMoedaBR(
          limiteDisponivel
        )}</b>\n\n<i>Errou algo? Envie /desfazer.</i>`,
      })
      return NextResponse.json({ ok: true })
    }

    // 5A-2. Aporte ou Resgate em Reserva / Caixinha
    if (kind === 'aporte_reserva' || kind === 'resgate_reserva') {
      const reserva =
        encontrarPorNomeAproximado(reservas, intent.reserve_name) ||
        (reservas.length === 1 ? reservas[0] : null)

      if (!reserva) {
        const opcoes = reservas.map((r) => escaparHtmlTelegram(r.name)).join(', ') || 'nenhuma cadastrada'
        await enviarMensagemTelegram({
          chatId,
          text: `🐷 Qual reserva/caixinha você quer usar?\nSuas reservas ativas: <b>${opcoes}</b>.\nEx.: <i>"Resgatei ${valorTotal
            .toFixed(2)
            .replace('.', ',')} da reserva ${escaparHtmlTelegram(
            reservas[0]?.name || 'Emergência'
          )} para o Santander"</i>.`,
        })
        return NextResponse.json({ ok: true })
      }

      const conta =
        encontrarPorNomeAproximado(contas, intent.account_name) ||
        (reserva.linked_account_id
          ? contas.find((c) => c.id === reserva.linked_account_id) ?? null
          : null) ||
        (contas.length === 1 ? contas[0] : null)

      if (!conta) {
        const opcoes = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ')
        await enviarMensagemTelegram({
          chatId,
          text: `🏦 Qual conta bancária participou dessa movimentação com a reserva <b>${escaparHtmlTelegram(
            reserva.name
          )}</b>?\nSuas contas: <b>${opcoes}</b>.`,
        })
        return NextResponse.json({ ok: true })
      }

      const ehResgate = kind === 'resgate_reserva'
      const statusRes = alreadyPaid ? 'concluida' : ehResgate ? 'a_receber' : 'pendente'
      const descFinal =
        descricao && descricao !== 'Lançamento via Telegram'
          ? descricao
          : ehResgate
            ? `Resgate ${reserva.name}`
            : `Aporte ${reserva.name}`

      const { error: errRes } = await admin.from('transactions').insert({
        user_id: userId,
        kind,
        description: descFinal,
        amount: valorTotal,
        date: dataIso,
        paid_date: alreadyPaid ? dataIso : null,
        status: statusRes,
        payment_method: 'transferencia',
        account_id: conta.id,
        reserve_id: reserva.id,
        show_in_planning: !alreadyPaid,
        notes: notaOrigem,
      })
      if (errRes) throw errRes

      const resTxPos = await fetchAllTransactions(admin, {
        inFilter: { column: 'user_id', values: [userId] },
      })
      const txsAtual = (resTxPos.data as DbTransaction[]) ?? []
      const novoSaldoReserva = calcularSaldoReserva(reserva.id, txsAtual)
      const novoSaldoConta = calcularSaldoRealConta(conta, txsAtual)

      const tituloRes = ehResgate ? 'Resgate de reserva registrado!' : 'Aporte em reserva registrado!'
      const direcao = ehResgate
        ? `<b>${escaparHtmlTelegram(reserva.name)}</b> → <b>${escaparHtmlTelegram(conta.name)}</b>`
        : `<b>${escaparHtmlTelegram(conta.name)}</b> → <b>${escaparHtmlTelegram(reserva.name)}</b>`

      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>${tituloRes}</b>\n\n🐷 <b>${formatarMoedaBR(
          valorTotal
        )}</b> (${direcao})\n• Data: ${formatarDataCurtaBR(dataIso)} (${
          alreadyPaid ? 'Efetivado' : 'Previsto no Planejamento'
        })\n• Saldo reserva ${escaparHtmlTelegram(reserva.name)}: <b>${formatarMoedaBR(
          novoSaldoReserva
        )}</b>\n• Saldo conta ${escaparHtmlTelegram(conta.name)}: <b>${formatarMoedaBR(
          novoSaldoConta
        )}</b>\n\n<i>Errou algo? Envie /desfazer.</i>`,
      })
      return NextResponse.json({ ok: true })
    }

    // 5B. Transferência entre contas
    if (kind === 'transferencia') {
      const origem = encontrarPorNomeAproximado(contas, intent.account_name)
      const destino = encontrarPorNomeAproximado(contas, intent.destination_account_name)

      if (!origem || !destino || origem.id === destino.id) {
        const opcoes = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ')
        await enviarMensagemTelegram({
          chatId,
          text: `🔄 Preciso saber a conta de origem e a de destino.\nSuas contas: <b>${opcoes}</b>.\nEx.: <i>"Transferi 200 do Nubank para o C6"</i>.`,
        })
        return NextResponse.json({ ok: true })
      }

      const { error: errTr } = await admin.from('transactions').insert({
        user_id: userId,
        kind: 'transferencia',
        description: descricao,
        amount: valorTotal,
        date: dataIso,
        paid_date: alreadyPaid ? dataIso : null,
        status: alreadyPaid ? 'concluida' : 'pendente',
        payment_method: 'transferencia',
        account_id: origem.id,
        destination_account_id: destino.id,
        show_in_planning: !alreadyPaid,
        notes: notaOrigem,
      })
      if (errTr) throw errTr

      await enviarMensagemTelegram({
        chatId,
        text: `✅ <b>Transferência registrada!</b>\n\n• <b>${formatarMoedaBR(
          valorTotal
        )}</b> de <b>${escaparHtmlTelegram(origem.name)}</b> → <b>${escaparHtmlTelegram(
          destino.name
        )}</b>\n• Status: ${alreadyPaid ? 'Concluída' : 'Pendente'} (${formatarDataCurtaBR(
          dataIso
        )})\n\n<i>Envie /desfazer se precisar remover.</i>`,
      })
      return NextResponse.json({ ok: true })
    }

    // 5C. Despesa em conta (Pix/Débito/Boleto/Dinheiro) ou Receita
    const conta =
      encontrarPorNomeAproximado(contas, intent.account_name) ||
      (paymentMethod === 'dinheiro'
        ? contas.find((c) => c.account_type === 'especie') ?? null
        : null) ||
      (contas.length === 1 ? contas[0] : null)

    if (!conta) {
      const opcoes = contas.map((c) => escaparHtmlTelegram(c.name)).join(', ') || 'nenhuma cadastrada'
      await enviarMensagemTelegram({
        chatId,
        text: `🏦 Em qual conta foi essa movimentação?\nSuas contas: <b>${opcoes}</b>.\nEx.: <i>"Paguei ${valorTotal
          .toFixed(2)
          .replace('.', ',')} de ${escaparHtmlTelegram(descricao)} no Pix ${escaparHtmlTelegram(
          contas[0]?.name || 'C6'
        )}"</i>.`,
      })
      return NextResponse.json({ ok: true })
    }

    const secaoCat = kind === 'receita' ? 'receita' : 'despesa'
    const catsDaSecao = categorias.filter(
      (c) => c.section === secaoCat && c.system_key !== 'cards_total'
    )
    const categoriaEncontrada =
      encontrarPorNomeAproximado(catsDaSecao, intent.category_name) ||
      catsDaSecao.find(
        (c) => c.system_key === (kind === 'receita' ? 'misc_income' : 'misc_expense')
      ) ||
      null

    const statusTx =
      kind === 'receita'
        ? alreadyPaid
          ? 'recebido'
          : 'a_receber'
        : alreadyPaid
          ? 'pago'
          : 'a_vencer'

    const { error: errTx } = await admin.from('transactions').insert({
      user_id: userId,
      kind,
      description: descricao,
      amount: valorTotal,
      date: dataIso,
      paid_date: alreadyPaid ? dataIso : null,
      status: statusTx,
      payment_method: paymentMethod,
      account_id: conta.id,
      category_id: categoriaEncontrada?.id ?? null,
      show_in_planning: !alreadyPaid,
      notes: notaOrigem,
    })
    if (errTx) throw errTx

    const resTxPos = await fetchAllTransactions(admin, {
      inFilter: { column: 'user_id', values: [userId] },
    })
    const novoSaldo = calcularSaldoRealConta(conta, (resTxPos.data as DbTransaction[]) ?? [])

    const icone = kind === 'receita' ? '📈' : '💸'
    const titulo = kind === 'receita' ? 'Receita registrada!' : 'Despesa registrada!'
    const catTexto = categoriaEncontrada
      ? `\n• Categoria: <b>${escaparHtmlTelegram(categoriaEncontrada.name)}</b>`
      : ''

    await enviarMensagemTelegram({
      chatId,
      text: `✅ <b>${titulo}</b>\n\n${icone} <b>${escaparHtmlTelegram(
        descricao
      )}</b>: ${formatarMoedaBR(valorTotal)}\n• Conta: <b>${escaparHtmlTelegram(
        conta.name
      )}</b> (${paymentMethod.toUpperCase()})${catTexto}\n• Data: ${formatarDataCurtaBR(
        dataIso
      )} (${alreadyPaid ? (kind === 'receita' ? 'Recebido' : 'Pago') : 'Pendente'})\n• Saldo atual ${escaparHtmlTelegram(
        conta.name
      )}: <b>${formatarMoedaBR(novoSaldo)}</b>\n\n<i>Errou algo? Envie /desfazer.</i>`,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[Monex Telegram] Erro inesperado no processamento:', err)
    await enviarMensagemTelegram({
      chatId,
      text: '⚠️ Ocorreu um erro interno ao processar sua mensagem. Tente novamente em instantes.',
    })
    return NextResponse.json({ ok: true })
  }
}
