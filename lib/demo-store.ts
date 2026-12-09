import {
  DEMO_USER_EMAIL,
  DEMO_USER_ID,
  DemoDatabase,
  gerarBancoDemoInicial,
} from './demo-seed'

const DEMO_MODE_KEY = 'monex_demo_mode_active'
const DEMO_DB_KEY = 'monex_demo_db_v1'

type TableName = keyof DemoDatabase
type RowRecord = Record<string, unknown>

const authListeners = new Set<(event: string, session: DemoSession | null) => void>()

interface DemoSession {
  user: {
    id: string
    email: string
    user_metadata: Record<string, unknown>
  }
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function isDemoMode(): boolean {
  const storage = getStorage()
  if (!storage) return false
  return storage.getItem(DEMO_MODE_KEY) === '1'
}

function loadDemoDb(): DemoDatabase {
  const storage = getStorage()
  if (storage) {
    const raw = storage.getItem(DEMO_DB_KEY)
    if (raw) {
      try {
        return JSON.parse(raw) as DemoDatabase
      } catch {
        // se JSON estiver inválido, regenera abaixo
      }
    }
  }
  const fresh = gerarBancoDemoInicial()
  saveDemoDb(fresh)
  return fresh
}

function saveDemoDb(db: DemoDatabase): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(DEMO_DB_KEY, JSON.stringify(db))
  } catch {
    // ignora erro de cota em contextos restritos
  }
}

function buildDemoSession(): DemoSession {
  const db = loadDemoDb()
  const perfil = db.profiles[0]
  return {
    user: {
      id: DEMO_USER_ID,
      email: DEMO_USER_EMAIL,
      user_metadata: {
        full_name: perfil?.full_name ?? 'Lucas Almeida',
        preferred_currency: perfil?.preferred_currency ?? 'BRL',
      },
    },
  }
}

export function enableDemoMode(): void {
  const storage = getStorage()
  if (!storage) return
  storage.setItem(DEMO_MODE_KEY, '1')
  const fresh = gerarBancoDemoInicial()
  saveDemoDb(fresh)
  const session = buildDemoSession()
  authListeners.forEach((cb) => cb('SIGNED_IN', session))
}

export function resetDemoData(): void {
  const fresh = gerarBancoDemoInicial()
  saveDemoDb(fresh)
}

export function disableDemoMode(): void {
  const storage = getStorage()
  if (storage) {
    storage.removeItem(DEMO_MODE_KEY)
    storage.removeItem(DEMO_DB_KEY)
  }
  authListeners.forEach((cb) => cb('SIGNED_OUT', null))
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `demo-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

function applyRowDefaults(table: TableName, raw: RowRecord): RowRecord {
  const now = new Date().toISOString()
  const row: RowRecord = { ...raw }

  if (!row.id) {
    row.id = table === 'profiles' ? DEMO_USER_ID : generateUuid()
  }
  if (table !== 'profiles' && !row.user_id) {
    row.user_id = DEMO_USER_ID
  }
  if (!row.created_at) {
    row.created_at = now
  }

  if (table === 'accounts') {
    row.description = row.description ?? null
    row.initial_balance = Number(row.initial_balance ?? 0)
    row.include_in_total = row.include_in_total ?? true
    row.is_archived = row.is_archived ?? false
  } else if (table === 'credit_cards') {
    row.credit_limit = Number(row.credit_limit ?? 0)
    row.is_archived = row.is_archived ?? false
  } else if (table === 'card_invoices') {
    row.paid_amount = Number(row.paid_amount ?? 0)
    row.paid_at = row.paid_at ?? null
    row.paid_from_account_id = row.paid_from_account_id ?? null
  } else if (table === 'budget_categories') {
    row.parent_id = row.parent_id ?? null
    row.system_key = row.system_key ?? null
    row.sort_order = Number(row.sort_order ?? 100)
    row.is_archived = row.is_archived ?? false
  } else if (table === 'reserves') {
    row.target_amount = row.target_amount ?? null
    row.linked_account_id = row.linked_account_id ?? null
    row.is_archived = row.is_archived ?? false
  } else if (table === 'recurring_rules') {
    row.category_id = row.category_id ?? null
    row.account_id = row.account_id ?? null
    row.is_fixed = row.is_fixed ?? true
    row.total_occurrences = row.total_occurrences ?? null
    row.end_date = row.end_date ?? null
    row.is_active = row.is_active ?? true
  } else if (table === 'transactions') {
    row.amount = Number(row.amount ?? 0)
    row.paid_date = row.paid_date ?? null
    row.payment_method = row.payment_method ?? null
    row.account_id = row.account_id ?? null
    row.destination_account_id = row.destination_account_id ?? null
    row.card_id = row.card_id ?? null
    row.invoice_id = row.invoice_id ?? null
    row.category_id = row.category_id ?? null
    row.reserve_id = row.reserve_id ?? null
    row.destination_reserve_id = row.destination_reserve_id ?? null
    row.recurring_rule_id = row.recurring_rule_id ?? null
    row.installment_group_id = row.installment_group_id ?? null
    row.installment_number = row.installment_number ?? null
    row.installment_total = row.installment_total ?? null
    row.third_party_amount = Number(row.third_party_amount ?? 0)
    row.third_party_name = row.third_party_name ?? null
    row.provision_amount = Number(row.provision_amount ?? 0)
    row.provision_source_type = row.provision_source_type ?? null
    row.provision_source_name = row.provision_source_name ?? null
    row.related_transaction_id = row.related_transaction_id ?? null
    row.show_in_planning = row.show_in_planning ?? false
    row.notes = row.notes ?? null
  } else if (table === 'profiles') {
    row.full_name = row.full_name ?? null
    row.phone = row.phone ?? null
    row.birth_date = row.birth_date ?? null
    row.address = row.address ?? null
    row.city = row.city ?? null
    row.state = row.state ?? null
    row.preferred_currency = row.preferred_currency ?? 'BRL'
    row.updated_at = row.updated_at ?? now
  }

  return row
}

type FilterFn = (row: RowRecord) => boolean

interface QueryResult {
  data: unknown
  error: { message: string } | null
  count?: number | null
}

class DemoQueryBuilder implements PromiseLike<QueryResult> {
  private table: TableName
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  private payload: RowRecord | RowRecord[] | null = null
  private onConflictCols: string[] = []
  private filters: FilterFn[] = []
  private orders: Array<{ col: string; ascending: boolean }> = []
  private limitCount: number | null = null
  private rangeSlice: { from: number; to: number } | null = null
  private returnSingle: 'single' | 'maybeSingle' | null = null
  private selectOpts: { count?: string; head?: boolean } = {}
  private selectColumns = '*'

  constructor(table: TableName) {
    this.table = table
  }

  select(columns = '*', opts?: { count?: string; head?: boolean }) {
    this.selectColumns = columns
    if (opts) this.selectOpts = opts
    return this
  }

  insert(values: RowRecord | RowRecord[]) {
    this.op = 'insert'
    this.payload = values
    return this
  }

  update(values: RowRecord) {
    this.op = 'update'
    this.payload = values
    return this
  }

  upsert(values: RowRecord | RowRecord[], opts?: { onConflict?: string }) {
    this.op = 'upsert'
    this.payload = values
    if (opts?.onConflict) {
      this.onConflictCols = opts.onConflict.split(',').map((c) => c.trim())
    } else {
      this.onConflictCols = ['id']
    }
    return this
  }

  delete() {
    this.op = 'delete'
    return this
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => row[col] === val)
    return this
  }

  neq(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== val)
    return this
  }

  in(col: string, vals: unknown[]) {
    this.filters.push((row) => vals.includes(row[col]))
    return this
  }

  is(col: string, val: unknown) {
    this.filters.push((row) => (val === null ? row[col] === null || row[col] === undefined : row[col] === val))
    return this
  }

  gte(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== null && row[col] !== undefined && String(row[col]) >= String(val))
    return this
  }

  lte(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== null && row[col] !== undefined && String(row[col]) <= String(val))
    return this
  }

  gt(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== null && row[col] !== undefined && String(row[col]) > String(val))
    return this
  }

  lt(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== null && row[col] !== undefined && String(row[col]) < String(val))
    return this
  }

  or(expr: string) {
    const clauses = expr.split(',').map((part) => part.trim()).filter(Boolean)
    this.filters.push((row) =>
      clauses.some((clause) => {
        const firstDot = clause.indexOf('.')
        const secondDot = clause.indexOf('.', firstDot + 1)
        if (firstDot === -1 || secondDot === -1) return false
        const col = clause.slice(0, firstDot)
        const op = clause.slice(firstDot + 1, secondDot)
        const rawVal = clause.slice(secondDot + 1)
        const rowVal = row[col]
        if (op === 'eq') return String(rowVal ?? '') === rawVal
        if (op === 'neq') return String(rowVal ?? '') !== rawVal
        if (op === 'is' && rawVal === 'null') return rowVal === null || rowVal === undefined
        return false
      })
    )
    return this
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true })
    return this
  }

  limit(n: number) {
    this.limitCount = n
    return this
  }

  range(from: number, to: number) {
    this.rangeSlice = { from, to }
    return this
  }

  single() {
    this.returnSingle = 'single'
    return this
  }

  maybeSingle() {
    this.returnSingle = 'maybeSingle'
    return this
  }

  private projectRow(row: RowRecord): RowRecord {
    if (!this.selectColumns || this.selectColumns.trim() === '*') {
      return { ...row }
    }
    const cols = this.selectColumns.split(',').map((c) => c.trim()).filter(Boolean)
    const out: RowRecord = {}
    cols.forEach((c) => {
      out[c] = row[c]
    })
    return out
  }

  private execute(): QueryResult {
    const db = loadDemoDb()
    const list = (db[this.table] as unknown as RowRecord[]) ?? []

    if (this.op === 'select') {
      let rows = list.filter((r) => this.filters.every((fn) => fn(r)))

      if (this.orders.length > 0) {
        rows = [...rows].sort((a, b) => {
          for (const ord of this.orders) {
            const va = a[ord.col]
            const vb = b[ord.col]
            if (va === vb) continue
            if (va === null || va === undefined) return ord.ascending ? 1 : -1
            if (vb === null || vb === undefined) return ord.ascending ? -1 : 1
            const cmp =
              typeof va === 'number' && typeof vb === 'number'
                ? va - vb
                : String(va).localeCompare(String(vb))
            if (cmp !== 0) return ord.ascending ? cmp : -cmp
          }
          return 0
        })
      }

      const totalCount = rows.length
      if (this.rangeSlice !== null) {
        rows = rows.slice(this.rangeSlice.from, this.rangeSlice.to + 1)
      } else if (this.limitCount !== null) {
        rows = rows.slice(0, this.limitCount)
      }

      if (this.selectOpts.head) {
        return { data: null, error: null, count: totalCount }
      }

      const projected = rows.map((r) => this.projectRow(r))

      if (this.returnSingle === 'single') {
        if (projected.length === 0) {
          return { data: null, error: { message: 'Registro não encontrado' } }
        }
        return { data: projected[0], error: null }
      }
      if (this.returnSingle === 'maybeSingle') {
        return { data: projected[0] ?? null, error: null }
      }

      return {
        data: projected,
        error: null,
        count: this.selectOpts.count === 'exact' ? totalCount : undefined,
      }
    }

    if (this.op === 'insert') {
      const items = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : []
      const inserted = items.map((item) => applyRowDefaults(this.table, item))
      ;(db[this.table] as unknown as RowRecord[]).push(...inserted)
      saveDemoDb(db)

      const projected = inserted.map((r) => this.projectRow(r))
      if (this.returnSingle) {
        return { data: projected[0] ?? null, error: null }
      }
      return { data: projected, error: null }
    }

    if (this.op === 'upsert') {
      const items = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : []
      const affected: RowRecord[] = []

      for (const item of items) {
        const idx = list.findIndex((existing) =>
          this.onConflictCols.every((col) => existing[col] === item[col])
        )
        if (idx >= 0) {
          const updated = { ...list[idx], ...item }
          list[idx] = updated
          affected.push(updated)
        } else {
          const inserted = applyRowDefaults(this.table, item)
          list.push(inserted)
          affected.push(inserted)
        }
      }

      saveDemoDb(db)
      const projected = affected.map((r) => this.projectRow(r))
      if (this.returnSingle) {
        return { data: projected[0] ?? null, error: null }
      }
      return { data: projected, error: null }
    }

    if (this.op === 'update') {
      const patch = (this.payload as RowRecord) ?? {}
      const affected: RowRecord[] = []
      for (let i = 0; i < list.length; i++) {
        if (this.filters.every((fn) => fn(list[i]))) {
          list[i] = { ...list[i], ...patch }
          affected.push(list[i])
        }
      }
      saveDemoDb(db)
      const projected = affected.map((r) => this.projectRow(r))
      if (this.returnSingle) {
        return { data: projected[0] ?? null, error: null }
      }
      return { data: projected, error: null }
    }

    // delete
    const remaining: RowRecord[] = []
    const removed: RowRecord[] = []
    for (const row of list) {
      if (this.filters.every((fn) => fn(row))) {
        removed.push(row)
      } else {
        remaining.push(row)
      }
    }
    ;(db[this.table] as unknown as RowRecord[]) = remaining
    saveDemoDb(db)
    return { data: removed, error: null }
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected)
  }
}

export const demoSupabaseClient = {
  from(table: string) {
    return new DemoQueryBuilder(table as TableName)
  },

  async rpc(fnName: string) {
    if (fnName === 'reset_my_financial_data') {
      const atual = loadDemoDb()
      const perfilAtual = atual.profiles
      const novo = gerarBancoDemoInicial()
      // No modo demo, resetar volta ao estado zerado mantendo o perfil
      novo.transactions = []
      novo.card_invoices = []
      novo.credit_cards = []
      novo.reserves = []
      novo.recurring_rules = []
      novo.monthly_budget_estimates = []
      novo.accounts = novo.accounts.filter((a) => a.account_type === 'especie').map((a) => ({
        ...a,
        initial_balance: 0,
      }))
      novo.profiles = perfilAtual
      saveDemoDb(novo)
      return { data: null, error: null }
    }
    if (fnName === 'delete_my_account') {
      disableDemoMode()
      return { data: null, error: null }
    }
    return { data: null, error: { message: `RPC "${fnName}" não suportada no modo demonstração.` } }
  },

  auth: {
    async getSession() {
      if (!isDemoMode()) {
        return { data: { session: null }, error: null }
      }
      return { data: { session: buildDemoSession() }, error: null }
    },

    onAuthStateChange(cb: (event: string, session: DemoSession | null) => void) {
      authListeners.add(cb)
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(cb)
            },
          },
        },
      }
    },

    async updateUser(attrs: { password?: string; data?: Record<string, unknown> }) {
      if (attrs.data) {
        const db = loadDemoDb()
        if (db.profiles[0]) {
          if (typeof attrs.data.full_name === 'string' || attrs.data.full_name === null) {
            db.profiles[0].full_name = attrs.data.full_name as string | null
          }
          if (typeof attrs.data.preferred_currency === 'string') {
            db.profiles[0].preferred_currency = attrs.data.preferred_currency as 'BRL' | 'USD' | 'EUR' | 'GBP'
          }
          saveDemoDb(db)
        }
      }
      return { data: { user: buildDemoSession().user }, error: null }
    },

    async signOut() {
      disableDemoMode()
      return { error: null }
    },

    async signInWithPassword() {
      return { data: { session: null }, error: { message: 'Use o login normal fora do modo demonstração.' } }
    },

    async signUp() {
      return { data: { session: null }, error: { message: 'Crie sua conta real fora do modo demonstração.' } }
    },
  },
}
