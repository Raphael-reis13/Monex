'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, Lock, Mail, Sparkles, User, UserPlus } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import { disableDemoMode, enableDemoMode } from '@/lib/demo-store'

function traduzirErroAuth(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes('invalid login credentials')) {
    return 'E-mail ou senha incorretos.'
  }
  if (lower.includes('email not confirmed')) {
    return 'E-mail ainda não confirmado. Verifique sua caixa de entrada (e spam) ou desative a confirmação de e-mail no Supabase.'
  }
  if (lower.includes('user already registered')) {
    return 'Este e-mail já possui uma conta cadastrada. Tente entrar na aba "Entrar".'
  }
  if (lower.includes('password should be at least')) {
    return 'A senha precisa ter pelo menos 6 caracteres.'
  }
  if (lower.includes('rate limit')) {
    return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.'
  }
  return message
}

export default function LoginPage() {
  const router = useRouter()

  const [modo, setModo] = useState<'entrar' | 'cadastrar'>('entrar')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [sucesso, setSucesso] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) return
    let ativo = true

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (ativo && session) {
        router.replace('/dashboard')
      }
    })

    return () => {
      ativo = false
    }
  }, [router])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErro(null)
    setSucesso(null)

    if (!isSupabaseConfigured || !supabase) {
      setErro(
        'Supabase não configurado. Verifique NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY no arquivo .env.local e reinicie o servidor.'
      )
      return
    }

    const emailLimpo = email.trim()
    if (!emailLimpo || !password) {
      setErro('Preencha e-mail e senha.')
      return
    }

    // Garante que login/cadastro real sempre ocorra fora do modo demonstração
    disableDemoMode()

    if (modo === 'cadastrar') {
      if (password.length < 6) {
        setErro('A senha precisa ter pelo menos 6 caracteres.')
        return
      }
      if (password !== confirmPassword) {
        setErro('As senhas não conferem.')
        return
      }
    }

    setLoading(true)

    try {
      if (modo === 'entrar') {
        const { error } = await supabase.auth.signInWithPassword({
          email: emailLimpo,
          password,
        })

        if (error) {
          setErro(traduzirErroAuth(error.message))
          setLoading(false)
          return
        }

        router.replace('/dashboard')
        return
      }

      // Cadastro de nova conta (dispara automaticamente o onboarding no Supabase)
      const { data, error } = await supabase.auth.signUp({
        email: emailLimpo,
        password,
        options: {
          data: {
            full_name: fullName.trim() || null,
          },
        },
      })

      if (error) {
        setErro(traduzirErroAuth(error.message))
        setLoading(false)
        return
      }

      if (data.session) {
        router.replace('/dashboard')
        return
      }

      setSucesso(
        'Conta criada com sucesso! Verifique seu e-mail para confirmar o cadastro e depois clique em "Entrar".'
      )
      setModo('entrar')
      setConfirmPassword('')
      setLoading(false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro inesperado ao autenticar.'
      setErro(traduzirErroAuth(msg))
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#0b0f19] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111827] border border-gray-800 rounded-3xl p-8 shadow-2xl">
        {/* Marca & Cabeçalho */}
        <div className="mb-6 text-center">
          <div className="flex justify-center mb-3">
            <Image
              src="/monex-logo.svg"
              alt="Monex"
              width={170}
              height={62}
              priority
              className="h-11 w-auto"
            />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-wide">
            {modo === 'entrar' ? 'Bem-vindo de volta' : 'Crie sua conta'}
          </h1>
          <p className="text-xs text-gray-400 mt-1">
            {modo === 'entrar'
              ? 'Acesse seu painel financeiro pessoal'
              : 'Seu perfil já nasce configurado com carteira e categorias iniciais'}
          </p>
        </div>

        {/* Abas Entrar / Criar conta */}
        <div className="flex bg-[#1f2937] p-1 rounded-2xl mb-6">
          <button
            type="button"
            onClick={() => {
              setModo('entrar')
              setErro(null)
              setSucesso(null)
            }}
            className={`flex-1 py-2 text-xs font-medium rounded-xl transition-all cursor-pointer ${
              modo === 'entrar'
                ? 'bg-[#111827] text-white shadow-md'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setModo('cadastrar')
              setErro(null)
              setSucesso(null)
            }}
            className={`flex-1 py-2 text-xs font-medium rounded-xl transition-all cursor-pointer ${
              modo === 'cadastrar'
                ? 'bg-[#111827] text-white shadow-md'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Criar conta
          </button>
        </div>

        {/* Alertas de Erro / Sucesso */}
        {erro && (
          <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-300 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{erro}</span>
          </div>
        )}

        {sucesso && (
          <div className="mb-4 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 px-3.5 py-2.5 rounded-xl text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{sucesso}</span>
          </div>
        )}

        {/* Formulário */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {modo === 'cadastrar' && (
            <div>
              <label className="block text-[11px] font-medium text-gray-300 mb-1.5 uppercase tracking-wider">
                Nome (opcional)
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-gray-500 absolute left-3.5 top-3.5" />
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Como você gostaria de ser chamado"
                  className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-4 py-2.5 pl-10 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-gray-300 mb-1.5 uppercase tracking-wider">
              E-mail
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-gray-500 absolute left-3.5 top-3.5" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu.email@exemplo.com"
                className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-4 py-2.5 pl-10 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-gray-300 mb-1.5 uppercase tracking-wider">
              Senha
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-gray-500 absolute left-3.5 top-3.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-4 py-2.5 pl-10 pr-10 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-3 text-gray-500 hover:text-gray-300 transition-colors cursor-pointer"
                aria-label="Mostrar ou ocultar senha"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {modo === 'cadastrar' && (
            <div>
              <label className="block text-[11px] font-medium text-gray-300 mb-1.5 uppercase tracking-wider">
                Confirmar senha
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-gray-500 absolute left-3.5 top-3.5" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita sua senha"
                  className="w-full bg-[#1f2937] border border-gray-700 rounded-xl px-4 py-2.5 pl-10 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-medium py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 mt-2 cursor-pointer text-sm"
          >
            {loading ? (
              modo === 'entrar' ? 'Entrando...' : 'Criando conta...'
            ) : modo === 'entrar' ? (
              <>
                Entrar no Sistema <ArrowRight className="w-4 h-4" />
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" /> Criar minha conta
              </>
            )}
          </button>
        </form>

        {/* Separador + Acesso Conta Demonstrativa */}
        <div className="mt-5 pt-5 border-t border-gray-800 space-y-2.5">
          <button
            type="button"
            onClick={() => {
              enableDemoMode()
              router.replace('/dashboard')
            }}
            className="w-full bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 font-medium py-2.5 px-4 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer text-xs"
          >
            <Sparkles className="w-4 h-4 text-emerald-400" />
            Explorar conta demonstrativa (sem cadastro)
          </button>
          <p className="text-[11px] text-gray-500 text-center leading-relaxed">
            Dados fictícios 100% locais no seu navegador — teste todas as telas livremente.
          </p>
        </div>

        {/* Rodapé do Card */}
        <div className="mt-4 text-center border-t border-gray-800/70 pt-3.5">
          <p className="text-[11px] text-gray-500">
            Dados reais isolados por usuário com Row Level Security (RLS) no Supabase.
          </p>
        </div>
      </div>
    </main>
  )
}
