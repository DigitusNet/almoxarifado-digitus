import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const allowedRoles = new Set(['admin', 'operador', 'tecnico']);
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function error(message: string, status = 400) {
  return response({ error: message }, status);
}

function environmentKey(legacyName: string, collectionName: string) {
  const legacyKey = Deno.env.get(legacyName);
  if (legacyKey) return legacyKey;

  const rawKeys = Deno.env.get(collectionName);
  if (!rawKeys) return null;
  try {
    const keys = JSON.parse(rawKeys) as Record<string, string>;
    return keys.default || Object.values(keys)[0] || null;
  } catch {
    return null;
  }
}

function getConfig() {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = environmentKey('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
  const serviceKey = environmentKey('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
  if (!url || !anonKey || !serviceKey) throw new Error('Configuração segura do Supabase ausente.');
  return { url, anonKey, serviceKey };
}

async function requireAdmin(request: Request) {
  const { url, anonKey } = getConfig();
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw { message: 'Sessão não encontrada.', status: 401 };

  const sessionClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error: userError } = await sessionClient.auth.getUser(token);
  if (userError || !user) throw { message: 'Sessão inválida. Entre novamente no sistema.', status: 401 };

  const { data: profile, error: profileError } = await sessionClient
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (profileError || profile?.role !== 'admin') {
    throw { message: 'Apenas administradores podem gerenciar usuários.', status: 403 };
  }

  return { user, sessionClient };
}

// Recusa definitiva do Auth: houve resposta e a transação não foi confirmada.
// Falhas de rede, 502, 503 e 504 continuam sendo tratadas como incertas.
const definiteRejection = (status?: number) => [400, 404, 409, 422, 500].includes(status ?? 0);

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const { user } = await requireAdmin(request);
    const { url, serviceKey } = getConfig();
    const ticket = crypto.randomUUID();
    const admin = createClient(url, serviceKey, { global: { headers: { 'x-digitus-ticket': ticket } } });

    if (request.method === 'GET') {
      const [{ data: authData, error: authError }, { data: profiles, error: profileError }] = await Promise.all([
        admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
        admin.from('profiles').select('id, full_name, role'),
      ]);
      if (authError || profileError) throw authError || profileError;

      const profileById = new Map((profiles || []).map((profile) => [profile.id, profile]));
      return response({
        users: (authData.users || []).map((account) => ({
          id: account.id,
          email: account.email || '',
          name: profileById.get(account.id)?.full_name || '',
          role: profileById.get(account.id)?.role || 'tecnico',
          active: !account.banned_until,
        })),
      });
    }

    if (request.method !== 'POST' && request.method !== 'DELETE') return error('Método não permitido.', 405);

    // 1. Tudo o que pode ser recusado é recusado ANTES de abrir o ticket (só leituras).
    let creation: { name: string; email: string; password: string; role: string } | undefined;
    let targetId: string | undefined;
    if (request.method === 'POST') {
      let input: Record<string, unknown>;
      try { input = await request.json(); } catch { return error('Preencha todos os campos corretamente.'); }
      const { name, email, password, role } = input ?? {};
      if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !email.trim()
          || !password || typeof role !== 'string' || !allowedRoles.has(role)) {
        return error('Preencha todos os campos corretamente.');
      }
      if (typeof password !== 'string' || password.length < 8) return error('A senha precisa ter pelo menos 8 caracteres.');
      creation = { name: name.trim(), email: email.trim(), password, role };
    } else {
      let id = new URL(request.url).searchParams.get('id');
      if (!id) {
        try { id = (await request.json()).id || null; } catch { /* body is optional */ }
      }
      if (!id || typeof id !== 'string') return error('Usuário inválido.');
      if (id === user.id) return error('Você não pode remover a própria conta.');

      const { data: target, error: targetError } = await admin
        .from('profiles').select('role').eq('id', id).single();
      if (targetError || !target) return error('Usuário não encontrado.', 404);
      if (target.role === 'admin') {
        const { count, error: countError } = await admin
          .from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin');
        if (countError) return error('Não foi possível validar a operação.', 503);
        if ((count || 0) <= 1) return error('O último administrador não pode ser removido.', 409);
      }
      // Excluir quem aparece em históricos apagaria a autoria (ON DELETE SET NULL).
      const history = await admin.rpc('user_has_history_v2', { p_user: id });
      if (history.error || typeof history.data !== 'boolean') {
        return error('Não foi possível conferir o histórico do usuário. Nada foi alterado.', 503);
      }
      if (history.data) return error('Este usuário aparece no histórico e não pode ser excluído.', 409);
      targetId = id;
    }

    // 2. Trava de implantação.
    const jwt = request.headers.get('Authorization')!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sid = JSON.parse(atob(jwt.padEnd(Math.ceil(jwt.length / 4) * 4, '='))).session_id;
    if (!sid) return error('Sessão inválida.', 401);
    const gate = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const params = { p_id: ticket, p_session: sid, p_finish: false };
    const check = await gate.rpc('qa2012_edge_gate', params);
    if (check.error || check.data !== 'open') {
      return response({ error: check.data === 'stale' ? 'QA_GATE_STALE' : 'QA_GATE_CLOSED' }, check.data === 'stale' ? 401 : 503);
    }

    let subject: string | undefined = targetId;
    // Resultado incerto: o ticket fica aberto de propósito e exige conciliação.
    const pending = () => {
      console.error('ADMIN_RECONCILE', ticket, request.method, subject);
      return error('Operação requer conferência. Não repita. Ticket: ' + ticket, 503);
    };
    const finishGate = async (result: Response) => {
      try {
        const done = await gate.rpc('qa2012_edge_gate', { ...params, p_finish: true });
        return !done.error && done.data === 'finished' ? result : pending();
      } catch { return pending(); }
    };

    const removeAndVerify = async (id: string): Promise<'removed' | 'refused' | 'uncertain'> => {
      const deleted = await admin.auth.admin.deleteUser(id);
      const lookup = await admin.auth.admin.getUserById(id);
      if (deleted.error) {
        if (!definiteRejection(deleted.error.status) || lookup.error || lookup.data?.user?.id !== id) return 'uncertain';
        const kept = await admin.from('profiles').select('id').eq('id', id).maybeSingle();
        return !kept.error && kept.data?.id === id ? 'refused' : 'uncertain';
      }
      if (lookup.error?.code !== 'user_not_found' || lookup.error.status !== 404) return 'uncertain';
      const profile = await admin.from('profiles').select('id').eq('id', id).maybeSingle();
      return !profile.error && profile.data === null ? 'removed' : 'uncertain';
    };

    try {
      if (creation) {
        const { name, email, password, role } = creation;
        const { data, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
        if (createError?.code === 'email_exists' && !data?.user) return finishGate(error('E-mail já cadastrado.'));
        if (createError && !data?.user && [400, 422].includes(createError.status ?? 0)) {
          return finishGate(error('O Auth recusou o e-mail ou a senha.'));
        }
        if (createError || !data?.user?.id) return pending();
        subject = data.user.id;
        console.info('ADMIN_AUTH_CREATED', ticket, subject);

        const { data: saved, error: profileError } = await admin
          .from('profiles')
          .insert({ id: data.user.id, full_name: name, role })
          .select('id, full_name, role').single();
        if (profileError) {
          // Only compensate a definite SQL rejection, never an ambiguous transport failure.
          if (!/^(23|42)[A-Z0-9]{3}$/.test(profileError.code)) return pending();
          const existing = await admin.from('profiles').select('id').eq('id', data.user.id).maybeSingle();
          if (existing.error || existing.data !== null) return pending();
          // Conta recém-criada, sem perfil: a exclusão desfaz apenas o que esta chamada criou.
          const undo = await admin.auth.admin.deleteUser(data.user.id);
          const gone = await admin.auth.admin.getUserById(data.user.id);
          if (undo.error || gone.error?.code !== 'user_not_found' || gone.error.status !== 404) return pending();
          return finishGate(error('Perfil recusado. Criação da conta desfeita.', 409));
        }
        if (saved?.id !== subject || saved.role !== role || saved.full_name !== name) return pending();
        return finishGate(response({ id: data.user.id }, 201));
      }

      console.info('ADMIN_DELETE_STARTED', ticket, subject);
      const outcome = await removeAndVerify(targetId!);
      if (outcome === 'refused') return finishGate(error('O Auth recusou a exclusão. Nada foi alterado.', 409));
      if (outcome !== 'removed') return pending();
      return finishGate(response({ deleted: true }));
    } catch {
      return pending();
    }
  } catch (caught) {
    const known = caught as { message?: string; status?: number };
    return error(known.message || 'Não foi possível concluir a operação.', known.status || 500);
  }
});
