import crypto from 'crypto'

export type BotIntentAction =
  | 'create_transaction'
  | 'balance_summary'
  | 'reserves_summary'
  | 'recent_card_purchases'
  | 'recent_incomes'
  | 'undo_last'
  | 'help'
  | 'clarify'

export interface ParsedBotIntent {
  action: BotIntentAction
  kind?: 'despesa' | 'receita' | 'transferencia' | 'aporte_reserva' | 'resgate_reserva'
  payment_method?: 'credito' | 'debito' | 'pix' | 'boleto' | 'dinheiro' | 'transferencia'
  amount?: number
  description?: string
  date?: string // YYYY-MM-DD
  account_name?: string | null
  destination_account_name?: string | null
  reserve_name?: string | null
  card_name?: string | null
  category_name?: string | null
  installments?: number
  already_paid?: boolean
  // Opcionais para consulta de últimas compras no cartão (action === "recent_card_purchases")
  limit?: number | null
  card_scope?: 'specific' | 'all' | 'unspecified' | null
  // Opcionais para compras no cartão de crédito (divisão com terceiro e/ou abatimento por provisão)
  third_party_amount?: number | null
  third_party_name?: string | null
  provision_amount?: number | null
  provision_source_type?: 'reserva' | 'conta' | null
  provision_source_name?: string | null
  reply_message?: string
}

export interface GeminiContextoUsuario {
  hojeIso: string
  contas: { id: string; name: string; account_type: string }[]
  cartoes: { id: string; name: string }[]
  reservas: { id: string; name: string }[]
  categorias: { id: string; name: string; section: 'receita' | 'despesa'; parent_name?: string | null }[]
}

/**
 * Valida o header oficial `X-Telegram-Bot-Api-Secret-Token` em tempo constante.
 * Garante que apenas o servidor do Telegram consiga acionar o webhook.
 */
export function verificarSecretTelegram(
  headerToken: string | null,
  expectedSecret: string
): boolean {
  if (!headerToken || !expectedSecret) {
    return false
  }
  const a = Buffer.from(headerToken.trim(), 'utf8')
  const b = Buffer.from(expectedSecret.trim(), 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * Escapa caracteres especiais para uso seguro com `parse_mode: "HTML"` do Telegram
 * (ex.: "C&A" -> "C&amp;A").
 */
export function escaparHtmlTelegram(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Extrai código de vínculo MONEX-XXXXXX (inclusive via deep link "/start MONEX-XXXXXX").
 */
export function extrairCodigoVinculo(texto: string): string | null {
  const match = texto.trim().match(/\bMONEX[-\s]?([A-Z0-9]{6})\b/i)
  if (!match) return null
  return `MONEX-${match[1].toUpperCase()}`
}

/**
 * Retorna a data atual no fuso de Brasília (America/Sao_Paulo) no formato YYYY-MM-DD.
 */
export function obterDataHojeBRT(agora: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(agora)

  const ano = partes.find((p) => p.type === 'year')?.value ?? '2026'
  const mes = partes.find((p) => p.type === 'month')?.value ?? '01'
  const dia = partes.find((p) => p.type === 'day')?.value ?? '01'
  return `${ano}-${mes}-${dia}`
}

export function normalizarTextoBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function encontrarPorNomeAproximado<T extends { name: string }>(
  itens: T[],
  nomeAlvo: string | null | undefined
): T | null {
  if (!nomeAlvo || !nomeAlvo.trim() || itens.length === 0) return null
  const alvo = normalizarTextoBusca(nomeAlvo)

  // 1. Match exato
  const exato = itens.find((i) => normalizarTextoBusca(i.name) === alvo)
  if (exato) return exato

  // 2. Contém (ex.: "C6" encontra "C6 Bank" ou vice-versa)
  const parcial = itens.find((i) => {
    const n = normalizarTextoBusca(i.name)
    return n.includes(alvo) || alvo.includes(n)
  })
  return parcial ?? null
}

/**
 * Baixa um áudio/voz do Telegram (formato .ogg) em base64 para envio direto ao Gemini multimodal.
 */
export async function baixarAudioTelegramBase64(params: {
  fileId: string
  botToken?: string
}): Promise<{ base64: string; mimeType: string } | null> {
  const token = (params.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim()
  if (!token) return null

  const metaResp = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/getFile?file_id=${encodeURIComponent(
      params.fileId
    )}`
  )
  if (!metaResp.ok) return null

  const metaJson = (await metaResp.json()) as {
    ok?: boolean
    result?: { file_path?: string }
  }
  const filePath = metaJson.result?.file_path
  if (!metaJson.ok || !filePath) return null

  const fileResp = await fetch(
    `https://api.telegram.org/file/bot${encodeURIComponent(token)}/${filePath}`
  )
  if (!fileResp.ok) return null

  const arrBuf = await fileResp.arrayBuffer()
  const base64 = Buffer.from(arrBuf).toString('base64')
  const mimeType = filePath.endsWith('.mp3')
    ? 'audio/mpeg'
    : filePath.endsWith('.m4a')
      ? 'audio/mp4'
      : 'audio/ogg'

  return { base64, mimeType }
}

interface GeminiModelMeta {
  name?: string
  supportedGenerationMethods?: string[]
}

let cacheModelosAtivos: { modelos: string[]; expiraEm: number } | null = null

/**
 * Filtra e ordena a lista retornada pelo endpoint oficial ListModels do Google,
 * priorizando modelos Flash ativos compatíveis com generateContent (e evitando modelos
 * de embedding, imagem, vídeo ou TTS).
 */
export function selecionarMelhoresModelosGemini(models: GeminiModelMeta[]): string[] {
  const proibidos = [
    'embedding',
    'imagen',
    'veo',
    'tts',
    'aqa',
    'robotics',
    'computer-use',
    'image',
    'native-audio',
    'live',
  ]

  const validos = models
    .filter((m) => {
      if (!m.name || !m.supportedGenerationMethods?.includes('generateContent')) return false
      const id = m.name.replace(/^models\//, '').toLowerCase()
      if (!id.startsWith('gemini-')) return false
      return !proibidos.some((p) => id.includes(p))
    })
    .map((m) => (m.name as string).replace(/^models\//, ''))

  const score = (id: string): number => {
    const low = id.toLowerCase()
    let s = 0
    if (low.includes('flash')) s += 100
    if (low.includes('flash-lite')) s += 10
    if (low.includes('latest')) s += 15
    if (low.includes('preview') || low.includes('exp')) s -= 5
    // Extrai versão numérica (ex: gemini-3.8-flash -> 3.8) para preferir gerações mais novas
    const verMatch = low.match(/gemini-(\d+(?:\.\d+)?)/)
    if (verMatch) {
      s += parseFloat(verMatch[1]) * 10
    }
    return s
  }

  return Array.from(new Set(validos)).sort((a, b) => score(b) - score(a))
}

async function descobrirModelosGeminiAtivos(apiKey: string): Promise<string[]> {
  if (cacheModelosAtivos && cacheModelosAtivos.expiraEm > Date.now()) {
    return cacheModelosAtivos.modelos
  }

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
    })
    if (!resp.ok) return []
    const json = (await resp.json()) as { models?: GeminiModelMeta[] }
    const ordenados = selecionarMelhoresModelosGemini(json.models ?? [])
    if (ordenados.length > 0) {
      cacheModelosAtivos = {
        modelos: ordenados,
        expiraEm: Date.now() + 15 * 60 * 1000,
      }
    }
    return ordenados
  } catch {
    return []
  }
}

/**
 * Chama a Gemini REST API (tier gratuito do Google AI Studio) para interpretar
 * uma mensagem em texto OU áudio em linguagem natural e devolver um JSON estruturado.
 * Faz descoberta automática via ListModels + fallback entre modelos Flash ativos
 * (nunca mais quebra com HTTP 404 quando o Google aposenta uma versão antiga).
 */
export async function interpretarMensagemComGemini(
  mensagem: string,
  ctx: GeminiContextoUsuario,
  audio?: { base64: string; mimeType: string } | null
): Promise<ParsedBotIntent> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return {
      action: 'clarify',
      reply_message:
        'A chave GEMINI_API_KEY ainda não foi configurada no servidor da Vercel.',
    }
  }

  const modeloPreferido = (process.env.GEMINI_MODEL || '').trim()
  const descobertos = await descobrirModelosGeminiAtivos(apiKey)
  const candidatos = Array.from(
    new Set([
      ...(modeloPreferido && !descobertos.length ? [modeloPreferido] : []),
      ...descobertos.slice(0, 5),
      ...(modeloPreferido ? [modeloPreferido] : []),
      'gemini-flash-latest',
    ])
  ).filter(Boolean)

  // Se o modelo configurado na Vercel estiver na lista de ativos descobertos, coloca em 1º
  if (modeloPreferido && descobertos.includes(modeloPreferido)) {
    const idx = candidatos.indexOf(modeloPreferido)
    if (idx > 0) {
      candidatos.splice(idx, 1)
      candidatos.unshift(modeloPreferido)
    }
  }

  const listaContas = ctx.contas.map((c) => `${c.name} (${c.account_type})`).join(', ') || 'nenhuma'
  const listaCartoes = ctx.cartoes.map((c) => c.name).join(', ') || 'nenhum'
  const listaReservas = ctx.reservas.map((r) => r.name).join(', ') || 'nenhuma'
  const listaCatsDespesa =
    ctx.categorias
      .filter((c) => c.section === 'despesa')
      .map((c) => (c.parent_name ? `${c.parent_name} > ${c.name}` : c.name))
      .join(', ') || 'Diversos'
  const listaCatsReceita =
    ctx.categorias
      .filter((c) => c.section === 'receita')
      .map((c) => (c.parent_name ? `${c.parent_name} > ${c.name}` : c.name))
      .join(', ') || 'Extras / Outros'

  const entradaUsuario = audio
    ? 'A entrada do usuário está no áudio anexado em português do Brasil. Ouça com atenção e extraia os dados financeiros.'
    : `Mensagem do usuário:\n"""${mensagem}"""`

  const prompt = `Você é o assistente financeiro do app Monex no Telegram.
Converta a mensagem do usuário em UM objeto JSON válido (sem markdown, sem comentários).

Data de hoje (horário de Brasília): ${ctx.hojeIso}
Contas bancárias cadastradas do usuário: ${listaContas}
Cartões de crédito cadastrados do usuário: ${listaCartoes}
Reservas / Caixinhas cadastradas do usuário: ${listaReservas}
Categorias de despesa do usuário: ${listaCatsDespesa}
Categorias de receita do usuário: ${listaCatsReceita}

Regras obrigatórias:
1. Retorne EXATAMENTE um JSON com os campos:
   - "action": "create_transaction" | "balance_summary" | "reserves_summary" | "recent_card_purchases" | "recent_incomes" | "undo_last" | "help" | "clarify"
   - Se action === "recent_card_purchases" (quando o usuário pedir as últimas X compras / movimentações no cartão de crédito, ex: "me mande as últimas 10 compras no C6", "últimas 15 compras gerais no cartão", "últimas 10 compras no cartão"):
     - "limit": inteiro entre 1 e 30 com a quantidade pedida (padrão 10 se não informar número)
     - "card_scope":
       - "specific" se o usuário mencionou o nome de um cartão específico (ex: "no C6", "no Nubank")
       - "all" se o usuário pediu "geral", "todos", "todos os cartões" ou "em todos"
       - "unspecified" se o usuário NÃO disse qual cartão e NÃO pediu geral (ex: "me mande as últimas 10 compras no cartão")
     - "card_name": nome exato do cartão da lista acima (se card_scope === "specific") ou null
   - Se action === "recent_incomes" (quando o usuário pedir as últimas X receitas / recebimentos / entradas, ex: "me mande as últimas 10 receitas", "últimos 5 recebimentos", "últimas receitas no C6"):
     - "limit": inteiro entre 1 e 30 com a quantidade pedida (padrão 10 se não informar número)
     - "account_name": nome exato da conta da lista acima se o usuário especificou uma conta (ex: "no C6"), ou null para listar de todas as contas
   - Se action === "create_transaction":
     - "kind": "despesa" | "receita" | "transferencia" | "aporte_reserva" | "resgate_reserva"
     - "payment_method": "credito" | "debito" | "pix" | "boleto" | "dinheiro" | "transferencia"
     - "amount": número decimal positivo (ex: 35.9)
     - "description": string curta e limpa (ex: "Uber", "Supermercado", "Lava Jato", "Resgate Manutenção C.", "Aporte Gasolina")
     - "date": "YYYY-MM-DD" (use "${ctx.hojeIso}" se não informada; calcule "ontem", "sexta-feira" ou "dia 10" corretamente)
     - "account_name": nome exato da conta da lista acima ou null
     - "destination_account_name": nome da conta destino (somente se kind === "transferencia") ou null
     - "reserve_name": nome exato da reserva/caixinha da lista acima (somente se kind === "aporte_reserva" ou "resgate_reserva") ou null
     - "card_name": nome exato do cartão da lista acima (somente se payment_method === "credito") ou null
     - "category_name": nome exato da categoria mais adequada (use apenas o nome final da sublinha/categoria, sem "Pai > ") ou null
     - "installments": inteiro >= 1 (ex: "em 3x" -> 3; padrão 1)
     - "already_paid": boolean (true para gastos/receitas/aportes/resgates já realizados hoje/passado; false se disser "a vencer", "pendente", "a receber", "vou pagar", "previsto", ou data futura)
     - Somente para compras no cartão de crédito (kind === "despesa" && payment_method === "credito"):
       - "third_party_amount": número positivo se for compra de terceiro ou dividida com alguém (ex: "metade é da minha namorada" em compra de 200 -> 100; "compra toda pra minha mãe" -> valor total), ou 0
       - "third_party_name": nome de quem vai pagar a parte de terceiro (ex: "Namorada", "Mãe", "Vitor") ou null
       - "provision_amount": número positivo se o usuário pedir para abater/cobrir a compra com alguma reserva/caixinha ou conta separada (ex: "abatendo da reserva Gasolina" -> valor total restante, ou valor parcial se informar), ou 0
       - "provision_source_type": "reserva" | "conta" | null
       - "provision_source_name": nome exato da reserva ou conta usada para abater, ou null
   - Se faltar o valor ou a mensagem estiver ambígua demais para lançar, use action = "clarify" e escreva uma "reply_message" curta e amigável em português pedindo o detalhe que faltou.
   - Se o usuário perguntar o saldo das contas, use action = "balance_summary".
   - Se o usuário perguntar o saldo das reservas/caixinhas, use action = "reserves_summary".
   - Se pedir para desfazer/apagar o último lançamento, use action = "undo_last".
   - Se pedir ajuda/exemplos, use action = "help".
2. RESERVAS / CAIXINHAS:
   - Se o usuário disser "resgatei / tirei / saquei X da reserva/caixinha Y para a conta Z" -> kind = "resgate_reserva", reserve_name = Y, account_name = Z, payment_method = "transferencia".
   - Se o usuário disser "guardei / aportei / coloquei X na reserva/caixinha Y saindo da conta Z" -> kind = "aporte_reserva", reserve_name = Y, account_name = Z, payment_method = "transferencia".
   - Nunca confunda aporte/resgate de reserva com "transferencia" entre contas!
3. CARTÃO DE CRÉDITO:
   - Quando o usuário mencionar um cartão cadastrado (ex: "no crédito C6", "no cartão Nubank", "3x no C6"), defina kind = "despesa", payment_method = "credito" e card_name igual ao nome do cartão.
   - Para parcelamento ("300 em 3x"), "amount" é o valor TOTAL (300) e "installments" = 3. Se também tiver terceiro ou provisão total/parcial, informe o valor TOTAL da parte de terceiro/provisão (o sistema divide pelas parcelas).
   - Se o usuário disser "abatendo da reserva X" (sem especificar valor parcial), defina provision_amount = amount - (third_party_amount || 0), provision_source_type = "reserva" e provision_source_name = nome exato da reserva.
   - Se disser "abatendo da conta X", defina provision_source_type = "conta" e provision_source_name = nome exato da conta.
4. Quando mencionar "pix", "débito", "dinheiro" ou "boleto", preencha payment_method e account_name correspondentes.

${entradaUsuario}`

  const parts: Array<Record<string, unknown>> = [{ text: prompt }]
  if (audio) {
    parts.push({
      inline_data: {
        mime_type: audio.mimeType,
        data: audio.base64,
      },
    })
  }

  let teve429 = false
  let teveErroChave = 0
  let ultimoStatus = 0
  let ultimoMotivo = ''
  let rawText = ''

  for (const model of candidatos) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent`

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    })

    if (!resp.ok) {
      ultimoStatus = resp.status
      if (resp.status === 429) teve429 = true
      const errText = await resp.text().catch(() => '')
      console.error(`[Monex Telegram] Erro Gemini (${model}):`, resp.status, errText)

      try {
        const parsedErr = JSON.parse(errText) as { error?: { message?: string; status?: string } }
        ultimoMotivo = parsedErr.error?.status || parsedErr.error?.message || ''
      } catch {
        ultimoMotivo = ''
      }

      // Em 404 (modelo indisponível), 429 (cota/rate limit) ou 5xx (instabilidade), tenta o próximo modelo
      if (resp.status === 404 || resp.status === 429 || resp.status >= 500) {
        continue
      }
      // Em 400/401/403 (chave inválida ou permissão), não adianta insistir em outros modelos
      teveErroChave = resp.status
      break
    }

    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> }
      }>
    }

    rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || ''
    if (rawText) {
      break
    }
  }

  if (!rawText) {
    if (teveErroChave) {
      return {
        action: 'clarify',
        reply_message: `A chave GEMINI_API_KEY foi recusada pelo Google (HTTP ${teveErroChave}${
          ultimoMotivo ? ` • ${ultimoMotivo.slice(0, 60)}` : ''
        }). Confira se ela foi copiada certinha na Vercel.`,
      }
    }
    if (teve429) {
      return {
        action: 'clarify',
        reply_message:
          'A cota gratuita da Gemini API atingiu o limite temporário (HTTP 429). Aguarde 1 minuto ou confira o uso no Google AI Studio.',
      }
    }
    return {
      action: 'clarify',
      reply_message: `Tive uma instabilidade ao falar com o Gemini${
        ultimoStatus ? ` (HTTP ${ultimoStatus})` : ''
      }. Tente novamente em alguns segundos.`,
    }
  }

  const limpo = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  try {
    return JSON.parse(limpo) as ParsedBotIntent
  } catch {
    console.error('[Monex Telegram] JSON inválido retornado pelo Gemini:', rawText)
    return {
      action: 'clarify',
      reply_message: 'Não entendi o formato desse gasto. Exemplo: "Paguei 80 de mercado no Pix C6".',
    }
  }
}

/**
 * Envia uma mensagem de resposta ao usuário usando a Telegram Bot API oficial.
 */
export async function enviarMensagemTelegram(params: {
  chatId: string | number
  text: string
  botToken?: string
}): Promise<{ ok: boolean; error?: string }> {
  const token = params.botToken || process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    console.warn('[Monex Telegram] TELEGRAM_BOT_TOKEN ausente.')
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN não configurado.' }
  }

  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: params.chatId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  })

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '')
    console.error('[Monex Telegram] Erro ao enviar mensagem:', resp.status, errText)
    return { ok: false, error: `HTTP ${resp.status}: ${errText}` }
  }

  return { ok: true }
}
