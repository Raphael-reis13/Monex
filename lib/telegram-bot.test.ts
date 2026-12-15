import { describe, expect, it } from 'vitest'
import {
  encontrarPorNomeAproximado,
  escaparHtmlTelegram,
  extrairCodigoVinculo,
  selecionarMelhoresModelosGemini,
  verificarSecretTelegram,
} from './telegram-bot'

describe('Monex — Telegram Bot Helpers (Segurança, HTML e Vínculo)', () => {
  it('valida corretamente o secret token oficial do webhook do Telegram', () => {
    expect(verificarSecretTelegram('monex_segredo_2026', 'monex_segredo_2026')).toBe(true)
    expect(verificarSecretTelegram('errado', 'monex_segredo_2026')).toBe(false)
    expect(verificarSecretTelegram(null, 'monex_segredo_2026')).toBe(false)
    expect(verificarSecretTelegram('', '')).toBe(false)
  })

  it('escapa caracteres especiais de HTML com segurança', () => {
    expect(escaparHtmlTelegram('Loja C&A <Promo>')).toBe('Loja C&amp;A &lt;Promo&gt;')
  })

  it('extrai código de vínculo MONEX-XXXXXX inclusive via /start', () => {
    expect(extrairCodigoVinculo('MONEX-AB12CD')).toBe('MONEX-AB12CD')
    expect(extrairCodigoVinculo('/start MONEX-AB12CD')).toBe('MONEX-AB12CD')
    expect(extrairCodigoVinculo('meu código é monex ab12cd')).toBe('MONEX-AB12CD')
    expect(extrairCodigoVinculo('Gastei 50 no mercado')).toBeNull()
  })

  it('encontra contas/cartões/reservas ignorando acentos, pontuação e maiúsculas', () => {
    const itens = [
      { name: 'Itaú' },
      { name: 'C6 Bank' },
      { name: 'Alimentação' },
      { name: 'Manutenção Carro' },
    ]
    expect(encontrarPorNomeAproximado(itens, 'itau')?.name).toBe('Itaú')
    expect(encontrarPorNomeAproximado(itens, 'c6')?.name).toBe('C6 Bank')
    expect(encontrarPorNomeAproximado(itens, 'alimentacao')?.name).toBe('Alimentação')
    expect(encontrarPorNomeAproximado(itens, 'manutenção C.')?.name).toBe('Manutenção Carro')
    expect(encontrarPorNomeAproximado(itens, 'bradesco')).toBeNull()
  })

  it('seleciona modelos Flash ativos do ListModels e ignora embedding/imagen/tts', () => {
    const lista = selecionarMelhoresModelosGemini([
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
    ])
    expect(lista).not.toContain('text-embedding-004')
    expect(lista).not.toContain('gemini-3.5-flash-tts')
    expect(lista[0]).toMatch(/flash/)
  })
})
