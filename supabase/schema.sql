-- =============================================================================
-- MONEX — Schema Completo do Banco de Dados (PostgreSQL / Supabase)
-- Inclui: Tabelas, Índices, Políticas RLS (isolamento por usuário) e
-- Trigger de Onboarding automático para perfis novos (começando zerados).
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. CONTAS BANCÁRIAS E CARTEIRA
-- -----------------------------------------------------------------------------
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  account_type text not null default 'corrente'
    check (account_type in ('corrente', 'poupanca', 'especie', 'investimento', 'outro')),
  description text,
  initial_balance numeric(12,2) not null default 0,
  include_in_total boolean not null default true,
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_accounts_user on public.accounts(user_id);

-- -----------------------------------------------------------------------------
-- 2. CARTÕES DE CRÉDITO (sempre vinculados a uma conta bancária, nunca espécie)
-- -----------------------------------------------------------------------------
create table if not exists public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  linked_account_id uuid not null references public.accounts(id),
  name text not null,
  credit_limit numeric(12,2) not null default 0 check (credit_limit >= 0),
  closing_day int not null check (closing_day between 1 and 31),
  due_day int not null check (due_day between 1 and 31),
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_credit_cards_user on public.credit_cards(user_id);

-- Validação: cartão não pode ser vinculado a conta do tipo 'especie' (Carteira/Dinheiro)
create or replace function public.validate_card_linked_account()
returns trigger
language plpgsql
as $$
declare
  v_type text;
begin
  select account_type into v_type
  from public.accounts
  where id = new.linked_account_id and user_id = new.user_id;

  if v_type is null then
    raise exception 'Conta vinculada não encontrada para este usuário.';
  end if;

  if v_type = 'especie' then
    raise exception 'Cartão de crédito deve ser vinculado a uma conta bancária, não a Dinheiro/Espécie.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_card_linked_account on public.credit_cards;
create trigger trg_validate_card_linked_account
  before insert or update on public.credit_cards
  for each row execute function public.validate_card_linked_account();

-- -----------------------------------------------------------------------------
-- 3. CATEGORIAS / LINHAS E SUBLINHAS DO ORÇAMENTO MENSAL (UNIFICADAS)
-- -----------------------------------------------------------------------------
create table if not exists public.budget_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid references public.budget_categories(id) on delete cascade,
  section text not null check (section in ('receita', 'despesa')),
  name text not null,
  -- system_key identifica linhas especiais do sistema:
  -- 'cards_total' (Cartões — total de faturas), 'misc_expense' (Diversos), 'misc_income' (Extras / Outros)
  system_key text,
  sort_order int not null default 0,
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_budget_categories_user on public.budget_categories(user_id);
create index if not exists idx_budget_categories_parent on public.budget_categories(parent_id);

-- -----------------------------------------------------------------------------
-- 4. RESERVAS & METAS (saldos separados das contas bancárias)
-- -----------------------------------------------------------------------------
create table if not exists public.reserves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(12,2) check (target_amount is null or target_amount > 0),
  linked_account_id uuid references public.accounts(id),
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_reserves_user on public.reserves(user_id);

-- -----------------------------------------------------------------------------
-- 5. REGRAS DE RECORRÊNCIA (projeção automática de até 24 meses)
-- -----------------------------------------------------------------------------
create table if not exists public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  description text not null,
  direction text not null check (direction in ('despesa', 'receita')),
  default_amount numeric(12,2) not null check (default_amount >= 0),
  day_of_month int not null check (day_of_month between 1 and 31),
  category_id uuid references public.budget_categories(id),
  account_id uuid references public.accounts(id),
  is_fixed boolean not null default true,
  total_occurrences int,
  start_date date not null,
  end_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_recurring_rules_user on public.recurring_rules(user_id);

-- -----------------------------------------------------------------------------
-- 6. FATURAS DE CARTÕES (uma fatura por cartão/mês/ano)
-- -----------------------------------------------------------------------------
create table if not exists public.card_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.credit_cards(id) on delete cascade,
  reference_year int not null,
  reference_month int not null check (reference_month between 1 and 12),
  closing_date date not null,
  due_date date not null,
  status text not null default 'aberta'
    check (status in ('aberta', 'fechada', 'paga', 'parcial')),
  paid_amount numeric(12,2) not null default 0 check (paid_amount >= 0),
  paid_at date,
  paid_from_account_id uuid references public.accounts(id),
  created_at timestamptz not null default now(),
  unique (card_id, reference_year, reference_month)
);

create index if not exists idx_card_invoices_user_period
  on public.card_invoices(user_id, reference_year, reference_month);

-- -----------------------------------------------------------------------------
-- 7. MOVIMENTAÇÕES (FONTE ÚNICA DE VERDADE DO SISTEMA)
-- Conecta Contas, Cartões, Planejamento, Reservas, Orçamento Mensal e Dashboard.
-- -----------------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in (
    'despesa',                -- Despesa comum (conta ou compra no crédito)
    'receita',                -- Receita comum (salário, extra, etc.)
    'transferencia',          -- Transferência Conta -> Conta (neutra no orçamento)
    'pagamento_fatura',       -- Pagamento de fatura (sai da conta, não duplica despesa)
    'ajuste_saldo',           -- Gerado automaticamente pelo "Ajustar saldo" em Contas
    'aporte_reserva',         -- Conta -> Reserva (Orçamento: Aportes em reservas, subtrai saldo)
    'resgate_reserva',        -- Reserva -> Conta (Orçamento: Resgates de reservas, soma saldo)
    'transferencia_reserva',  -- Reserva -> Reserva (neutra no orçamento)
    'rendimento_reserva',     -- Soma apenas na reserva (não altera saldo bancário)
    'investimento',           -- Ex.: aportes na Rico (Orçamento: Investimentos, subtrai saldo)
    'reembolso_terceiro',     -- Pix de terceiro cobrindo compra no cartão (entra na conta, não vira receita no orçamento)
    'credito_fatura'          -- Adiantamento, estorno ou cashback abatendo fatura do cartão
  )),
  description text not null,
  amount numeric(12,2) not null check (amount >= 0),
  date date not null,
  paid_date date,
  status text not null check (status in (
    'pago', 'recebido', 'pendente', 'a_vencer', 'a_receber', 'atrasado', 'concluida'
  )),
  payment_method text check (payment_method in (
    'credito', 'debito', 'pix', 'boleto', 'dinheiro', 'transferencia'
  )),
  -- Vínculos financeiros
  account_id uuid references public.accounts(id),
  destination_account_id uuid references public.accounts(id),
  card_id uuid references public.credit_cards(id),
  invoice_id uuid references public.card_invoices(id),
  category_id uuid references public.budget_categories(id),
  reserve_id uuid references public.reserves(id),
  destination_reserve_id uuid references public.reserves(id),
  -- Recorrência e parcelamento
  recurring_rule_id uuid references public.recurring_rules(id) on delete set null,
  installment_group_id uuid,
  installment_number int,
  installment_total int,
  -- Compras compartilhadas / de terceiros no cartão
  third_party_amount numeric(12,2) not null default 0 check (third_party_amount >= 0),
  third_party_name text,
  -- Compras no cartão cobertas por provisão / reserva ou outra conta
  provision_amount numeric(12,2) not null default 0 check (provision_amount >= 0),
  provision_source_type text check (provision_source_type in ('reserva', 'conta')),
  provision_source_name text,
  related_transaction_id uuid references public.transactions(id) on delete set null,
  -- Controle de exibição em Planejamento
  show_in_planning boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_transactions_user_date on public.transactions(user_id, date desc);
create index if not exists idx_transactions_invoice on public.transactions(invoice_id);
create index if not exists idx_transactions_category on public.transactions(category_id);
create index if not exists idx_transactions_reserve on public.transactions(reserve_id);
create index if not exists idx_transactions_recurring on public.transactions(recurring_rule_id);
create index if not exists idx_transactions_installment on public.transactions(installment_group_id);

-- -----------------------------------------------------------------------------
-- 8. PREVISÕES MENSAIS OPCIONAIS PARA CATEGORIAS VARIÁVEIS NO ORÇAMENTO
-- -----------------------------------------------------------------------------
create table if not exists public.monthly_budget_estimates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.budget_categories(id) on delete cascade,
  reference_year int not null,
  reference_month int not null check (reference_month between 1 and 12),
  estimated_amount numeric(12,2) not null default 0 check (estimated_amount >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, category_id, reference_year, reference_month)
);

-- -----------------------------------------------------------------------------
-- 9. PERFIL DO USUÁRIO (DADOS PESSOAIS OPCIONAIS)
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  birth_date date,
  address text,
  city text,
  state text,
  preferred_currency text not null default 'BRL' check (preferred_currency in ('BRL', 'USD', 'EUR', 'GBP')),
  telegram_chat_id text,
  telegram_username text,
  telegram_verified_at timestamptz,
  telegram_link_code text,
  telegram_link_expires_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists idx_profiles_telegram_chat_unique
  on public.profiles(telegram_chat_id)
  where telegram_chat_id is not null;

-- -----------------------------------------------------------------------------
-- 10. VÍNCULOS MULTI-MEMBROS DO TELEGRAM (casal, família ou equipe na mesma conta)
-- -----------------------------------------------------------------------------
create table if not exists public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Principal',
  role text not null default 'admin' check (role in ('admin', 'member')),
  telegram_chat_id text,
  telegram_username text,
  verified_at timestamptz,
  link_code text,
  link_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_telegram_links_user on public.telegram_links(user_id);

create unique index if not exists idx_telegram_links_chat_unique
  on public.telegram_links(telegram_chat_id)
  where telegram_chat_id is not null;

create unique index if not exists idx_telegram_links_code_unique
  on public.telegram_links(link_code)
  where link_code is not null;

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) — CADA USUÁRIO SÓ VÊ E EDITA OS PRÓPRIOS DADOS
-- =============================================================================
alter table public.accounts enable row level security;
alter table public.credit_cards enable row level security;
alter table public.budget_categories enable row level security;
alter table public.reserves enable row level security;
alter table public.recurring_rules enable row level security;
alter table public.card_invoices enable row level security;
alter table public.transactions enable row level security;
alter table public.monthly_budget_estimates enable row level security;
alter table public.profiles enable row level security;
alter table public.telegram_links enable row level security;

-- Políticas por tabela (SELECT / INSERT / UPDATE / DELETE somente onde auth.uid() = user_id)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'accounts',
    'credit_cards',
    'budget_categories',
    'reserves',
    'recurring_rules',
    'card_invoices',
    'transactions',
    'monthly_budget_estimates',
    'telegram_links'
  ]
  loop
    execute format('drop policy if exists "users_manage_own_%s" on public.%I;', tbl, tbl);
    execute format(
      'create policy "users_manage_own_%s" on public.%I
         for all
         using (auth.uid() = user_id)
         with check (auth.uid() = user_id);',
      tbl, tbl
    );
  end loop;
end $$;

-- Política do perfil (chave primária id = auth.uid())
drop policy if exists "users_manage_own_profiles" on public.profiles;
create policy "users_manage_own_profiles" on public.profiles
  for all
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- =============================================================================
-- HELPER INTERNO: KIT FINANCEIRO INICIAL (USADO NO ONBOARDING E NO RESET)
-- =============================================================================
create or replace function public.seed_monex_financial_defaults(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_salarios_id uuid;
  v_moradia_id uuid;
  v_alimentacao_id uuid;
  v_transporte_id uuid;
  v_saude_id uuid;
  v_educacao_id uuid;
  v_assinaturas_id uuid;
begin
  -- 1. Conta inicial única: Carteira / Dinheiro (R$ 0,00)
  insert into public.accounts (user_id, name, account_type, description, initial_balance)
  values (p_user_id, 'Dinheiro / Carteira', 'especie', 'Carteira física', 0);

  -- 2. Receitas iniciais (editáveis/excluíveis)
  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'receita', 'Salários', 10)
  returning id into v_salarios_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order)
  values (p_user_id, v_salarios_id, 'receita', 'Salário principal', 11);

  insert into public.budget_categories (user_id, section, name, system_key, sort_order)
  values (p_user_id, 'receita', 'Extras / Outros', 'misc_income', 20);

  -- 3. Despesas iniciais (kit brasileiro editável/excluível + Cartões do sistema)
  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Moradia', 10)
  returning id into v_moradia_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_moradia_id, 'despesa', 'Aluguel / Financiamento', 11),
    (p_user_id, v_moradia_id, 'despesa', 'Condomínio', 12),
    (p_user_id, v_moradia_id, 'despesa', 'Luz', 13),
    (p_user_id, v_moradia_id, 'despesa', 'Água', 14),
    (p_user_id, v_moradia_id, 'despesa', 'Internet', 15);

  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Alimentação', 20)
  returning id into v_alimentacao_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_alimentacao_id, 'despesa', 'Supermercado', 21),
    (p_user_id, v_alimentacao_id, 'despesa', 'Restaurantes / Delivery', 22);

  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Transporte', 30)
  returning id into v_transporte_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_transporte_id, 'despesa', 'Combustível', 31),
    (p_user_id, v_transporte_id, 'despesa', 'Transporte / Apps', 32),
    (p_user_id, v_transporte_id, 'despesa', 'Manutenção / Seguro', 33);

  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Saúde', 40)
  returning id into v_saude_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_saude_id, 'despesa', 'Plano de saúde', 41),
    (p_user_id, v_saude_id, 'despesa', 'Farmácia', 42);

  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Educação', 50)
  returning id into v_educacao_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_educacao_id, 'despesa', 'Faculdade / Cursos', 51);

  insert into public.budget_categories (user_id, section, name, sort_order)
  values (p_user_id, 'despesa', 'Assinaturas & Lazer', 60)
  returning id into v_assinaturas_id;

  insert into public.budget_categories (user_id, parent_id, section, name, sort_order) values
    (p_user_id, v_assinaturas_id, 'despesa', 'Celular', 61),
    (p_user_id, v_assinaturas_id, 'despesa', 'Streaming / Apps', 62),
    (p_user_id, v_assinaturas_id, 'despesa', 'Lazer', 63);

  -- Linha especial do sistema para agrupar faturas de cartões cadastrados
  insert into public.budget_categories (user_id, section, name, system_key, sort_order)
  values (p_user_id, 'despesa', 'Cartões — total de faturas', 'cards_total', 70);

  -- Linha para gastos avulsos / Pix sem categoria fixa
  insert into public.budget_categories (user_id, section, name, system_key, sort_order)
  values (p_user_id, 'despesa', 'Diversos', 'misc_expense', 80);
end;
$$;

revoke all on function public.seed_monex_financial_defaults(uuid) from public, anon, authenticated;

-- =============================================================================
-- ONBOARDING AUTOMÁTICO: PERFIL NOVO COMEÇANDO ZERADO + KIT INICIAL EDITÁVEL
-- Disparado automaticamente ao criar um novo usuário em auth.users
-- =============================================================================
create or replace function public.seed_new_monex_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), '')
  )
  on conflict (id) do nothing;

  perform public.seed_monex_financial_defaults(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_finora on auth.users;
drop trigger if exists on_auth_user_created_monex on auth.users;
create trigger on_auth_user_created_monex
  after insert on auth.users
  for each row execute function public.seed_new_monex_user();

-- =============================================================================
-- RPCs DE GESTÃO DA PRÓPRIA CONTA (RESETAR DADOS FINANCEIROS / EXCLUIR CONTA)
-- =============================================================================
create or replace function public.reset_my_financial_data()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado.';
  end if;

  -- Apaga somente os dados financeiros do próprio usuário (mantém auth.users e profiles intactos)
  delete from public.transactions where user_id = v_user_id;
  delete from public.monthly_budget_estimates where user_id = v_user_id;
  delete from public.card_invoices where user_id = v_user_id;
  delete from public.credit_cards where user_id = v_user_id;
  delete from public.reserves where user_id = v_user_id;
  delete from public.recurring_rules where user_id = v_user_id;
  delete from public.accounts where user_id = v_user_id;
  delete from public.budget_categories where user_id = v_user_id;

  -- Recria carteira inicial zerada e categorias padrão
  perform public.seed_monex_financial_defaults(v_user_id);
end;
$$;

revoke all on function public.reset_my_financial_data() from public, anon;
grant execute on function public.reset_my_financial_data() to authenticated;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Usuário não autenticado.';
  end if;

  -- Remove o usuário em auth.users; todas as 9 tabelas têm ON DELETE CASCADE
  delete from auth.users where id = v_user_id;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
