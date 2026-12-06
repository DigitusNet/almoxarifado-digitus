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
