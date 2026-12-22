'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { isDemoMode } from '@/lib/demo-store'
import {
  DbProfile,
  DbTelegramLink,
  PreferredCurrency,
  TelegramLinkRole,
} from '@/lib/monex-helpers'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Unlink,
  User,
  Users,
  X,
} from 'lucide-react'

const UFS_BRASIL = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]

const MOEDAS_SUPORTADAS: { code: PreferredCurrency; label: string }[] = [
  { code: 'BRL', label: 'BRL — Real Brasileiro (R$)' },
  { code: 'USD', label: 'USD — Dólar Americano ($)' },
  { code: 'EUR', label: 'EUR — Euro (€)' },
  { code: 'GBP', label: 'GBP — Libra Esterlina (£)' },
]

interface ModalPerfilProps {
  open: boolean
  userId: string | null
  userEmail: string
  initialFullName?: string
  onClose: () => void
  onProfileUpdated?: (fullName: string) => void
}

type AbaPerfil = 'dados' | 'seguranca' | 'perigo'

function extrairIniciais(nome: string, email: string): string {
  const limpo = nome.trim()
  if (limpo) {
    const partes = limpo.split(/\s+/).filter(Boolean)
    if (partes.length >= 2) {
      return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase()
    }
    return limpo.slice(0, 2).toUpperCase()
  }
  return (email.trim()[0] || 'U').toUpperCase()
}

function formatarCepInput(valor: string): string {
  const digitos = valor.replace(/\D/g, '').slice(0, 8)
  if (digitos.length <= 5) return digitos
  return `${digitos.slice(0, 5)}-${digitos.slice(5)}`
}

function gerarCodigoVinculoTelegram(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let sufixo = ''
  for (let i = 0; i < 6; i++) {
    sufixo += chars[Math.floor(Math.random() * chars.length)]
  }
  return `MONEX-${sufixo}`
}

export default function ModalPerfil({
  open,
  userId,
  userEmail,
  initialFullName = '',
  onClose,
  onProfileUpdated,
}: ModalPerfilProps) {
  const router = useRouter()

  const [aba, setAba] = useState<AbaPerfil>('dados')
  const [carregandoDados, setCarregandoDados] = useState(false)

  // Campos de dados pessoais
  const [fullName, setFullName] = useState(initialFullName)
  const [phone, setPhone] = useState('')
  const [birthDate, setBirthDate] = useState('')
  const [cep, setCep] = useState('')
  const [buscandoCep, setBuscandoCep] = useState(false)
  const [cepStatus, setCepStatus] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [stateUf, setStateUf] = useState('')
  const [preferredCurrency, setPreferredCurrency] = useState<PreferredCurrency>('BRL')
  const [salvandoDados, setSalvandoDados] = useState(false)

  // Automação Telegram (múltiplos vínculos: casal, família ou equipe)
  const [tgLinks, setTgLinks] = useState<DbTelegramLink[]>([])
  const [tgTabelaPronta, setTgTabelaPronta] = useState(true)
  const [tgNovoNome, setTgNovoNome] = useState('')
  const [tgNovaPermissao, setTgNovaPermissao] = useState<TelegramLinkRole>('admin')
  const [tgProcessando, setTgProcessando] = useState(false)
  const [tgCopiadoId, setTgCopiadoId] = useState<string | null>(null)

  // Alteração de senha
  const [novaSenha, setNovaSenha] = useState('')
  const [confirmarNovaSenha, setConfirmarNovaSenha] = useState('')
  const [mostrarSenhas, setMostrarSenhas] = useState(false)
  const [salvandoSenha, setSalvandoSenha] = useState(false)

  // Zona de perigo
  const [confirmarResetAberto, setConfirmarResetAberto] = useState(false)
  const [textoReset, setTextoReset] = useState('')
  const [executandoReset, setExecutandoReset] = useState(false)

  const [confirmarExclusaoAberto, setConfirmarExclusaoAberto] = useState(false)
  const [textoExclusao, setTextoExclusao] = useState('')
  const [executandoExclusao, setExecutandoExclusao] = useState(false)

  // Feedbacks
  const [erro, setErro] = useState<string | null>(null)
  const [sucesso, setSucesso] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !userId || !supabase) return

    let ativo = true

    const carregarPerfil = async () => {
      setErro(null)
      setSucesso(null)
      setAba('dados')
      setConfirmarResetAberto(false)
      setTextoReset('')
      setConfirmarExclusaoAberto(false)
      setTextoExclusao('')
      setNovaSenha('')
      setConfirmarNovaSenha('')
      setCep('')
      setCepStatus(null)
      setCarregandoDados(true)

      try {
        const { data, error } = await supabase!
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle()

        if (!ativo) return

        if (error) {
          // Se a tabela profiles ainda não foi aplicada no Supabase, mantém o fallback de nome
          setFullName(initialFullName)
          setCarregandoDados(false)
          return
        }

        const perfil = data as DbProfile | null
        setFullName(perfil?.full_name ?? initialFullName ?? '')
        setPhone(perfil?.phone ?? '')
        setBirthDate(perfil?.birth_date ?? '')
        setAddress(perfil?.address ?? '')
        setCity(perfil?.city ?? '')
        setStateUf(perfil?.state ?? '')
        setPreferredCurrency(perfil?.preferred_currency ?? 'BRL')
        setTgNovoNome('')
        setTgNovaPermissao('admin')
        setTgCopiadoId(null)

        if (!isDemoMode()) {
          const { data: linksData, error: errLinks } = await supabase!
            .from('telegram_links')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: true })

          if (!ativo) return

          if (errLinks) {
            setTgTabelaPronta(false)
            // Fallback visual caso a tabela nova ainda não tenha sido criada no Supabase
            if (perfil?.telegram_chat_id && perfil?.telegram_verified_at) {
              setTgLinks([
                {
                  id: 'legacy-profile',
                  user_id: userId,
                  label: perfil.full_name?.trim() || 'Principal',
                  role: 'admin',
                  telegram_chat_id: perfil.telegram_chat_id,
                  telegram_username: perfil.telegram_username ?? null,
                  verified_at: perfil.telegram_verified_at,
                  link_code: null,
                  link_expires_at: null,
                  created_at: perfil.created_at,
                  updated_at: perfil.updated_at,
                },
              ])
            } else {
              setTgLinks([])
            }
          } else {
            setTgTabelaPronta(true)
            const agoraMs = Date.now()
            const validos = ((linksData as DbTelegramLink[]) ?? []).filter((l) => {
              if (l.verified_at && l.telegram_chat_id) return true
              if (l.link_code && l.link_expires_at) {
                return new Date(l.link_expires_at).getTime() > agoraMs
              }
              return false
            })
            setTgLinks(validos)
          }
        } else {
          setTgLinks([])
          setTgTabelaPronta(true)
        }
      } finally {
        if (ativo) setCarregandoDados(false)
      }
    }

    const timer = window.setTimeout(() => {
      void carregarPerfil()
    }, 0)

    return () => {
      ativo = false
      window.clearTimeout(timer)
    }
  }, [open, userId, initialFullName])

  const buscarCep = async (cepBruto: string) => {
    const digitos = cepBruto.replace(/\D/g, '')
    if (digitos.length !== 8) {
      setCepStatus({ tipo: 'erro', texto: 'Informe um CEP válido com 8 dígitos.' })
      return
    }

    setBuscandoCep(true)
    setCepStatus(null)
    try {
      const resp = await fetch(`https://viacep.com.br/ws/${digitos}/json/`)
      if (!resp.ok) {
        setCepStatus({ tipo: 'erro', texto: 'Não foi possível consultar o ViaCEP agora.' })
        return
      }
      const data = (await resp.json()) as {
        erro?: boolean
        logradouro?: string
        bairro?: string
        localidade?: string
        uf?: string
      }

      if (data.erro) {
        setCepStatus({ tipo: 'erro', texto: 'CEP não encontrado.' })
        return
      }

      const logradouroBairro = [data.logradouro, data.bairro].filter(Boolean).join(' - ')
      if (logradouroBairro) {
        setAddress(logradouroBairro)
      }
      if (data.localidade) {
        setCity(data.localidade)
      }
      if (data.uf && UFS_BRASIL.includes(data.uf.toUpperCase())) {
        setStateUf(data.uf.toUpperCase())
      }

      setCepStatus({
        tipo: 'ok',
        texto: 'Endereço preenchido via ViaCEP — adicione o número se desejar.',
      })
    } catch {
      setCepStatus({
        tipo: 'erro',
        texto: 'Erro de conexão ao buscar CEP. Você pode preencher manualmente.',
      })
    } finally {
      setBuscandoCep(false)
    }
  }

  const handleCepChange = (valor: string) => {
    const formatado = formatarCepInput(valor)
    setCep(formatado)
    setCepStatus(null)
    if (formatado.replace(/\D/g, '').length === 8) {
      void buscarCep(formatado)
    }
  }

  const handleAdicionarVinculoTelegram = async () => {
    if (!supabase || !userId) return
    if (isDemoMode()) {
      setErro('O vínculo com Telegram só funciona em uma conta real (não no modo demonstração).')
      return
    }
    const nomePessoa = tgNovoNome.trim() || (tgLinks.length === 0 ? fullName.trim() || 'Principal' : 'Novo membro')
    setErro(null)
    setSucesso(null)
    setTgProcessando(true)
    const novoCodigo = gerarCodigoVinculoTelegram()
    const expiraIso = new Date(Date.now() + 15 * 60 * 1000).toISOString()

    try {
      const { data: criado, error } = await supabase
        .from('telegram_links')
        .insert({
          user_id: userId,
          label: nomePessoa,
          role: tgNovaPermissao,
          link_code: novoCodigo,
          link_expires_at: expiraIso,
        })
        .select('*')
        .single()

      if (error || !criado) {
        const msg = (error?.message || '').toLowerCase()
        if (msg.includes('telegram_links')) {
          setTgTabelaPronta(false)
          setErro(
            'A tabela "telegram_links" ainda não foi criada no Supabase. Rode o SQL de atualização de múltiplos vínculos no SQL Editor primeiro.'
          )
        } else {
          setErro(`Erro ao gerar código de vínculo: ${error?.message || ''}`)
        }
        return
      }

      setTgTabelaPronta(true)
      setTgLinks((prev) => [...prev, criado as DbTelegramLink])
      setTgNovoNome('')
      setTgCopiadoId(null)
      setSucesso(
        `Código gerado para "${nomePessoa}"! Peça para essa pessoa enviar ${novoCodigo} no bot do Monex no Telegram em até 15 minutos.`
      )
    } finally {
      setTgProcessando(false)
    }
  }

  const handleAlterarPermissaoTelegram = async (link: DbTelegramLink) => {
    if (!supabase || !userId || link.id === 'legacy-profile') return
    const novaRole: TelegramLinkRole = link.role === 'admin' ? 'member' : 'admin'
    setErro(null)
    setSucesso(null)
    setTgProcessando(true)
    try {
      const { error } = await supabase
        .from('telegram_links')
        .update({ role: novaRole, updated_at: new Date().toISOString() })
        .eq('id', link.id)
        .eq('user_id', userId)

      if (error) {
        setErro(`Erro ao alterar permissão: ${error.message}`)
        return
      }
      setTgLinks((prev) =>
        prev.map((item) => (item.id === link.id ? { ...item, role: novaRole } : item))
      )
      setSucesso(
        `Permissão de "${link.label}" alterada para ${
          novaRole === 'admin' ? 'Acesso completo' : 'Só lançamentos'
        }.`
      )
    } finally {
      setTgProcessando(false)
    }
  }

  const handleRemoverVinculoTelegram = async (link: DbTelegramLink) => {
    if (!supabase || !userId) return
    setErro(null)
    setSucesso(null)
    setTgProcessando(true)
    try {
      if (link.id !== 'legacy-profile') {
        const { error } = await supabase
          .from('telegram_links')
          .delete()
          .eq('id', link.id)
          .eq('user_id', userId)

        if (error) {
          setErro(`Erro ao remover vínculo: ${error.message}`)
          return
        }
      }

      // Limpa também o campo legado em profiles se o chat_id removido coincidir
      if (link.telegram_chat_id) {
        await supabase
          .from('profiles')
          .update({
            telegram_chat_id: null,
            telegram_username: null,
            telegram_verified_at: null,
          })
          .eq('id', userId)
          .eq('telegram_chat_id', link.telegram_chat_id)
      }

      setTgLinks((prev) => prev.filter((item) => item.id !== link.id))
      setSucesso(`Vínculo de "${link.label}" removido com sucesso.`)
    } finally {
      setTgProcessando(false)
    }
  }

  const handleCopiarCodigoTg = async (linkId: string, codigo: string) => {
    try {
      await navigator.clipboard.writeText(codigo)
      setTgCopiadoId(linkId)
      window.setTimeout(() => {
        setTgCopiadoId((curr) => (curr === linkId ? null : curr))
      }, 2000)
    } catch {}
  }

  if (!open) return null

  const handleSalvarDados = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase || !userId) return

    setErro(null)
    setSucesso(null)
    setSalvandoDados(true)

    const nomeLimpo = fullName.trim()

    try {
      const { error } = await supabase.from('profiles').upsert(
        {
          id: userId,
          full_name: nomeLimpo || null,
          phone: phone.trim() || null,
          birth_date: birthDate || null,
          address: address.trim() || null,
          city: city.trim() || null,
          state: stateUf || null,
          preferred_currency: preferredCurrency,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )

      if (error) {
        const msgLower = error.message.toLowerCase()
        if (msgLower.includes('relation') && msgLower.includes('profiles')) {
          setErro(
            'A tabela "profiles" ainda não foi criada no Supabase. Rode o script SQL de atualização no SQL Editor e tente novamente.'
          )
        } else {
          setErro(`Erro ao salvar perfil: ${error.message}`)
        }
        return
      }

      // Mantém o nome e moeda sincronizados nos metadados do Auth também
      await supabase.auth.updateUser({
        data: { full_name: nomeLimpo || null, preferred_currency: preferredCurrency },
      })

      onProfileUpdated?.(nomeLimpo)
      setSucesso('Dados do perfil salvos com sucesso!')
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro inesperado ao salvar perfil.')
    } finally {
      setSalvandoDados(false)
    }
  }

  const handleAlterarSenha = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!supabase) return

    setErro(null)
    setSucesso(null)

    if (novaSenha.length < 6) {
      setErro('A nova senha precisa ter pelo menos 6 caracteres.')
      return
    }
    if (novaSenha !== confirmarNovaSenha) {
      setErro('As senhas digitadas não conferem.')
      return
    }

    setSalvandoSenha(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: novaSenha })
      if (error) {
        setErro(error.message)
        return
      }
      setNovaSenha('')
      setConfirmarNovaSenha('')
      setSucesso('Senha alterada com sucesso!')
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro inesperado ao alterar senha.')
    } finally {
      setSalvandoSenha(false)
    }
  }

  const handleResetarDadosFinanceiros = async () => {
    if (!supabase) return
    if (textoReset.trim().toUpperCase() !== 'RESETAR') {
      setErro('Digite RESETAR exatamente como indicado para confirmar.')
      return
    }

    setErro(null)
    setSucesso(null)
    setExecutandoReset(true)

    try {
      const { error } = await supabase.rpc('reset_my_financial_data')
      if (error) {
        setErro(
          error.message.toLowerCase().includes('reset_my_financial_data')
            ? 'A função "reset_my_financial_data" ainda não foi criada no Supabase. Rode o script SQL de atualização no SQL Editor.'
            : `Erro ao resetar dados: ${error.message}`
        )
        setExecutandoReset(false)
        return
      }

      // Limpa o cache da janela deslizante de recorrências
      try {
        Object.keys(window.sessionStorage).forEach((k) => {
          if (k.startsWith('monex_rolling24_')) {
            window.sessionStorage.removeItem(k)
          }
        })
      } catch {}

      onClose()
      window.location.href = '/dashboard'
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro inesperado ao resetar dados.')
      setExecutandoReset(false)
    }
  }

  const handleExcluirConta = async () => {
    if (!supabase) return
    if (textoExclusao.trim().toUpperCase() !== 'EXCLUIR') {
      setErro('Digite EXCLUIR exatamente como indicado para confirmar.')
      return
    }

    setErro(null)
    setSucesso(null)
    setExecutandoExclusao(true)

    try {
      const { error } = await supabase.rpc('delete_my_account')
      if (error) {
        setErro(
          error.message.toLowerCase().includes('delete_my_account')
            ? 'A função "delete_my_account" ainda não foi criada no Supabase. Rode o script SQL de atualização no SQL Editor.'
            : `Erro ao excluir conta: ${error.message}`
        )
        setExecutandoExclusao(false)
        return
      }

      await supabase.auth.signOut()
      onClose()
      router.replace('/login')
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro inesperado ao excluir conta.')
      setExecutandoExclusao(false)
    }
  }

  const iniciais = extrairIniciais(fullName, userEmail)

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#111827] border border-gray-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="px-6 py-5 border-b border-gray-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 font-bold text-sm flex items-center justify-center shrink-0">
              {iniciais}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white truncate">
                {fullName.trim() || 'Meu perfil'}
              </h2>
              <p className="text-xs text-gray-400 truncate">{userEmail}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800/60 transition-colors cursor-pointer"
            aria-label="Fechar modal de perfil"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Abas */}
        <div className="px-6 pt-4">
          <div className="grid grid-cols-3 bg-[#0b0f19] p-1 rounded-2xl border border-gray-800/80 gap-1">
            <button
              type="button"
              onClick={() => {
                setAba('dados')
                setErro(null)
                setSucesso(null)
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                aba === 'dados'
                  ? 'bg-[#1f2937] text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5" /> Meus dados
            </button>
            <button
              type="button"
              onClick={() => {
                setAba('seguranca')
                setErro(null)
                setSucesso(null)
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                aba === 'seguranca'
                  ? 'bg-[#1f2937] text-white shadow'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> Segurança
            </button>
            <button
              type="button"
              onClick={() => {
                setAba('perigo')
                setErro(null)
                setSucesso(null)
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                aba === 'perigo'
                  ? 'bg-red-500/15 text-red-300 border border-red-500/30'
                  : 'text-gray-400 hover:text-red-300'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" /> Conta & Dados
            </button>
          </div>
        </div>

        {/* Corpo rolável */}
        <div className="p-6 overflow-y-auto space-y-4">
          {erro && (
            <div className="bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{erro}</span>
            </div>
          )}

          {sucesso && (
            <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{sucesso}</span>
            </div>
          )}

          {/* ABA 1: DADOS PESSOAIS */}
          {aba === 'dados' && (
            <form onSubmit={handleSalvarDados} className="space-y-4">
              {carregandoDados ? (
                <div className="py-10 text-center text-xs text-gray-400">
                  Carregando dados do perfil...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        E-mail de acesso
                      </label>
                      <input
                        type="email"
                        value={userEmail}
                        disabled
                        className="w-full bg-[#0b0f19] border border-gray-800 rounded-xl px-3.5 py-2.5 text-gray-400 text-xs cursor-not-allowed"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Nome completo
                      </label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Como você gostaria de ser chamado"
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Telefone / WhatsApp
                      </label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="(11) 99999-9999"
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Data de nascimento
                      </label>
                      <input
                        type="date"
                        value={birthDate}
                        onChange={(e) => setBirthDate(e.target.value)}
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        CEP (preenchimento automático)
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <MapPin className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={9}
                            value={cep}
                            onChange={(e) => handleCepChange(e.target.value)}
                            placeholder="00000-000 (opcional)"
                            className="w-full bg-[#1f2937] border border-gray-700 rounded-xl pl-8 pr-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={buscandoCep || cep.replace(/\D/g, '').length !== 8}
                          onClick={() => void buscarCep(cep)}
                          className="px-3.5 py-2 rounded-xl text-xs font-medium bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-blue-400 border border-gray-700 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          {buscandoCep ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Buscando...
                            </>
                          ) : (
                            <>
                              <Search className="w-3.5 h-3.5" />
                              Buscar
                            </>
                          )}
                        </button>
                      </div>
                      {cepStatus && (
                        <p
                          className={`text-[11px] mt-1 ${
                            cepStatus.tipo === 'ok' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {cepStatus.texto}
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Endereço
                      </label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Rua, número e complemento (opcional)"
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Cidade
                      </label>
                      <input
                        type="text"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder="Ex.: São Paulo"
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Estado (UF)
                      </label>
                      <select
                        value={stateUf}
                        onChange={(e) => setStateUf(e.target.value)}
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      >
                        <option value="">Não informado</option>
                        {UFS_BRASIL.map((uf) => (
                          <option key={uf} value={uf}>
                            {uf}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                        Moeda de preferência
                      </label>
                      <select
                        value={preferredCurrency}
                        onChange={(e) => setPreferredCurrency(e.target.value as PreferredCurrency)}
                        className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                      >
                        {MOEDAS_SUPORTADAS.map((m) => (
                          <option key={m.code} value={m.code}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Automação Telegram — Múltiplos vínculos (casal, família ou equipe) */}
                    <div className="sm:col-span-2 bg-[#0b0f19] border border-sky-500/25 rounded-2xl p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Send className="w-4 h-4 text-sky-400 shrink-0" />
                          <div>
                            <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
                              Automação Telegram (Bot IA)
                              <Users className="w-3.5 h-3.5 text-sky-400/80" />
                            </h4>
                            <p className="text-[11px] text-gray-400">
                              Vincule um ou mais Telegrams (ex.: você, parceira ou equipe) para lançar nesta conta.
                            </p>
                          </div>
                        </div>

                        {(() => {
                          const qtdAtivos = tgLinks.filter(
                            (l) => Boolean(l.verified_at && l.telegram_chat_id)
                          ).length
                          return qtdAtivos > 0 ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                              {qtdAtivos === 1 ? '1 vinculado' : `${qtdAtivos} vinculados`}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-800 text-gray-400 border border-gray-700 shrink-0">
                              Não vinculado
                            </span>
                          )
                        })()}
                      </div>

                      {!tgTabelaPronta && (
                        <div className="bg-amber-500/10 border border-amber-500/30 text-amber-200 px-3 py-2 rounded-xl text-[11px]">
                          Rode o SQL da tabela <code>telegram_links</code> no Supabase para liberar múltiplos vínculos.
                        </div>
                      )}

                      {/* Lista de vínculos ativos e convites pendentes */}
                      {tgLinks.length > 0 && (
                        <div className="space-y-2">
                          {tgLinks.map((link) => {
                            const ativo = Boolean(link.verified_at && link.telegram_chat_id)
                            return (
                              <div
                                key={link.id}
                                className="bg-[#111827] border border-gray-800 rounded-xl px-3 py-2.5 flex flex-col gap-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-xs font-semibold text-white">
                                        {link.label}
                                      </span>
                                      {ativo ? (
                                        <span className="text-[10px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 rounded-full">
                                          {link.telegram_username || `Chat ${link.telegram_chat_id}`}
                                        </span>
                                      ) : (
                                        <span className="text-[10px] font-medium text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded-full">
                                          Aguardando código
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10px] text-gray-400 mt-0.5">
                                      {link.role === 'admin'
                                        ? 'Acesso completo (lançamentos + saldos e consultas)'
                                        : 'Só lançamentos (não consulta saldos nem extratos)'}
                                    </p>
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {link.id !== 'legacy-profile' && (
                                      <button
                                        type="button"
                                        disabled={tgProcessando}
                                        onClick={() => void handleAlterarPermissaoTelegram(link)}
                                        className="px-2 py-1 rounded-lg text-[10px] font-medium bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 cursor-pointer disabled:opacity-50"
                                        title="Alternar entre Acesso completo e Só lançamentos"
                                      >
                                        {link.role === 'admin' ? 'Tornar restrito' : 'Dar acesso total'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={tgProcessando}
                                      onClick={() => void handleRemoverVinculoTelegram(link)}
                                      className="px-2 py-1 rounded-lg text-[10px] font-medium bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/25 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                      title="Desvincular / cancelar convite"
                                    >
                                      <Unlink className="w-3 h-3" />
                                      {ativo ? 'Desvincular' : 'Cancelar'}
                                    </button>
                                  </div>
                                </div>

                                {!ativo && link.link_code && (
                                  <div className="flex items-center justify-between gap-2 bg-[#0b0f19] border border-sky-500/30 rounded-lg px-2.5 py-1.5">
                                    <div>
                                      <span className="block text-[10px] text-gray-400">
                                        Envie este código no bot do Telegram (válido por 15 min):
                                      </span>
                                      <span className="text-xs font-mono font-bold text-sky-300 tracking-wider">
                                        {link.link_code}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopiarCodigoTg(link.id, link.link_code!)}
                                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/30 flex items-center gap-1 cursor-pointer shrink-0"
                                    >
                                      {tgCopiadoId === link.id ? (
                                        <>
                                          <Check className="w-3 h-3" /> Copiado
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3" /> Copiar
                                        </>
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Formulário para adicionar uma nova pessoa */}
                      <div className="pt-1 border-t border-gray-800/80 space-y-2">
                        <span className="block text-[11px] font-medium text-gray-300">
                          {tgLinks.length > 0 ? 'Adicionar outra pessoa' : 'Vincular primeiro Telegram'}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={tgNovoNome}
                            onChange={(e) => setTgNovoNome(e.target.value)}
                            placeholder="Nome / apelido (ex.: Namorada, João)"
                            className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-sky-500"
                          />
                          <select
                            value={tgNovaPermissao}
                            onChange={(e) => setTgNovaPermissao(e.target.value as TelegramLinkRole)}
                            className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-sky-500"
                          >
                            <option value="admin">Acesso completo (lançar + consultar)</option>
                            <option value="member">Só lançamentos (sem ver saldos)</option>
                          </select>
                        </div>

                        <button
                          type="button"
                          disabled={tgProcessando}
                          onClick={() => void handleAdicionarVinculoTelegram()}
                          className="px-3 py-1.5 rounded-xl text-[11px] font-medium bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/30 transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {tgProcessando ? 'Gerando código...' : 'Gerar código de vínculo'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-gray-500">
                    Todos os campos acima são opcionais e protegidos por Row Level Security (apenas
                    sua conta tem acesso).
                  </p>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 rounded-xl text-xs font-medium text-gray-300 hover:bg-gray-800/60 transition-colors cursor-pointer"
                    >
                      Fechar
                    </button>
                    <button
                      type="submit"
                      disabled={salvandoDados}
                      className="px-4 py-2 rounded-xl text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {salvandoDados ? 'Salvando...' : 'Salvar alterações'}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          {/* ABA 2: ALTERAR SENHA */}
          {aba === 'seguranca' && (
            <form onSubmit={handleAlterarSenha} className="space-y-4">
              <p className="text-xs text-gray-400">
                Defina uma nova senha de acesso para a conta{' '}
                <span className="text-gray-200 font-medium">{userEmail}</span>.
              </p>

              <div>
                <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                  Nova senha
                </label>
                <div className="relative">
                  <input
                    type={mostrarSenhas ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={novaSenha}
                    onChange={(e) => setNovaSenha(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 pr-10 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setMostrarSenhas(!mostrarSenhas)}
                    className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-200 cursor-pointer"
                    aria-label="Mostrar ou ocultar senha"
                  >
                    {mostrarSenhas ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-300 mb-1 uppercase tracking-wider">
                  Confirmar nova senha
                </label>
                <input
                  type={mostrarSenhas ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmarNovaSenha}
                  onChange={(e) => setConfirmarNovaSenha(e.target.value)}
                  placeholder="Repita a nova senha"
                  className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-3.5 py-2.5 text-white text-xs focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-gray-300 hover:bg-gray-800/60 transition-colors cursor-pointer"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={salvandoSenha}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {salvandoSenha ? 'Atualizando...' : 'Atualizar senha'}
                </button>
              </div>
            </form>
          )}

          {/* ABA 3: ZONA DE PERIGO (RESETAR DADOS FINANCEIROS & EXCLUIR CONTA) */}
          {aba === 'perigo' && (
            <div className="space-y-4">
              {/* Resetar dados financeiros */}
              <div className="bg-amber-500/5 border border-amber-500/25 rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-amber-300 flex items-center gap-1.5">
                      <RotateCcw className="w-4 h-4" /> Resetar dados financeiros
                    </h3>
                    <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                      Apaga todas as movimentações, contas, cartões, faturas, reservas, recorrências
                      e previsões de orçamento, reiniciando com a carteira zerada e categorias
                      padrão. <strong className="text-gray-200">Seu login e dados do perfil são mantidos.</strong>
                    </p>
                  </div>
                </div>

                {!confirmarResetAberto ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmarResetAberto(true)
                      setConfirmarExclusaoAberto(false)
                      setErro(null)
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 transition-colors cursor-pointer"
                  >
                    Resetar meus dados financeiros
                  </button>
                ) : (
                  <div className="bg-[#0b0f19] border border-amber-500/30 rounded-xl p-3 space-y-2.5">
                    <p className="text-xs text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Digite <span className="font-bold">RESETAR</span> para confirmar:
                    </p>
                    <input
                      type="text"
                      value={textoReset}
                      onChange={(e) => setTextoReset(e.target.value)}
                      placeholder="RESETAR"
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmarResetAberto(false)
                          setTextoReset('')
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs text-gray-400 hover:text-white cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={executandoReset || textoReset.trim().toUpperCase() !== 'RESETAR'}
                        onClick={handleResetarDadosFinanceiros}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-gray-950 transition-colors cursor-pointer"
                      >
                        {executandoReset ? 'Resetando...' : 'Confirmar reset'}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Excluir conta permanentemente */}
              <div className="bg-red-500/5 border border-red-500/25 rounded-2xl p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-red-400 flex items-center gap-1.5">
                    <Trash2 className="w-4 h-4" /> Excluir conta permanentemente
                  </h3>
                  <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                    Remove permanentemente seu acesso e apaga todos os seus dados pessoais e
                    financeiros do banco de dados.{' '}
                    <strong className="text-red-300">Esta ação não pode ser desfeita.</strong>
                  </p>
                </div>

                {!confirmarExclusaoAberto ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmarExclusaoAberto(true)
                      setConfirmarResetAberto(false)
                      setErro(null)
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 transition-colors cursor-pointer"
                  >
                    Excluir minha conta
                  </button>
                ) : (
                  <div className="bg-[#0b0f19] border border-red-500/30 rounded-xl p-3 space-y-2.5">
                    <p className="text-xs text-red-200 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Digite <span className="font-bold">EXCLUIR</span> para apagar sua conta:
                    </p>
                    <input
                      type="text"
                      value={textoExclusao}
                      onChange={(e) => setTextoExclusao(e.target.value)}
                      placeholder="EXCLUIR"
                      className="w-full bg-[#111827] border border-gray-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-red-400"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmarExclusaoAberto(false)
                          setTextoExclusao('')
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs text-gray-400 hover:text-white cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={
                          executandoExclusao || textoExclusao.trim().toUpperCase() !== 'EXCLUIR'
                        }
                        onClick={handleExcluirConta}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white transition-colors cursor-pointer"
                      >
                        {executandoExclusao ? 'Excluindo...' : 'Confirmar exclusão'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
