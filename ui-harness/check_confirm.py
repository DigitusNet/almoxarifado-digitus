import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def to_registry(page):
    page.evaluate("document.querySelector('#pro-nav [data-view=registry]').click()")
    page.wait_for_selector('[data-delete-collaborator]', state='attached', timeout=8000)
    page.wait_for_timeout(500)

def click_delete(page):
    # O botão de remover agora fica dentro do menu ⋯ da linha: abre o menu e clica nele.
    page.locator('[data-delete-collaborator]').first.evaluate("el => el.closest('.pro-row-menu').querySelector('.pro-row-menu-toggle').click()")
    page.wait_for_timeout(150)
    page.click('[data-delete-collaborator]')

dlg_open = "!!document.querySelector('dialog#pro-confirm-dialog[open]')"

with sync_playwright() as p:
    b, page = open_page(p)
    to_registry(page)
    writes = lambda: page.evaluate("window.__writes.length")
    name = page.evaluate("document.querySelector('[data-delete-collaborator]').closest('tr').querySelector('b').textContent")

    print('Remover (perigoso)')
    page.evaluate("window.__writes.length=0")
    click_delete(page); page.wait_for_timeout(400)
    ok(page.evaluate(dlg_open), 'abre dialog#pro-confirm-dialog')
    ok(name in page.inner_text('#pro-confirm-dialog'), f'mensagem traz o nome ({name})')
    ok(page.evaluate("document.activeElement.textContent.trim()") == 'Cancelar', 'foco inicial em Cancelar')
    ok(page.inner_text('#pro-confirm-dialog .pro-confirm-ok').strip() == 'Sim, excluir', 'rótulo "Sim, excluir"')
    ok(page.evaluate("document.querySelector('#pro-confirm-dialog .pro-confirm-ok').classList.contains('pro-danger')"), 'botão marcado como perigoso')
    rgb = page.evaluate("getComputedStyle(document.querySelector('#pro-confirm-dialog .pro-confirm-ok')).backgroundColor")
    r, g, bl = [int(x) for x in rgb[rgb.index('(')+1:rgb.index(')')].split(',')[:3]]
    ok(r > 150 and r > g + 60 and r > bl + 60, f'botão perigoso é vermelho ({rgb})')
    page.click('#pro-confirm-dialog .pro-confirm-cancel'); page.wait_for_timeout(300)
    ok(not page.evaluate(dlg_open) and writes() == 0, 'Cancelar fecha e não grava nada')

    click_delete(page); page.wait_for_timeout(300)
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    ok(not page.evaluate(dlg_open) and writes() == 0, 'Esc fecha e não grava nada')

    click_delete(page); page.wait_for_timeout(300)
    page.mouse.click(5, 5); page.wait_for_timeout(300)
    ok(not page.evaluate(dlg_open) and writes() == 0, 'clique fora fecha e não grava nada')

    click_delete(page); page.wait_for_timeout(300)
    page.click('#pro-confirm-dialog .pro-confirm-ok'); page.wait_for_timeout(800)
    ok(not page.evaluate(dlg_open), 'Sim, excluir fecha o diálogo')
    ok(writes() == 1, f'Sim, excluir registra exatamente 1 escrita (registrou {writes()})')

    print('Desativar (não perigoso)')
    page.evaluate("window.__writes.length=0")
    page.wait_for_selector('[data-toggle-collaborator]')
    page.click('[data-toggle-collaborator]'); page.wait_for_timeout(400)
    ok(page.evaluate(dlg_open), 'abre o diálogo')
    ok(page.inner_text('#pro-confirm-dialog .pro-confirm-ok').strip() == 'Confirmar', 'rótulo "Confirmar"')
    ok(not page.evaluate("document.querySelector('#pro-confirm-dialog .pro-confirm-ok').classList.contains('pro-danger')"), 'botão não é perigoso')
    rgb = page.evaluate("getComputedStyle(document.querySelector('#pro-confirm-dialog .pro-confirm-ok')).backgroundColor")
    r, g, bl = [int(x) for x in rgb[rgb.index('(')+1:rgb.index(')')].split(',')[:3]]
    ok(bl > r + 20, f'botão normal é azul ({rgb})')
    page.click('#pro-confirm-dialog .pro-confirm-cancel'); page.wait_for_timeout(300)
    ok(writes() == 0, 'Cancelar não grava')

    print('Plano B: confirm() nativo')
    page.evaluate("window.proConfirm = () => { throw new Error('x') }; 0")
    seen = []
    page.on('dialog', lambda d: (seen.append(d.message), d.accept()))
    page.click('[data-toggle-collaborator]'); page.wait_for_timeout(800)
    ok(len(seen) == 1, f'confirm() nativo foi chamado (chamou {len(seen)})')
    ok(writes() == 1, f'fluxo segue após aceitar (escritas {writes()})')
    b.close()
finish()
