// pro-ui.js — comportamentos visuais do Lote 1 (avisos, confirmações, painel). Não acessa dados.
// ---------- Avisos na tela (substituem alert()) ----------
(function proToasts() {
  const MAX_VISIBLE = 4;
  const SUCCESS_MS = 5000;
  const INFO_MS = 7000;
  const ERROR_RE = /não foi possível|erro|apenas administradores|falha|selecione|preencha|inválid/i;
  const SUCCESS_RE = /sucesso|importad|salv|conclu|registrad/i;

  function container() {
    let box = document.getElementById('pro-toasts');
    if (!box) {
      box = document.createElement('div');
      box.id = 'pro-toasts';
      box.setAttribute('role', 'status');
      box.setAttribute('aria-live', 'polite');
      document.body.appendChild(box);
    }
    return box;
  }

  // Com uma janela aberta, o aviso entra dentro dela, logo acima do botão principal, sem cobrir nada.
  function place() {
    const box = document.getElementById('pro-toasts');
    if (!box) return;
    const modal = [...document.querySelectorAll('dialog:modal')].pop();
    if (!modal) {
      if (box.parentNode !== document.body) document.body.appendChild(box);
      return;
    }
    if (!box.children.length) return;
    let anchor = [...modal.querySelectorAll('button[type="submit"]')].filter(button => button.offsetParent).pop();
    while (anchor && !anchor.parentElement.matches('form, dialog')) {
      const style = getComputedStyle(anchor.parentElement);
      if (style.display !== 'flex' || style.flexDirection !== 'row') break;
      anchor = anchor.parentElement;
    }
    if (anchor) { if (box.nextElementSibling !== anchor) anchor.before(box); }
    else if (!modal.contains(box)) (modal.firstElementChild || modal).appendChild(box);
    box.scrollIntoView({ block: 'nearest' });
  }
  new MutationObserver(place).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });

  function dismiss(toast) {
    if (!toast || !toast.isConnected) return;
    clearTimeout(toast._timer);
    toast.remove();
    place();
  }

  function proToast(message, kind) {
    const text = String(message ?? '');
    const type = kind || (ERROR_RE.test(text) ? 'error' : SUCCESS_RE.test(text) ? 'success' : 'info');
    const box = container();
    const toast = document.createElement('div');
    toast.className = `pro-toast pro-toast-${type}`;
    const body = document.createElement('p');
    body.className = 'pro-toast-text';
    body.textContent = text; // nunca innerHTML
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pro-toast-close';
    close.textContent = 'Fechar';
    close.addEventListener('click', () => dismiss(toast));
    toast.append(body, close);
    box.appendChild(toast);
    place();
    while (box.children.length > MAX_VISIBLE) dismiss(box.firstElementChild);
    if (type !== 'error') toast._timer = setTimeout(() => dismiss(toast), type === 'success' ? SUCCESS_MS : INFO_MS);
  }

  window.proToast = proToast;
  window.alert = function alert(message) { proToast(String(message ?? '')); };
  container();
})();

// ---------- Confirmações na tela (substituem confirm()) ----------
(function proConfirmDialog() {
  const DANGER_RE = /definitivamente|apagar|excluir|remover|não pode ser desfeita/i;
  let dialog = null, titleEl = null, messageEl = null, okButton = null, cancelButton = null, finish = null;

  function settle(result) {
    if (!finish) return;
    const done = finish;
    finish = null;
    if (dialog.open) dialog.close();
    done(result);
  }

  function build() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'pro-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'pro-confirm-title');
    dialog.setAttribute('aria-describedby', 'pro-confirm-message');
    const card = document.createElement('div');
    card.className = 'pro-confirm-card';
    titleEl = document.createElement('h2');
    titleEl.id = 'pro-confirm-title';
    messageEl = document.createElement('p');
    messageEl.id = 'pro-confirm-message';
    messageEl.className = 'pro-confirm-message';
    const actions = document.createElement('div');
    actions.className = 'pro-confirm-actions';
    cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'pro-confirm-cancel';
    cancelButton.textContent = 'Cancelar';
    okButton = document.createElement('button');
    okButton.type = 'button';
    okButton.className = 'pro-confirm-ok';
    actions.append(cancelButton, okButton);
    card.append(titleEl, messageEl, actions);
    dialog.appendChild(card);
    document.body.appendChild(dialog);

    cancelButton.addEventListener('click', () => settle(false));
    okButton.addEventListener('click', () => settle(true));
    dialog.addEventListener('cancel', event => { event.preventDefault(); settle(false); }); // Esc
    dialog.addEventListener('click', event => { if (event.target === dialog) settle(false); }); // clique fora
    dialog.addEventListener('close', () => settle(false));
  }

  window.proConfirm = function proConfirm(message, options = {}) {
    build();
    settle(false); // se já houver uma pergunta aberta, ela é recusada
    const text = String(message ?? '');
    const danger = options.danger ?? DANGER_RE.test(text);
    titleEl.textContent = options.title || (danger ? 'Confirmar exclusão' : 'Confirmar ação');
    messageEl.textContent = text; // nunca innerHTML
    okButton.textContent = options.confirmLabel || (danger ? 'Sim, excluir' : 'Confirmar');
    okButton.classList.toggle('pro-danger', danger);
    return new Promise(resolve => {
      finish = resolve;
      dialog.showModal();
      (danger ? cancelButton : okButton).focus();
    });
  };
})();

// ---------- "Atenção hoje" no painel (só lê os contadores que já existem na tela) ----------
(function proAttention() {
  const strip = document.getElementById('pro-attention');
  if (!strip) return;

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const ITEMS = [
    { read: '[data-deadline-total="overdue"]', label: n => plural(n, 'pendência de técnico atrasada', 'pendências de técnicos atrasadas'), go: '#dashboard-loan-alert' },
    { read: '#dashboard-overdue-loan-list-count', label: n => plural(n, 'empréstimo em atraso', 'empréstimos em atraso'), go: '#dashboard-loans-card' },
    { read: '#dashboard-expiry-count', label: n => plural(n, 'material vencido', 'materiais vencidos'), go: '#dashboard-expiry-action' },
    { read: '#dashboard-minimum-count', label: n => plural(n, 'item sem estoque', 'itens sem estoque'), go: '#dashboard-minimum-card' },
    { read: '#dashboard-reorder-count', label: n => plural(n, 'item em ponto de pedido', 'itens em ponto de pedido'), go: '#dashboard-reorder-card' },
  ];
  const count = selector => {
    const text = (document.querySelector(selector)?.textContent || '').trim();
    return /^\d+$/.test(text) ? Number(text) : 0;
  };

  function render() {
    const active = ITEMS.map(item => ({ item, n: count(item.read) })).filter(entry => entry.n > 0);
    const signature = active.map(entry => `${entry.item.read}=${entry.n}`).join('|');
    if (strip.dataset.signature === signature) return;
    strip.dataset.signature = signature;
    strip.hidden = active.length === 0;
    const title = document.createElement('strong');
    title.className = 'pro-attention-title';
    title.textContent = 'Atenção hoje';
    const list = document.createElement('div');
    list.className = 'pro-attention-list';
    active.forEach(({ item, n }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pro-attention-item';
      button.textContent = item.label(n); // nunca innerHTML
      button.addEventListener('click', () => document.querySelector(item.go)?.click());
      list.appendChild(button);
    });
    strip.replaceChildren(title, list);
  }

  let timer = 0;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(render, 60); };
  const observer = new MutationObserver(schedule);
  ['#dashboard .cards', '#dashboard .dashboard-operations'].forEach(selector => {
    const target = document.querySelector(selector);
    if (target) observer.observe(target, { subtree: true, childList: true, characterData: true });
  });
  render();
})();

// ---------- Menu lateral recolhível (só aparência; a escolha fica salva neste navegador) ----------
(function proCollapse() {
  const KEY = 'pro-menu-collapsed';
  const toggle = document.getElementById('pro-collapse-toggle');
  const nav = document.getElementById('pro-nav');
  if (!toggle || !nav) return;

  nav.querySelectorAll('.nav-link').forEach(link => {
    const name = link.querySelector('span')?.textContent.trim();
    if (name) link.title = name;
  });

  function apply(collapsed) {
    document.body.classList.toggle('pro-menu-collapsed', collapsed);
    const label = collapsed ? 'Expandir menu' : 'Recolher menu';
    toggle.setAttribute('aria-pressed', String(collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.querySelector('span').textContent = label;
  }

  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (_) { /* sem armazenamento: usa o padrão */ }
  apply(saved === '1' ? true : saved === '0' ? false : window.innerWidth < 1600);

  toggle.addEventListener('click', () => {
    const next = !document.body.classList.contains('pro-menu-collapsed');
    apply(next);
    try { localStorage.setItem(KEY, next ? '1' : '0'); } catch (_) { /* preferência não salva */ }
  });
})();

// Menu "⋯" nas linhas das tabelas: o botão de apagar/remover sai da frente
// (menos clique errado) e continua sendo o MESMO botão, com a mesma função e a
// mesma confirmação. Só muda de lugar na tela; nada é gravado aqui.
(function proRowMenu() {
  const ACTIONS = '.table-actions > .danger-button, .movement-row-actions > .danger-button';
  let openMenu = null;

  function closeMenu(restoreFocus) {
    if (!openMenu) return;
    const { toggle, list } = openMenu;
    list.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus();
    openMenu = null;
  }

  function place(toggle, list) {
    list.hidden = false;
    const t = toggle.getBoundingClientRect();
    const w = list.offsetWidth, h = list.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, t.right - w));
    const below = t.bottom + 4;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, t.top - h - 4) : below;
    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
  }

  function open(toggle, list) {
    closeMenu(false);
    place(toggle, list);
    toggle.setAttribute('aria-expanded', 'true');
    openMenu = { toggle, list };
    list.querySelector('button')?.focus();
  }

  function wrap(button) {
    const host = button.parentElement;
    let menu = host.querySelector(':scope > .pro-row-menu');
    if (!menu) {
      menu = document.createElement('div');
      menu.className = 'pro-row-menu';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'pro-row-menu-toggle';
      toggle.setAttribute('aria-haspopup', 'menu');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Mais ações');
      toggle.title = 'Mais ações';
      toggle.textContent = '⋯';
      const list = document.createElement('div');
      list.className = 'pro-row-menu-list';
      list.setAttribute('role', 'menu');
      list.hidden = true;
      toggle.addEventListener('click', event => {
        event.stopPropagation();
        if (openMenu?.list === list) closeMenu(false); else open(toggle, list);
      });
      list.addEventListener('click', () => closeMenu(false));
      menu.append(toggle, list);
      host.append(menu);
    }
    button.setAttribute('role', 'menuitem');
    menu.querySelector('.pro-row-menu-list').append(button);
  }

  let queued = false;
  function sweep() {
    queued = false;
    document.querySelectorAll(ACTIONS).forEach(wrap);
    // Menu sem nenhuma ação disponível para este usuário não deve aparecer (senão abre vazio).
    document.querySelectorAll('.pro-row-menu').forEach(menu => {
      const items = [...menu.querySelectorAll('.pro-row-menu-list > button')];
      menu.hidden = !items.some(item => !item.hidden);
    });
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(sweep);
  }

  document.addEventListener('click', event => {
    if (openMenu && !openMenu.list.contains(event.target)) closeMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openMenu) { closeMenu(true); event.stopPropagation(); }
  }, true);
  window.addEventListener('resize', () => closeMenu(false));
  document.addEventListener('scroll', () => closeMenu(false), true);

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
})();

// Movimentações: em "Instalação no cliente" o campo Cliente fica dentro de "Mais detalhes", então abrimos sozinho.
(() => {
  const more = document.getElementById('movement-more');
  const type = document.getElementById('movement-type');
  if (!more || !type) return;
  type.addEventListener('change', () => { if (type.value === 'uso_os') more.open = true; });
})();

// Movimentações: duas telas (Registrar | Histórico) e filtros enxutos do histórico. Só apresentação.
(() => {
  const section = document.getElementById('movement');
  if (!section) return;
  const buttons = [...section.querySelectorAll('[data-movement-mode]')];
  const MODE_KEY = 'digitus-last-movement-mode';
  const setMode = mode => {
    section.dataset.mode = mode;
    try { sessionStorage.setItem(MODE_KEY, mode); } catch (_) { /* preferência não salva */ }
    buttons.forEach(button => {
      const on = button.dataset.movementMode === mode;
      button.setAttribute('aria-selected', String(on));
      button.classList.toggle('active', on);
    });
  };
  buttons.forEach(button => button.addEventListener('click', () => setMode(button.dataset.movementMode)));
  window.proSetMovementMode = setMode;
  document.addEventListener('click', event => { if (event.target.closest('#dashboard-exits-card')) setMode('history'); });
  let savedMode = '';
  try { savedMode = sessionStorage.getItem(MODE_KEY); } catch (_) { /* usa o padrão */ }
  setMode(savedMode === 'history' ? 'history' : 'register');

  const tools = section.querySelector('.history-tools');
  const filters = section.querySelector('.history-filters');
  const typeSelect = document.getElementById('history-type');
  const from = document.getElementById('history-from'), to = document.getElementById('history-to');
  if (!tools || !filters || !typeSelect || !from || !to) return;

  ['history-holder', 'history-from', 'history-to', 'history-order'].forEach(id => document.getElementById(id)?.closest('label')?.classList.add('history-extra'));
  tools.querySelector('.history-period-shortcuts')?.classList.add('history-extra');

  const periodLabel = document.createElement('label');
  periodLabel.className = 'history-period-select';
  periodLabel.innerHTML = 'Período <select id="history-period-quick"><option value="">Qualquer período</option><option value="today">Hoje</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="month">Este mês</option><option value="custom" hidden>Datas escolhidas</option></select>';
  typeSelect.closest('label').after(periodLabel);
  const period = periodLabel.querySelector('select');

  const more = document.createElement('button');
  more.type = 'button'; more.id = 'history-more-toggle'; more.className = 'text-button history-more-toggle';
  periodLabel.after(more);
  const holder = document.getElementById('history-holder'), order = document.getElementById('history-order');
  const paintMore = () => {
    const active = (holder?.value ? 1 : 0) + (order && order.value && order.value !== 'newest' ? 1 : 0);
    const open = tools.classList.contains('filters-open');
    more.textContent = (open ? 'Menos filtros' : 'Mais filtros') + (active && !open ? ` (${active})` : '');
    more.setAttribute('aria-expanded', String(open));
  };
  more.addEventListener('click', () => { tools.classList.toggle('filters-open'); paintMore(); });

  const key = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const presetOf = () => {
    if (!from.value && !to.value) return '';
    const today = new Date(), start = new Date(today);
    const expected = { today: key(today), 7: (start.setDate(today.getDate() - 6), key(start)) };
    const s30 = new Date(today); s30.setDate(today.getDate() - 29); expected[30] = key(s30);
    const m = new Date(today); m.setDate(1); expected.month = key(m);
    return Object.keys(expected).find(name => from.value === expected[name] && to.value === key(today)) || 'custom';
  };
  const sync = () => { period.value = presetOf(); paintMore(); };
  period.addEventListener('change', () => {
    if (period.value === '') { from.value = ''; to.value = ''; from.dispatchEvent(new Event('change')); }
    else if (period.value !== 'custom') tools.querySelector(`[data-history-period="${period.value}"]`)?.click();
  });
  tools.addEventListener('input', () => setTimeout(sync, 0));
  tools.addEventListener('change', () => setTimeout(sync, 0));
  tools.addEventListener('click', () => setTimeout(sync, 0));
  sync();
})();

// Movimentações > Registrar: botões de tipo (Saída / Entrada / Instalação) ligados à lista de Tipo, que continua existindo.
(() => {
  const select = document.getElementById('movement-type');
  const submit = document.getElementById('movement-submit');
  const buttons = [...document.querySelectorAll('[data-movement-type]')];
  if (!select || !buttons.length) return;
  const labels = { saida: 'Salvar saída', entrada: 'Salvar entrada', uso_os: 'Confirmar instalação' };
  let shown = null;
  const paint = () => {
    if (select.value === shown) return;
    shown = select.value;
    buttons.forEach(button => button.classList.toggle('active', button.dataset.movementType === shown));
    if (submit && labels[shown] && !submit.disabled) submit.textContent = labels[shown];
    if (submit) submit.dataset.kind = shown;
  };
  buttons.forEach(button => button.addEventListener('click', () => {
    if (select.value !== button.dataset.movementType) {
      select.value = button.dataset.movementType;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    paint();
  }));
  select.addEventListener('change', paint);
  setInterval(paint, 300);
  paint();
})();
