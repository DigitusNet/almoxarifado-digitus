import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'DELETE, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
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

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'DELETE') return response({ error: 'Método não permitido.' }, 405);

  try {
    const { url, anonKey, serviceKey } = getConfig();
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    let id = new URL(request.url).searchParams.get('id');
    if (!id) {
      try { id = (await request.json()).id || null; } catch { /* body is optional */ }
    }
    if (!token || !id) return response({ error: 'Dados inválidos.' }, 400);
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
      return response({ error: 'Identificador de produto inválido.' }, 400);
    }

    const sessionClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user }, error: userError } = await sessionClient.auth.getUser(token);
    if (userError || !user) return response({ error: 'Sessão inválida. Entre novamente no sistema.' }, 401);

    const { data: profile, error: profileError } = await sessionClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();
    if (profileError || profile?.role !== 'admin') {
      return response({ error: 'Apenas administradores podem remover produtos.' }, 403);
    }

    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sid = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).session_id;
    if (!sid) return response({ error: 'Sessão inválida.' }, 401);
    const worker = crypto.randomUUID();
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    async function step(p_step: 'begin' | 'pause' | 'finish') {
      const { data, error } = await admin.rpc('qa_product_step', {
        p_product: id, p_actor: user!.id, p_session: sid, p_worker: worker, p_step,
      });
      if (error || !data) throw new Error('Não foi possível confirmar a operação.');
      return data;
    }
    const op = await step('begin');
    if (op.action) return response(op);
    if (op.state === 'missing') return response({ error: 'Produto não encontrado.' }, 404);
    if (op.state === 'stale') return response({ error: 'Sessão anterior à manutenção.' }, 401);
    if (op.state === 'closed') return response({ error: 'Manutenção em andamento.' }, 503);
    if (op.state !== 'image') return response({ error: 'Produto em uso ou com operação pendente.' }, 409);

    try {
      const storage = createClient(url, serviceKey, {
        global: { headers: { 'x-digitus-ticket': op.ticket } },
        auth: { persistSession: false },
      }).storage.from('product-images');
      if (op.present) {
        const { data, error } = await storage.remove([op.path]);
        if (error || !data?.some(file => file.name === op.path)) throw new Error('Remoção não confirmada.');
      }
      const { data: files, error } = await storage.list('products', { search: op.path.slice(9) });
      if (error || !files || files.some(file => 'products/' + file.name === op.path)) {
        throw new Error('Imagem ainda presente.');
      }
      const result = await step('finish');
      if (result.action !== 'deleted') throw new Error('Finalização pendente.');
      return response(result);
    } catch {
      await step('pause').catch(() => null);
      return response({ error: 'Exclusão pendente. Retome pelo mesmo produto.', operation_id: op.ticket }, 503);
    }
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Não foi possível remover o produto.';
    return response({ error: message }, 500);
  }
});
