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

  function dismiss(toast) {
    if (!toast || !toast.isConnected) return;
    clearTimeout(toast._timer);
    toast.remove();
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
