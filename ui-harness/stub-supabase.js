// Supabase FALSO para verificação visual. Dados inventados; nenhuma rede.
// Toda tentativa de escrita é registrada em window.__writes e NÃO altera nada.
import { fixtures } from './fixtures.js';

const params = new URLSearchParams(location.search);
const role = params.get('role') || 'admin';
const delay = Number(params.get('delay') || 0);
window.__writes = window.__writes || [];
const later = value => (delay ? new Promise(r => setTimeout(() => r(value), delay)) : Promise.resolve(value));
const record = (kind, target, args) => window.__writes.push({ kind, target, args });

class Query {
  constructor(table) { this.table = table; this.rows = (fixtures[table] || []).slice(); this.head = false; this.count = false; this.one = false; this.write = null; }
  select(_cols, opts = {}) { this.count = !!opts.count; this.head = !!opts.head; return this; }
  eq(col, val) { this.rows = this.rows.filter(r => r[col] === val); return this; }
  neq(col, val) { this.rows = this.rows.filter(r => r[col] !== val); return this; }
  in(col, vals) { this.rows = this.rows.filter(r => vals.includes(r[col])); return this; }
  is(col, val) { this.rows = this.rows.filter(r => (val === null ? r[col] == null : r[col] === val)); return this; }
  not(col, op, val) { if (op === 'is' && val === null) this.rows = this.rows.filter(r => r[col] != null); return this; }
  order() { return this; } or() { return this; } ilike() { return this; } like() { return this; }
  gte() { return this; } lte() { return this; } gt() { return this; } lt() { return this; }
  contains() { return this; } match() { return this; } abortSignal() { return this; }
  limit(n) { this.rows = this.rows.slice(0, n); return this; }
  range(from, to) { this.rows = this.rows.slice(from, to + 1); return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  insert(v) { record('insert', this.table, v); this.write = 'insert'; return this; }
  update(v) { record('update', this.table, v); this.write = 'update'; return this; }
  delete() { record('delete', this.table, null); this.write = 'delete'; return this; }
  upsert(v) { record('upsert', this.table, v); this.write = 'upsert'; return this; }
  then(resolve, reject) {
    let result;
    if (this.write) result = { data: null, error: null };
    else if (this.head) result = { data: null, error: null, count: this.rows.length };
    else if (this.one) result = { data: this.rows[0] ?? null, error: null };
    else result = { data: this.rows, error: null, count: this.rows.length };
    return later(result).then(resolve, reject);
  }
}

export function createClient() {
  const session = { access_token: 'stub', refresh_token: 'stub', user: { id: 'u-' + role, email: role + '@teste.invalid' } };
  return {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { session }, error: null }),
      updateUser: async () => ({ data: {}, error: null }),
      resetPasswordForEmail: async () => ({ data: {}, error: null }),
      exchangeCodeForSession: async () => ({ data: { session }, error: null }),
      setSession: async () => ({ data: { session }, error: null }),
      verifyOtp: async () => ({ data: { session }, error: null }),
    },
    from: table => new Query(table),
    rpc: (name, args) => { record('rpc', name, args); const fail = window.__rpcFail && window.__rpcFail(name, args); return later({ data: null, error: fail ? { message: String(fail) } : null }); },
    functions: {
      invoke: async (name, opts = {}) => {
        if ((opts.method || 'POST') !== 'GET') record('function', name, opts.body);
        return later({ data: name === 'admin-users' ? { users: fixtures.users } : null, error: null });
      },
    },
    storage: {
      from: () => ({
        getPublicUrl: () => ({ data: { publicUrl: '' } }),
        upload: async (p) => { record('storage', 'upload', p); return { data: {}, error: null }; },
        remove: async (p) => { record('storage', 'remove', p); return { data: {}, error: null }; },
        createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }),
      }),
    },
  };
}
