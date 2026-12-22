const fields = {
  'serial_items': 'id,product_id,asset_tag,serial_number,mac_address,customer_name,status,installed_at,created_at',
  'products': 'id,name',
  'client_loans': 'id,serial_item_id,record_status,asset_tag_original,serial_original,mac_original,customer_name,issued_at,returned_at',
  'client_loan_events': 'id,serial_item_id,client_loan_id,event_type,created_at,customer_name',
  'serial_movements': 'id,serial_item_id,action,previous_status,new_status,pending_id,customer_name,created_at,work_order,note',
  'technician_pending_items': 'serial_item_id,pending_id',
  'technician_pendencies': 'id,movement_id,product_id,resolution,installation_customer,installed_at,technician_name,withdrawn_at,quantity',
  'technician_pending_events': 'id,pending_id,event_type,created_at,customer_name,work_order,note',
  'movements': 'id,product_id,movement_type,quantity,created_at,work_order,stock_impact'
};
export const labels = {
  candidate: 'Candidato à regularização', incomplete: 'Histórico incompleto',
  insufficient: 'Evidência insuficiente', inconsistent: 'Status inconsistente',
  review: 'Revisão manual obrigatória', linked: 'Já possui comodato'
};

const clean = value => String(value ?? '').trim();
const key = value => clean(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
const byTime = (a,b) => Date.parse(a.created_at) - Date.parse(b.created_at);
function group(rows, field) {
  const map = new Map();
  for (const row of rows) {
    if (!row[field]) continue;
    if (!map.has(row[field])) map.set(row[field], []);
    map.get(row[field]).push(row);
  }
  return id => map.get(id) || [];
}

export function classifyInstalled(db) {
  const index = rows => new Map(rows.map(r => [r.id,r]));
  const products = index(db.products), moves = index(db.movements);
  const pending = index(db.technician_pendencies), loans = index(db.client_loans);
  const direct = group(db.client_loans,'serial_item_id');
  const events = group(db.client_loan_events,'serial_item_id');
  const loanEvents = group(db.client_loan_events,'client_loan_id');
  const history = group(db.serial_movements,'serial_item_id');
  const items = group(db.technician_pending_items,'serial_item_id');
  const sizes = group(db.technician_pending_items,'pending_id');
  const actions = group(db.technician_pending_events,'pending_id');
  const identifiers = new Set();
  for (const l of loans.values()) {
    for (const [i,v] of [l.asset_tag_original,l.serial_original,l.mac_original].entries()) {
      if (key(v)) identifiers.add(i + ':' + key(v));
    }
  }
  const result = [];
  for (const unit of db.serial_items) {
    const id = unit.id, tag = clean(unit.asset_tag);
    const lab = tag === '007293' || id === '146c7bfb-8940-4151-bf3b-cb98fe67d940';
    if (!lab && unit.status !== 'instalado_cliente') continue;
    const related = index(direct(id));
    for (const e of events(id)) {
      if (loans.has(e.client_loan_id)) related.set(e.client_loan_id, loans.get(e.client_loan_id));
    }
    const linked = related.size > 0 || events(id).length > 0;
    const records = [...related.values()];
    const timeline = [...history(id)].sort(byTime);
    const last = timeline.at(-1);
    const cases = items(id).map(({pending_id}) => {
      const p = pending.get(pending_id);
      return { id:pending_id, p, move:moves.get(p?.movement_id), log:actions(pending_id) };
    });
    const info = cases.find(c => c.id === last?.pending_id);
    const p = info?.p, move = info?.move;
    const withdrawal = move?.movement_type === 'saida' && move.product_id === unit.product_id &&
      info.log.some(e => e.event_type === 'retirada') &&
      timeline.some(m => m.pending_id === p.id && m.action === 'transferencia' && m.new_status === 'com_colaborador');
    const use = info?.log.find(e => e.event_type === 'utilizacao');
    const installed = last?.action === 'instalacao' && last.new_status === 'instalado_cliente';
    const same = installed && clean(last.customer_name) === clean(unit.customer_name);
    const confirmedDate = same && Date.parse(unit.installed_at) === Date.parse(last.created_at)
      && Date.parse(p?.installed_at) === Date.parse(last.created_at);
    const similar = [unit.asset_tag,unit.serial_number,unit.mac_address].some((v,i) =>
      key(v) && identifiers.has(i + ':' + key(v)));
    const evidence = [
      withdrawal && 'Retirada registrada', p && 'Pendência vinculada', installed && 'Instalação registrada',
      p?.resolution === 'utilizado' && use && 'Pendência utilizada', same && 'Cliente coincide'
    ].filter(Boolean);
    let type, reason;
    if (linked) {
      type = 'linked';
      reason = records.length ? 'Vínculo comprovado por ID: ' + records.map(l => l.record_status).join(', ') : 'Evento de comodato vinculado à unidade.';
    } else if (lab || tag === '003685') {
      type = 'review';
      reason = lab ? 'Caso de oficina, fora da regularização comum.' : 'Grafias diferentes do nome na instalação e na reinstalação. Conferir identidade.';
    } else if (timeline.length>1 && byTime(timeline.at(-2),last)===0) {
      type = 'review';
      reason = 'Últimas movimentações com horário idêntico. Confirmar a sequência na documentação.';
    } else if (tag === '007077' || (last && last.new_status !== unit.status)) {
      type = 'inconsistent';
      reason = 'Divergência cronológica entre movimentações e situação atual. Conferir posse física e horários.';
    } else if (!clean(unit.customer_name)) {
      type = 'review';
      reason = 'Sem cliente informado. Confirmar identidade antes da análise.';
    } else if (tag === '006574' || (move && move.product_id !== unit.product_id)) {
      type = 'incomplete';
      reason = 'Divergência de produto na retirada. Conferir o cadastro e a saída original.';
    } else if (similar || (installed && !same) || cases.some(c => c.p?.resolution === 'aberta')) {
      type = 'review';
      reason = similar ? 'Identificador semelhante em outro comodato. Não comprova vínculo.' : 'Cliente divergente ou pendência ainda aberta.';
    } else if (evidence.length === 5 && confirmedDate && sizes(p.id).length === 1 &&
      p.product_id === unit.product_id && Number(p.quantity) === 1 && products.has(unit.product_id) &&
      clean(p.installation_customer) === clean(unit.customer_name) && clean(use.customer_name) === clean(unit.customer_name) &&
      clean(p.technician_name) && Number(move.quantity) === 1 &&
      Date.parse(move.created_at) <= Date.parse(last.created_at) &&
      timeline.some(m => m.pending_id === p.id && m.action === 'transferencia' &&
        m.new_status === 'com_colaborador' && Date.parse(m.created_at) <= Date.parse(last.created_at))) {
      type = 'candidate';
      reason = 'Retirada e instalação individuais consistentes. Conferir documentação antes de aprovar.';
    } else if (cases.length || last?.previous_status === 'com_colaborador' || last?.pending_id) {
      type = 'incomplete';
      reason = 'Não foi possível comprovar toda a sequência da retirada à instalação.';
    } else {
      type = 'insufficient';
      reason = 'Sem comprovação de retirada individual e instalação pelo fluxo técnico.';
    }
    result.push({unit, lab, linked, records, timeline, cases, evidence, type, reason,
      product:products.get(unit.product_id)?.name || 'Produto não localizado',
      date:confirmedDate && type === 'candidate' ? last.created_at : null,
      events:[...index([...events(id), ...records.flatMap(l => loanEvents(l.id))]).values()]});
  }
  return result.sort((a,b) => Number(a.linked)-Number(b.linked) || clean(a.unit.asset_tag).localeCompare(clean(b.unit.asset_tag),'pt-BR',{numeric:true}));
}

// Plano somente em memória. Nenhum cliente de banco ou executor de gravação.
export function previewBatch(selection, freshRows) {
  const current = new Map(freshRows.map(row => [row.unit.id,row]));
  const seen = new Set();
  return selection.map(previous => {
    const id = previous.unit.id, row = current.get(id);
    const blocked = reason => ({id, reason, draft:null});
    if (seen.has(id)) return blocked('Unidade repetida');
    seen.add(id);
    if (!row || row.type !== 'candidate' || row.lab || row.linked || previous.type !== 'candidate')
      return blocked(row?.reason || 'Unidade indisponível');
    const u = row.unit, last = row.timeline.at(-1);
    if (!row.date || !last?.id || !last.pending_id || !clean(u.customer_name) ||
        previous.date !== row.date || previous.timeline.at(-1)?.id !== last.id ||
        ['product_id','customer_name','topsapp_code','asset_tag','mac_address','serial_number'].some(k => previous.unit[k] !== u[k]))
      return blocked('Dados alterados ou incompletos. Atualize a lista e confira novamente.');
    const operation = 'legado:' + id + ':' + last.id;
    return {id, reason:'Prévia válida • sem gravação', draft:{
      operation, serial_item_id:id, customer_name:u.customer_name, installed_at:row.date,
      topsapp_code:clean(u.topsapp_code) || null,
      origin:{kind:'regularizacao_legado', movement:last.id, pending:last.pending_id},
      history:{operation, serial_item_id:id, customer_name:u.customer_name, installed_at:row.date}
    }};
  });
}

async function loadReview(read) {
  const db = {};
  await Promise.all(Object.entries(fields).map(async ([table,columns]) => {
    const order = table === 'technician_pending_items' ? ['pending_id','serial_item_id'] : ['id'];
    const fetchColumns = names => read(table, order.map(column => ({column,ascending:true})), names,
      query => table === 'serial_items' ? query.or('status.eq.instalado_cliente,asset_tag.eq.007293,id.eq.146c7bfb-8940-4151-bf3b-cb98fe67d940') : query);
    let result = await fetchColumns(table === 'serial_items' ? columns + ',topsapp_code' : columns);
    if (table === 'serial_items' && result.error?.code === '42703' && result.error.message.includes('topsapp_code')) {
      result = await fetchColumns(columns);
    }
    if (result.error) throw result.error;
    db[table] = result.data;
  }));
  return classifyInstalled(db);
}

const analysis = r => r.lab ? 'Decisão administrativa' : r.linked ? 'Vínculo existente' : r.type === 'candidate' ? 'A conferir' : 'Em revisão';
const stamp = v => v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString('pt-BR') : 'Sem data confirmada';
const searchKey = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

export function openReview(dialog, read, admin, esc, save, reload) {
  if (!admin() || dialog.open) return;
  const panel = dialog.querySelector('section');
  const session = Symbol();
  dialog.session = session;
  const valid = () => dialog.open && dialog.session === session && admin();
  dialog.onclose = () => { if (!dialog.open) panel.replaceChildren(); };
  dialog.showModal();
  const pageSize = 20;
  let rows, page = 0;
  const selected = new Map();
  const find = selector => panel.querySelector(selector);
  const options = entries => entries.map(([value,title]) => `<option value="${esc(value)}">${esc(title)}</option>`).join('');
  async function refresh() {
    selected.clear();
    panel.innerHTML = '<p role="status">Conferindo unidades, vínculos e históricos…</p>';
    try {
      rows = await loadReview(read);
      if (!valid()) return;
      page = 0;
      const missing = rows.filter(r => !r.linked && !r.lab);
      const candidates = missing.filter(r => r.type === 'candidate').length;
      const metrics = [['Sem comodato',missing.length],['Candidatos',candidates],['Aguardando revisão',missing.length-candidates],['Já regularizados¹',rows.filter(r=>r.linked).length]];
      const products = [...new Map(rows.map(r=>[r.unit.product_id,r.product])).entries()].sort((a,b)=>a[1].localeCompare(b[1]));
      panel.innerHTML = `<div class="reg-summary">${metrics.map(([title,n])=>`<div>${title}<strong>${n}</strong></div>`).join('')}</div>
        <p>¹ Vínculo ou evento existente, inclusive encerrados. Não implica aprovação. O caso da oficina fica separado.</p>
        <div class="reg-filters"><label>Pesquisar<input type="search" placeholder="Patrimônio, serial, MAC…"></label>
        <label>Classificação<select name="kind"><option value="missing">Sem comodato</option><option value="">Todas</option>${options(Object.entries(labels))}</select></label>
        <label>Produto<select name="product"><option value="">Todos</option>${options(products)}</select></label>
        <label>Cliente<input name="customer" placeholder="Nome do cliente"></label>
        <button type="button" class="secondary-button" data-refresh>Atualizar</button></div>
        <div class="reg-actions"><button data-preview disabled>Prévia da seleção (0)</button>
        <button data-clear>Limpar seleção</button><span>Seleção temporária, inclusive entre páginas. Atualizar limpa a seleção.</span></div>
        <div data-results aria-live="polite"></div>`;
      find('[data-clear]').onclick = () => { selected.clear(); render(); };
      find('[data-preview]').onclick = () => preview([...selected.values()]);
      find('[data-refresh]').onclick = refresh;
      find('.reg-filters').oninput = () => { page=0; render(); };
      render();
    } catch {
      if (!valid()) return;
      panel.innerHTML = '<p role="alert">Não foi possível conferir todo o histórico. Nenhuma sugestão foi liberada.</p><button type="button">Tentar novamente</button>';
      find('button').onclick = refresh;
    }
  }
  function render() {
    const kind=find('[name=kind]').value, product=find('[name=product]').value;
    const query=searchKey(find('input').value), customer=searchKey(find('[name=customer]').value);
    const filtered=rows.filter(r => {
      const u=r.unit;
      return (kind==='missing' ? !r.linked && !r.lab : !kind || r.type===kind)
        && (!product || u.product_id===product) && searchKey(u.customer_name).includes(customer)
        && searchKey([u.asset_tag,u.serial_number,u.mac_address,r.product,u.customer_name,u.topsapp_code].join(' ')).includes(query);
    });
    const lab=rows.find(r=>r.unit.id==='146c7bfb-8940-4151-bf3b-cb98fe67d940') || rows.find(r=>r.lab), start=page*pageSize;
    const labText=lab?.records.some(l=>l.record_status==='ativo') ? 'Comodato ativo' : lab?.records.some(l=>l.record_status==='encerrado') ? 'Comodato encerrado' : 'Conferir vínculo';
    find('[data-results]').innerHTML = `${lab ? `<div class="reg-notice">007293 · ${labText} · ${esc(lab.unit.status)}. Conferir devolução definitiva ou manutenção temporária com a administração. Fora da regularização comum. <button data-id="${esc(lab.unit.id)}">Ver histórico</button></div>` : ''}
      <div class="reg-table"><table><thead><tr><th>Patrimônio / Produto</th><th>Serial / MAC</th><th>Cliente / Situação</th><th>Evidências</th><th>Classificação / Análise</th><th>Consulta</th></tr></thead>
      <tbody>${filtered.slice(start,start+pageSize).map(r=>{
        const u=r.unit;
        return `<tr><td><b>${esc(u.asset_tag||'—')}</b><br>${esc(r.product)}</td><td>${esc(u.serial_number||'—')}<br>${esc(u.mac_address||'—')}</td>
        <td>${esc(u.customer_name||'—')}<br>${esc(u.status)}</td><td>${esc(r.linked ? r.reason : r.evidence.join(' · ') || r.reason)}</td>
        <td><b>${labels[r.type]}</b><br>${analysis(r)}</td><td>${r.type==='candidate' ? `<input type="checkbox" aria-label="Selecionar ${esc(u.asset_tag||u.id)}" data-pick="${esc(u.id)}" ${selected.has(u.id)?'checked':''}>` : ''}<button data-id="${esc(u.id)}">VER</button></td></tr>`;
      }).join('')}</tbody></table></div>
      <footer>${filtered.length ? `${start+1}–${Math.min(start+pageSize,filtered.length)} de ${filtered.length}` : 'Nenhum equipamento encontrado.'}
      <button data-prev ${page?'':'disabled'}>Anterior</button><button data-next ${start+pageSize>=filtered.length?'disabled':''}>Próxima</button></footer>`;
    function counter() {
      find('[data-preview]').disabled = !selected.size;
      find('[data-preview]').textContent = 'Prévia da seleção (' + selected.size + ')';
    }
    counter();
    find('[data-results]').onchange = e => {
      const row = rows.find(r => r.unit.id === e.target.dataset.pick);
      if (row?.type !== 'candidate') return;
      if (e.target.checked) selected.set(row.unit.id,row);
      else selected.delete(row.unit.id);
      counter();
    };
    find('[data-prev]').onclick=()=>{page--;render();};
    find('[data-next]').onclick=()=>{page++;render();};
    find('[data-results]').onclick=e=>{
      const row=rows.find(r=>r.unit.id===e.target.dataset.id);
      if (row && valid()) details(row);
    };
  }

  async function preview(selection) {
    if (!valid() || !selection.length) return;
    const view = document.createElement('div');
    view.className='reg-detail';
    view.innerHTML='<button>← Voltar</button><h3>Prévia individualizada</h3><div role="status">Revalidando os vínculos e a instalação de cada unidade…</div>';
    show(view);
    const output = view.querySelector('[role=status]');
    try {
      const results=previewBatch(selection,await loadReview(read));
      if (!valid() || !view.isConnected) return;
      output.innerHTML=results.map(({id,reason,draft},i)=>{
        const {unit,product}=selection[i];
        return `<article><b>${esc(product)} · ${esc(unit.asset_tag||id)}</b>
          <p>${esc(reason)}</p>${draft ? `<p>${esc(draft.customer_name)} · TopSapp: ${esc(draft.topsapp_code||'Não confirmado')} · Instalação: ${stamp(draft.installed_at)}</p>
          <small>Serial: ${esc(unit.serial_number||'—')} · MAC: ${esc(unit.mac_address||'—')} · Origem: legado · Unidade: ${esc(id)} · Instalação: ${esc(draft.origin.movement)}</small>
          <label>Código TopSapp confirmado <input type="text" required value="${esc(draft.topsapp_code||'')}" ${draft.topsapp_code?'readonly':''}></label>
          <label><input type="checkbox"> Conferi cliente, instalação e código na documentação</label>
          <strong data-result></strong>` : ''}</article>`;
      }).join('') + '<p>Cada confirmação cria um comodato independente. Somente os itens marcados serão enviados.</p><button data-submit disabled>Regularizar selecionados</button> <span data-count></span>';
      const submit=output.querySelector('[data-submit]');
      const items=results.flatMap(({draft,id},i)=>{
        if (!draft) return [];
        const article=output.querySelectorAll('article')[i];
        return [{draft,id,unit:selection[i].unit,operation:crypto.randomUUID(),
          check:article.querySelector('[type=checkbox]'),code:article.querySelector('[type=text]'),
          status:article.querySelector('[data-result]')}];
      });
      let running=false;
      const pending=()=>items.filter(item=>!item.done && item.check.checked);
      const count=()=>{
        submit.disabled=running || !pending().length;
        output.querySelector('[data-count]').textContent=items.filter(x=>x.done).length+' concluído(s) · '+pending().length+' selecionado(s)';
      };
      output.onchange=count;
      count();
      submit.onclick=async()=>{
        if (running || !valid()) return;
        const batch=pending();
        if (!batch.length) return;
        for(const item of batch) {
          if(!clean(item.code.value)) {
            item.status.textContent='Informe o código TopSapp confirmado.';
            item.code.focus();
            return;
          }
        }
        if (!confirm('Confirmar a regularização de '+batch.length+' equipamento(s), um comodato por unidade?')) return;
        running=true;
        count();
        view.querySelector('button').disabled=true;
        for(const item of items) item.check.disabled=item.code.disabled=true;
        for(const item of batch) {
          if (!valid() || !view.isConnected) break;
          const {draft,unit,status}=item;
          status.textContent='Processando…';
          try {
            const {data,error}=await save({
              p_operation:item.operation,p_unit:item.id,p_product:unit.product_id,p_install:draft.origin.movement,
              p_pending:draft.origin.pending,p_customer:draft.customer_name,p_code:clean(item.code.value),
              p_date:draft.installed_at,p_asset:unit.asset_tag??null,p_serial:unit.serial_number??null,p_mac:unit.mac_address??null
            });
            if(error || !data) throw error;
            item.done=true;
            item.check.checked=false;
            selected.delete(item.id);
            status.textContent='Concluído · Comodato '+data;
          } catch(error) {
            status.textContent=error?.code==='P0001' ? error.message : 'Não confirmado. Confira o histórico antes de tentar novamente.';
          }
        }
        running=false;
        for(const item of items) item.check.disabled=item.code.disabled=Boolean(item.done);
        count();
        view.querySelector('button').disabled=false;
        if(items.some(x=>x.done)){
          view.querySelector('button').onclick=refresh;
          try { await reload(); } catch { output.querySelector('[data-count]').textContent+=' · Atualize a lista de comodatos.'; }
        }
      };
    } catch {
      if (valid()) output.textContent='Falha na revalidação. Volte à lista e tente novamente. Nada foi gravado.';
    }
  }
  function details(r) {
    const u=r.unit, history=[];
    const add=(time,...parts)=>history.push({time, text:parts.filter(Boolean).join(' · ')});
    for(const m of r.timeline) add(m.created_at,m.action,m.previous_status,'→ '+m.new_status,m.customer_name,m.work_order,m.note,m.id);
    for(const {id,p,move,log} of r.cases) {
      add(p?.withdrawn_at,'Pendência '+id,p?.technician_name,p?.resolution,p?.installation_customer);
      if(move) add(move.created_at,move.movement_type,move.id,move.work_order,'Quantidade: '+move.quantity,'Impacto: '+move.stock_impact);
      for(const e of log) add(e.created_at,e.event_type,id,e.customer_name,e.work_order,e.note);
    }
    for(const l of r.records) add(l.issued_at,'Comodato '+l.id,l.record_status,l.customer_name,l.returned_at && 'Devolução: '+stamp(l.returned_at));
    for(const e of r.events) add(e.created_at,'Comodato '+e.client_loan_id,e.event_type,e.customer_name,e.id);
    const lastInstall=r.timeline.filter(m=>m.action==='instalacao').at(-1);
    const detail=document.createElement('div');
    detail.className='reg-detail';
    detail.innerHTML=`<button data-back>← Voltar à lista</button>
      <h3>${r.type==='candidate'?'Prévia do comodato':'Consulta individual'} · ${esc(r.product)}</h3>
      <b>${labels[r.type]} · ${analysis(r)}</b><p>${esc(r.reason)}</p>
      ${r.lab?'<p class="reg-notice">Oficina: conferir devolução definitiva ou manutenção temporária. Não regularizar por este fluxo.</p>':''}
      <dl>${[['Unidade',u.id],['Patrimônio',u.asset_tag],['Serial',u.serial_number],['MAC',u.mac_address],['Situação',u.status],
        ['Cliente atual',u.customer_name],['Cliente na instalação',lastInstall?.customer_name],['TopSapp',u.topsapp_code||'Conferir código oficial'],
        ['Instalação comprovada',r.date?stamp(r.date):'Conferência necessária'],['Evidências',r.evidence.join(' · ')]]
        .map(([k,v])=>`<dt>${k}</dt><dd>${esc(v||'—')}</dd>`).join('')}</dl>
      <h3>Histórico da unidade</h3><ol>${history.sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)).map(h=>`<li><b>${stamp(h.time)}</b> · ${esc(h.text)}</li>`).join('')||'<li>Sem eventos disponíveis.</li>'}</ol>
      `;
    if (r.type==='candidate') {
      const button=document.createElement('button');
      button.textContent='Conferir prévia individual';
      button.onclick=()=>preview([r]);
      detail.append(button);
    }
    show(detail);
  }
  function show(detail) {
    const saved=dialog.scrollTop;
    const visible=[...panel.children].filter(child=>!child.hidden);
    for(const child of visible) child.hidden=true;
    panel.append(detail);
    detail.querySelector('button').onclick=()=>{
      detail.remove();
      for(const child of visible) child.hidden=false;
      dialog.scrollTop=saved;
    };
    dialog.scrollTop=0;
    detail.querySelector('button').focus();
  }
  refresh();
}
