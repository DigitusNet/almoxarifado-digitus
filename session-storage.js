// O login vale só enquanto a janela estiver aberta: fechou o navegador, a conta sai.
// O F5 mantém o login. O computador é compartilhado entre os operadores.
const LEFT_AT_KEY = 'digitus-left-at';
const RESTORE_TOLERANCE_MS = 5000;

export function prepareSessionStorage() {
  // Logins salvos no computador pela versão antiga deixam de valer.
  try {
    Object.keys(localStorage).filter(key => /^sb-.+-auth-token/.test(key)).forEach(key => localStorage.removeItem(key));
  } catch (_) { /* sem armazenamento local */ }
  // "Continuar de onde parei" e "Reabrir guia" trazem a sessão de volta: se a página ficou fechada, descarta.
  // No F5 a navegação começa antes de a página anterior sair, então não há intervalo.
  const leftAt = Number(sessionStorage.getItem(LEFT_AT_KEY) || 0);
  if (leftAt && performance.timeOrigin - leftAt > RESTORE_TOLERANCE_MS) sessionStorage.clear();
  sessionStorage.removeItem(LEFT_AT_KEY);
  window.addEventListener('pagehide', () => sessionStorage.setItem(LEFT_AT_KEY, String(Date.now())));
  window.addEventListener('pageshow', () => sessionStorage.removeItem(LEFT_AT_KEY));
  return window.sessionStorage;
}
