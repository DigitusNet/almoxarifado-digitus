import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

with sync_playwright() as p:
    b, page = open_page(p)
    count = lambda: page.evaluate("document.querySelectorAll('#pro-toasts .pro-toast').length")

    ok(page.evaluate("alert('x')") is None, 'alert() devolve undefined')
    page.wait_for_timeout(300)
    ok(page.evaluate("(()=>{const c=document.getElementById('pro-toasts');return !!c&&c.getAttribute('role')==='status'&&c.getAttribute('aria-live')==='polite'})()"), '#pro-toasts com role=status e aria-live=polite')

    page.evaluate("alert('<img src=x onerror=window.__xss=1>')"); page.wait_for_timeout(600)
    ok(page.evaluate("document.querySelectorAll('#pro-toasts img').length") == 0, 'HTML do texto não vira elemento img')
    ok(page.evaluate("window.__xss") is None, 'onerror não executou (sem XSS)')
    ok('<img src=x' in page.inner_text('#pro-toasts'), 'texto literal aparece no aviso')

    page.evaluate("document.getElementById('pro-toasts').replaceChildren()")
    page.evaluate("alert('Importado com sucesso.')"); page.wait_for_timeout(500)
    ok(count() == 1, 'aviso de sucesso aparece')
    page.wait_for_timeout(5600)
    ok(count() == 0, 'aviso de sucesso some em ~5 s')

    page.evaluate("alert('Não foi possível salvar.')"); page.wait_for_timeout(6500)
    ok(count() == 1, 'aviso de erro continua após 6 s')
    ok(page.evaluate("document.querySelector('#pro-toasts .pro-toast').classList.contains('pro-toast-error')"), 'erro recebe a classe de erro')
    page.click('#pro-toasts .pro-toast button'); page.wait_for_timeout(500)
    ok(count() == 0, 'botão Fechar remove o aviso')

    page.evaluate("for(let i=1;i<=8;i++) alert('Aviso '+i)"); page.wait_for_timeout(500)
    ok(count() == 4, f'8 avisos seguidos mantêm no máximo 4 (tem {count()})')
    txt = page.inner_text('#pro-toasts')
    ok('Aviso 8' in txt and 'Aviso 1\n' not in txt + '\n' and 'Aviso 4' not in txt, 'os mais antigos saem, os recentes ficam')

    page.evaluate("document.getElementById('pro-toasts').replaceChildren()")
    page.evaluate("alert('Erro qualquer')"); page.wait_for_timeout(300)
    page.evaluate("window.__clicked=0; const t=document.createElement('button'); t.id='under'; t.textContent='x'; t.style.cssText='position:fixed;top:400px;right:100px;width:60px;height:30px;z-index:1'; t.onclick=()=>window.__clicked=1; document.body.appendChild(t)")
    ok(page.evaluate("getComputedStyle(document.getElementById('pro-toasts')).pointerEvents") == 'none', 'container tem pointer-events:none')
    ok(page.evaluate("getComputedStyle(document.querySelector('#pro-toasts .pro-toast')).pointerEvents") == 'auto', 'aviso tem pointer-events:auto')
    page.mouse.click(1440 - 130, 415); page.wait_for_timeout(200)
    ok(page.evaluate("window.__clicked") == 1, 'clique atravessa o container até o botão por baixo')
    b.close()
finish()
