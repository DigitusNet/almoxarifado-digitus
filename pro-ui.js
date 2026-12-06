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
