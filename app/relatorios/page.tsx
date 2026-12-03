'use client'

import Sidebar from '@/app/components/Sidebar'
import { Construction } from 'lucide-react'

export default function RelatoriosPage() {
  return (
    <div className="min-h-screen lg:h-screen bg-[#0b0f19] text-white flex flex-col lg:flex-row lg:overflow-hidden">
      {/* Sidebar Fixa Flutuante / Nav Mobile */}
      <Sidebar />

      {/* Conteúdo Principal alinhado com as demais telas */}
      <main className="flex-1 pt-3 pb-24 lg:pt-5 lg:pb-4 px-3.5 sm:px-5 lg:overflow-hidden flex flex-col min-w-0">
        <div className="flex flex-col flex-1 lg:h-full gap-3">
          {/* Cabeçalho */}
          <header className="flex justify-between items-center shrink-0">
            <div>
              <h1 className="text-xl font-bold">Relatórios</h1>
              <p className="text-xs text-gray-400 mt-0.5">
                Análises detalhadas e consolidados do seu financeiro.
              </p>
            </div>
          </header>

          {/* Card central ocupando até o alinhamento da base da Sidebar */}
          <div className="bg-[#111827] border border-gray-800/80 rounded-2xl flex-1 min-h-0 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-blue-600/15 border border-blue-500/25 flex items-center justify-center text-blue-400 mb-3">
              <Construction className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-white">Em construção</h2>
            <p className="text-xs text-gray-400 mt-1 max-w-sm">
              Esta tela será estruturada nas próximas etapas do projeto Monex.
            </p>
          </div>
        </div>
      </main>
    </div>
  )
}
