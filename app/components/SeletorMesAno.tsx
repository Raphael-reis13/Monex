'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'

export const MESES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
]

const MESES_CURTOS_PT = [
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

interface SeletorMesAnoProps {
  mes: number // 0-indexed (0 = Janeiro, 8 = Setembro)
  ano: number
  onChange: (novoMes: number, novoAno: number) => void
}

export default function SeletorMesAno({ mes, ano, onChange }: SeletorMesAnoProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [anoPopover, setAnoPopover] = useState(ano)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const irMesAnterior = () => {
    if (mes === 0) {
      onChange(11, ano - 1)
    } else {
      onChange(mes - 1, ano)
    }
  }

  const irProximoMes = () => {
    if (mes === 11) {
      onChange(0, ano + 1)
    } else {
      onChange(mes + 1, ano)
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <div className="bg-[#111827] border border-gray-800/80 px-2.5 py-1.5 rounded-xl flex items-center gap-2 shadow-sm">
        <button
          type="button"
          onClick={irMesAnterior}
          className="text-gray-400 hover:text-white p-0.5 rounded-lg transition-colors cursor-pointer"
          aria-label="Mês anterior"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setAnoPopover(ano)
            setIsOpen((prev) => !prev)
          }}
          className="text-xs font-semibold text-white hover:text-blue-400 transition-colors px-2 py-0.5 rounded-lg flex items-center gap-1.5 cursor-pointer min-w-[116px] justify-center"
        >
          <span>
            {MESES_PT[mes]} {ano}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
        </button>

        <button
          type="button"
          onClick={irProximoMes}
          className="text-gray-400 hover:text-white p-0.5 rounded-lg transition-colors cursor-pointer"
          aria-label="Próximo mês"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-64 bg-[#111827] border border-gray-700/80 rounded-2xl shadow-2xl p-3.5 z-40">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-gray-800">
            <button
              type="button"
              onClick={() => setAnoPopover((a) => a - 1)}
              className="p-1 rounded-lg hover:bg-gray-800 text-gray-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Ano anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold text-white tracking-wide">
              {anoPopover}
            </span>
            <button
              type="button"
              onClick={() => setAnoPopover((a) => a + 1)}
              className="p-1 rounded-lg hover:bg-gray-800 text-gray-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Próximo ano"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {MESES_CURTOS_PT.map((mesLabel, idx) => {
              const isAtivo = idx === mes && anoPopover === ano
              return (
                <button
                  key={mesLabel}
                  type="button"
                  onClick={() => {
                    onChange(idx, anoPopover)
                    setIsOpen(false)
                  }}
                  className={`py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                    isAtivo
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25'
                      : 'bg-[#1f2937]/60 text-gray-300 hover:bg-gray-700 hover:text-white'
                  }`}
                >
                  {mesLabel}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
