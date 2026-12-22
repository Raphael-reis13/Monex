<p align="center">
  <img src="public/monex-favicon.svg" alt="Logo Monex" width="76" />
</p>

<h1 align="center">Monex — Controle Financeiro Pessoal</h1>

> Aplicação web full-stack para gestão financeira pessoal, construída com **Next.js (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS v4** e **Supabase (PostgreSQL + Auth + Row Level Security)**.

O **Monex** centraliza contas bancárias, cartões de crédito com ciclo real de fatura, movimentações do dia a dia, orçamento anual em matriz de 12 meses, reservas/metas e planejamento de compromissos futuros — tudo calculado em tempo real a partir de uma **Fonte Única de Verdade** no banco de dados.

- **Demo em produção:** [https://monex-sepia.vercel.app](https://monex-sepia.vercel.app)

---

## Principais Funcionalidades

- **Dashboard (`Visão Geral`)**: KPIs de saldo real atual, variação mensal, receitas, despesas, reservas, evolução financeira dos últimos 6 meses, distribuição de gastos por categoria, resumo de faturas de cartão e extrato recente.
- **Movimentações**: Lançamentos de receitas, despesas, transferências entre contas e reembolsos com status (`Pago`, `A vencer`, `A receber`), baixa efetiva com atualização automática da data de pagamento, estorno para pendente, criação rápida de subcategorias e alerta de saldo insuficiente ou limite excedido.
- **Contas**: Gestão de múltiplas contas (corrente, poupança, espécie, investimento) com cálculo separado entre **saldo real** (apenas transações efetivadas) e **saldo projetado** (incluindo lançamentos pendentes), além de edição e arquivamento seguro.
- **Cartões de Crédito**: Ciclo real de faturas (fechamento no mês seguinte e vencimento subsequente), limite disponível em tempo real, parcelamentos, assinaturas recorrentes, **divisão de compras com terceiros** (gerando reembolso automático a receber), estornos/créditos na fatura, **adiantamento parcial** e **pagamento integral de fatura**.
- **Orçamento Mensal (`JAN–DEZ`)**: Matriz anual interativa com grupos expansíveis, separação visual entre totais principais e sublinhas, indicadores de pendências em meses atuais/anteriores e quitação ou lançamento de previsões direto na célula.
- **Reservas & Metas**: Controle de caixinhas/metas financeiras vinculadas às contas, com aportes, resgates, rendimentos, transferências entre reservas, barra de progresso e histórico de saldo acumulado.
- **Planejamento**: Central unificada de contas a pagar, valores a receber e faturas de cartão que vencem no mês, com quitação rápida, edição de valor/data na hora do pagamento e cancelamento de recorrências futuras.
- **Recorrências Contínuas (Janela Deslizante de 24 Meses)**: Assinaturas e contas fixas sem data de término são renovadas automaticamente a cada virada de mês mantendo sempre 24 meses de projeção à frente.
- **Gestão de Perfil & Conta**: Modal completo acessível pela barra lateral para editar dados pessoais opcionais (incluindo moeda de preferência `BRL`), alterar senha, resetar os dados financeiros mantendo o perfil ou excluir a conta definitivamente em cascata.
- **Conta Demonstrativa 100% Local**: Botão na tela de login para explorar todas as telas com dados fictícios realistas salvos apenas no navegador (`sessionStorage`), sem necessidade de cadastro e sem tocar no banco real.
- **Responsividade Mobile**: Layout adaptável para celular com barra de navegação inferior fixa, botão central flutuante de lançamento rápido (`+`) e menu retrátil para os módulos secundários.

---

## Destaques de Arquitetura e Engenharia

- **Fonte Única de Verdade (`transactions`)**: Saldos de contas, totais de faturas, progresso de reservas, indicadores do Dashboard e células do Orçamento são derivados da tabela central de transações, evitando divergências matemáticas entre telas.
- **Segurança Multi-Usuário no Banco (RLS)**: Todas as 9 tabelas do PostgreSQL possuem políticas de **Row Level Security** vinculadas a `auth.uid()`, garantindo isolamento estrito de dados por usuário diretamente no banco, além de RPCs seguras (`security definer`) para reset de dados financeiros e exclusão da própria conta.
- **Onboarding Automático via Trigger SQL**: Ao criar uma conta (`auth.users`), uma função `PL/pgSQL` (`seed_new_monex_user`) provisiona automaticamente a carteira inicial e a estrutura hierárquica de categorias/subcategorias.
- **Motor Financeiro Testado**: Regras críticas de cálculo (saldo real vs. projetado, ciclo de faturas, parte de terceiros, adiantamentos, estornos, saldo de reservas e fórmula do orçamento) vivem isoladas em [`lib/monex-helpers.ts`](lib/monex-helpers.ts) com cobertura de testes unitários em **Vitest** ([`lib/monex-helpers.test.ts`](lib/monex-helpers.test.ts)).

---

## Stack Tecnológica

| Camada | Tecnologia |
| --- | --- |
| **Framework Full-Stack** | Next.js 16 (App Router + Turbopack) |
| **Interface** | React 19, TypeScript 5, Tailwind CSS v4, Lucide React |
| **Banco de Dados & Auth** | Supabase (PostgreSQL, Auth, Triggers PL/pgSQL, RLS) |
| **Testes Automatizados** | Vitest 3 |
| **Qualidade & Tipagem** | TypeScript strict (`tsc --noEmit`) + ESLint |
| **Deploy** | Vercel |

---

## Estrutura do Projeto

```text
├── app/
│   ├── components/
│   │   ├── ModalNovaMovimentacao.tsx  # Modal global de lançamentos (à vista, parcelado, recorrente, terceiros)
│   │   ├── ModalPerfil.tsx            # Modal de perfil, alteração de senha, reset financeiro e exclusão de conta
│   │   └── Sidebar.tsx                # Navegação lateral, perfil, sessão ativa e sync da janela de 24 meses
│   ├── dashboard/page.tsx             # Visão geral e indicadores consolidados
│   ├── movimentacoes/page.tsx         # Extrato, filtros, baixa efetiva e estorno
│   ├── contas/page.tsx                # Contas bancárias, saldo real e projetado
│   ├── cartoes/page.tsx               # Faturas, limite, adiantamento e pagamento
│   ├── orcamento/page.tsx             # Matriz anual (JAN–DEZ) interativa
│   ├── reservas/page.tsx              # Metas, aportes, resgates e rendimentos
│   ├── planejamento/page.tsx          # Compromissos e faturas do mês
│   ├── login/page.tsx                 # Autenticação (Entrar / Criar conta)
│   └── layout.tsx                     # Layout raiz e metadados
├── lib/
│   ├── supabase.ts                    # Cliente Supabase + proxy transparente para o Modo Demonstração
│   ├── demo-seed.ts                   # Dataset brasileiro realista para a Conta Demonstrativa
│   ├── demo-store.ts                  # Motor local (sessionStorage) compatível com queries do Supabase
│   ├── monex-helpers.ts               # Motor de cálculos financeiros e tipos do banco
│   ├── monex-helpers.test.ts          # Suíte de testes unitários (cenários críticos)
│   └── recurring-sync.ts              # Sincronização da janela deslizante de 24 meses
├── supabase/
│   └── schema.sql                     # DDL completo (9 tabelas, índices, RLS, trigger de onboarding e RPCs)
└── .env.example                       # Modelo de variáveis de ambiente
```

---

## Modelagem do Banco de Dados

O schema em [`supabase/schema.sql`](supabase/schema.sql) cria **9 tabelas** no PostgreSQL com integridade referencial, índices compostos, RLS habilitado e funções RPC seguras:

1. `profiles` — Dados pessoais opcionais do usuário (1:1 com `auth.users`)
2. `accounts` — Contas bancárias e carteiras
3. `credit_cards` — Cartões de crédito, limite, dia de fechamento e vencimento
4. `card_invoices` — Ciclos mensais de fatura por cartão
5. `budget_categories` — Categorias e subcategorias hierárquicas (`parent_id`)
6. `reserves` — Reservas e metas financeiras
7. `recurring_rules` — Regras de recorrência fixa e assinaturas contínuas
8. `transactions` — Tabela central (despesas, receitas, transferências, aportes, resgates, rendimentos, adiantamentos, pagamentos de fatura e reembolsos de terceiros)
9. `monthly_budget_estimates` — Previsões mensais opcionais do orçamento

---

## Como Rodar Localmente

### Pré-requisitos
- **Node.js 20+** e **npm**
- Uma conta gratuita no [Supabase](https://supabase.com/)

### Passo a passo

1. **Clone o repositório e instale as dependências:**
   ```bash
   git clone https://github.com/Raphael-reis13/Monex.git
   cd Monex
   npm install
   ```

2. **Configure o banco de dados no Supabase:**
   - Crie um novo projeto no Supabase.
   - Abra o **SQL Editor**, cole o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e execute.

3. **Configure as variáveis de ambiente:**
   - Copie o arquivo de exemplo:
     ```bash
     cp .env.example .env.local
     ```
   - Preencha `.env.local` com a URL e a chave pública (`anon` / `publishable`) do seu projeto Supabase:
     ```env
     NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
     NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-publica-aqui
     ```

4. **Inicie o servidor de desenvolvimento:**
   ```bash
   npm run dev
   ```
   Acesse [http://localhost:3000](http://localhost:3000) e crie sua conta na tela de login.

---

## Scripts Disponíveis

```bash
npm run dev         # Inicia o servidor local de desenvolvimento
npm run build       # Gera o build de produção
npm run start       # Executa o build de produção
npm test            # Executa os testes unitários com Vitest
npm run test:watch  # Executa os testes em modo observação
npm run lint        # Verifica padrões de código com ESLint
```

---

## Capturas de Tela

### Dashboard
<img width="1920" height="945" alt="dashboard-monex" src="https://github.com/user-attachments/assets/1bfb1eda-b1fb-4536-b16c-f4c3820c8050" />

<br><br>

---

### Cartões
<img width="1920" height="945" alt="cartoes-monex" src="https://github.com/user-attachments/assets/474701f9-72a7-4a1f-b246-2484be6b539e" />

<br><br>

---

### Orçamento Mensal
<img width="1920" height="945" alt="orcamento-mensal-monex" src="https://github.com/user-attachments/assets/f1802ebf-7b23-41cf-acf7-e5aa6c949ac6" />

<br><br>

---

### Planejamento
<img width="1920" height="945" alt="planejamento-monex" src="https://github.com/user-attachments/assets/3072e06e-cc32-49a3-b516-7beef0adc0f0" />

<br><br>

---

## Licença

Projeto desenvolvido para fins de estudo, uso pessoal e portfólio técnico.
