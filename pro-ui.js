// pro-ui.js — comportamentos visuais do Lote 1 (menu, avisos, confirmações). Não acessa dados.
(function proMenu() {
  const toggle = document.getElementById('pro-menu-toggle');
  const backdrop = document.getElementById('pro-backdrop');
  const nav = document.getElementById('pro-nav');
  if (!toggle || !nav) return;

  const isOpen = () => document.body.classList.contains('pro-menu-open');
  function setOpen(open) {
    document.body.classList.toggle('pro-menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
    if (backdrop) backdrop.hidden = !open;
  }

  toggle.addEventListener('click', () => setOpen(!isOpen()));
  if (backdrop) backdrop.addEventListener('click', () => setOpen(false));
  nav.addEventListener('click', event => { if (event.target.closest('.nav-link')) setOpen(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen()) { setOpen(false); toggle.focus(); }
  });
  window.matchMedia('(min-width: 851px)').addEventListener('change', event => { if (event.matches) setOpen(false); });
})();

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
