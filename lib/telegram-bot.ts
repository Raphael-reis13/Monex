import crypto from 'crypto'

export type BotIntentAction =
  | 'create_transaction'
  | 'balance_summary'
  | 'undo_last'
  | 'help'
  | 'clarify'

export interface ParsedBotIntent {
  action: BotIntentAction
  kind?: 'despesa' | 'receita' | 'transferencia'
  payment_method?: 'credito' | 'debito' | 'pix' | 'boleto' | 'dinheiro' | 'transferencia'
  amount?: number
  description?: string
  date?: string // YYYY-MM-DD
  account_name?: string | null
  destination_account_name?: string | null
  card_name?: string | null
  category_name?: string | null
  installments?: number
  already_paid?: boolean
  reply_message?: string
}

export interface GeminiContextoUsuario {
  hojeIso: string
  contas: { id: string; name: string; account_type: string }[]
  cartoes: { id: string; name: string }[]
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
 * Chama a Gemini REST API (tier gratuito do Google AI Studio) para interpretar
 * uma mensagem em linguagem natural e devolver um JSON estruturado pronto para gravação.
 */
export async function interpretarMensagemComGemini(
  mensagem: string,
  ctx: GeminiContextoUsuario
): Promise<ParsedBotIntent> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return {
      action: 'clarify',
      reply_message:
        'A chave GEMINI_API_KEY ainda não foi configurada no servidor da Vercel.',
    }
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  const listaContas = ctx.contas.map((c) => `${c.name} (${c.account_type})`).join(', ') || 'nenhuma'
  const listaCartoes = ctx.cartoes.map((c) => c.name).join(', ') || 'nenhum'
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

  const prompt = `Você é o assistente financeiro do app Monex no Telegram.
Converta a mensagem do usuário em UM objeto JSON válido (sem markdown, sem comentários).

Data de hoje (horário de Brasília): ${ctx.hojeIso}
Contas bancárias cadastradas do usuário: ${listaContas}
Cartões de crédito cadastrados do usuário: ${listaCartoes}
Categorias de despesa do usuário: ${listaCatsDespesa}
Categorias de receita do usuário: ${listaCatsReceita}

Regras obrigatórias:
1. Retorne EXATAMENTE um JSON com os campos:
   - "action": "create_transaction" | "balance_summary" | "undo_last" | "help" | "clarify"
   - Se action === "create_transaction":
     - "kind": "despesa" | "receita" | "transferencia"
     - "payment_method": "credito" | "debito" | "pix" | "boleto" | "dinheiro" | "transferencia"
     - "amount": número decimal positivo (ex: 35.9)
     - "description": string curta e limpa (ex: "Uber", "Supermercado", "Freela")
     - "date": "YYYY-MM-DD" (use "${ctx.hojeIso}" se não informada; calcule "ontem" ou "dia 10" corretamente)
     - "account_name": nome exato da conta da lista acima ou null
     - "destination_account_name": nome da conta destino (somente se kind === "transferencia") ou null
     - "card_name": nome exato do cartão da lista acima (somente se payment_method === "credito") ou null
     - "category_name": nome exato da categoria mais adequada (use apenas o nome final da sublinha/categoria, sem "Pai > ") ou null
     - "installments": inteiro >= 1 (ex: "em 3x" -> 3; padrão 1)
     - "already_paid": boolean (true para gastos/receitas já realizados hoje/passado; false se disser "a vencer", "pendente", "a receber", "vou pagar", ou data futura)
   - Se faltar o valor ou a mensagem estiver ambígua demais para lançar, use action = "clarify" e escreva uma "reply_message" curta e amigável em português pedindo o detalhe que faltou.
   - Se o usuário perguntar o saldo das contas, use action = "balance_summary".
   - Se pedir para desfazer/apagar o último lançamento, use action = "undo_last".
   - Se pedir ajuda/exemplos, use action = "help".
2. Quando o usuário mencionar um cartão cadastrado (ex: "no crédito C6" ou "no cartão Nubank" ou "3x no C6"), defina kind = "despesa", payment_method = "credito" e card_name igual ao nome do cartão.
3. Quando mencionar "pix", "débito", "dinheiro" ou "boleto", preencha payment_method e account_name correspondentes.
4. Para parcelamento no crédito ("300 em 3x"), "amount" deve ser o valor TOTAL da compra (300) e "installments" = 3.

Mensagem do usuário:
"""${mensagem}"""`

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  })

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '')
    console.error('[Monex Telegram] Erro Gemini API:', resp.status, errText)
    return {
      action: 'clarify',
      reply_message:
        'Tive uma instabilidade temporária ao interpretar sua mensagem com a IA. Tente novamente em alguns segundos.',
    }
  }

  const json = (await resp.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> }
    }>
  }

  const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || ''
  if (!rawText) {
    return {
      action: 'clarify',
      reply_message:
        'Não consegui entender sua mensagem. Tente algo como: "Gastei 35,90 no Uber no crédito C6".',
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
