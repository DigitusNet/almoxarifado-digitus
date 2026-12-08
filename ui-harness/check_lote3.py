import os, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def go(page, view, wait=900):
    page.evaluate(f"document.querySelector('#pro-nav [data-view={view}]').click()")
    page.wait_for_timeout(wait)

def visible_danger(page, scope):
    return page.evaluate("""(scope) => [...document.querySelectorAll(scope + ' .danger-button')]
      .filter(b => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !b.closest('[hidden]') && !b.closest('dialog:not([open])'); }).length""", scope)

with sync_playwright() as p:
    b, page = open_page(p)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    print('Item 1 — ações de apagar dentro de um menu "⋯"')
    for view, scope in [('registry', '[data-registry-section="collaborators"] tbody'), ('movement', '#movement-history')]:
        go(page, view)
        total = page.evaluate("(s) => document.querySelectorAll(s + ' .danger-button').length", scope)
        shown = visible_danger(page, scope)
        toggles = page.evaluate("(s) => document.querySelectorAll(s + ' .pro-row-menu-toggle').length", scope)
        ok(total > 0, f'{view}: existem botões de apagar no DOM ({total})')
        ok(shown == 0, f'{view}: nenhum botão de apagar solto na linha (visíveis: {shown})')
        ok(toggles > 0, f'{view}: linhas têm o botão ⋯ ({toggles})')

    go(page, 'registry')
    toggle = page.locator('[data-registry-section="collaborators"] tbody .pro-row-menu-toggle').first
    toggle.click(); page.wait_for_timeout(200)
    ok(page.locator('[data-registry-section="collaborators"] tbody .pro-row-menu-list:not([hidden]) .danger-button').first.is_visible(), 'registry: menu aberto mostra "Apagar"')
    ok(toggle.get_attribute('aria-expanded') == 'true', 'registry: aria-expanded=true com o menu aberto')
    page.keyboard.press('Escape'); page.wait_for_timeout(200)
    ok(page.locator('[data-registry-section="collaborators"] tbody .pro-row-menu-list:not([hidden])').count() == 0, 'registry: Esc fecha o menu')
    toggle.click(); page.wait_for_timeout(200)
    page.locator('[data-registry-section="collaborators"] tbody .pro-row-menu-list:not([hidden]) .danger-button').first.click(); page.wait_for_timeout(400)
    ok(page.locator('#pro-confirm-dialog[open]').count() == 1, 'registry: Apagar abre a confirmação na tela')
    page.locator('#pro-confirm-dialog button', has_text=re.compile('cancelar', re.I)).first.click(); page.wait_for_timeout(300)
    writes = page.evaluate('window.__writes.length')
    ok(writes == 0, f'cancelar a confirmação não escreve nada (escritas: {writes})')

    print('Item 2 — custo zerado aparece como "sem custo"')
    go(page, 'products')
    ok('R$ 0,00' not in page.inner_text('#products'), 'produtos: nenhum "R$ 0,00" na aba')
    page.click('#products-table tr:nth-child(1)'); page.wait_for_timeout(400)
    ok('R$ 280,00' in page.inner_text('#product-detail').replace('\xa0', ' '), 'produtos: custo real aparece no painel (R$ 280,00)')
    page.click('#products-table tr:nth-child(3)'); page.wait_for_timeout(400)
    ok('sem custo' in page.inner_text('#product-detail').lower(), 'produtos: item sem custo mostra "sem custo cadastrado" no painel')
    page.evaluate("() => { const s = document.querySelector('#product-status-filter'); s.value = 'nocost'; s.dispatchEvent(new Event('change', {bubbles: true})); }"); page.wait_for_timeout(500)
    n = page.locator('#products-table tr').count()
    ok(n == 7, f'filtro "sem custo cadastrado" lista os 7 itens sem custo (achou {n})')
    page.evaluate("() => { const s = document.querySelector('#product-status-filter'); s.value = ''; s.dispatchEvent(new Event('change', {bubbles: true})); }"); page.wait_for_timeout(300)
    go(page, 'statement')
    rows = page.evaluate("[...document.querySelectorAll('#statement-table tr')].map(r => [...r.children].slice(5).map(c => c.innerText.replace(/\\s+/g,' ').trim()))")
    flat = [c for r in rows for c in r]
    ok(len(rows) > 0 and not any('R$ 0,00' in c for c in flat), 'extrato: valor unitário e total zerados não aparecem como "R$ 0,00"')
    ok(any(c == '—' for c in flat), 'extrato: zerados aparecem como "—"')

    print('Item 3 — paginação no Extrato e nos Empréstimos')
    go(page, 'statement')
    rows = page.locator('#statement-table tr').count()
    summ = page.locator('#statement-page-summary').inner_text() if page.locator('#statement-page-summary').count() else ''
    ok(0 < rows <= 25, f'extrato: no máximo 25 linhas por página ({rows})')
    ok(re.match(r'1–25 de \d+', summ) is not None, f'extrato: resumo "1–25 de N" ({summ!r})')
    if page.locator('#statement-next-page').count():
        page.click('#statement-next-page'); page.wait_for_timeout(400)
        summ2 = page.locator('#statement-page-summary').inner_text()
        ok(summ2.startswith('26–50'), f'extrato: próxima página mostra 26–50 ({summ2!r})')
        page.select_option('#statement-type', 'entrada'); page.wait_for_timeout(500)
        summ3 = page.locator('#statement-page-summary').inner_text()
        ok(summ3.startswith('1–'), f'extrato: filtrar volta para a página 1 ({summ3!r})')
    else:
        ok(False, 'extrato: botão "Próxima" existe')
    go(page, 'loans')
    rows = page.locator('#loans-table tr').count()
    summ = page.locator('#loan-page-summary').inner_text() if page.locator('#loan-page-summary').count() else ''
    ok(0 < rows <= 25, f'empréstimos: no máximo 25 linhas por página ({rows})')
    ok(re.match(r'1–25 de 33', summ) is not None, f'empréstimos: resumo "1–25 de 33" ({summ!r})')
    if page.locator('#loan-next-page').count():
        page.click('#loan-next-page'); page.wait_for_timeout(400)
        summ2 = page.locator('#loan-page-summary').inner_text()
        ok(summ2.startswith('26–33'), f'empréstimos: próxima página mostra 26–33 ({summ2!r})')
    else:
        ok(False, 'empréstimos: botão "Próxima" existe')

    ok(page.evaluate('window.__writes.length') == 0, 'nenhuma escrita registrada em todo o teste')
    ok(not errors, f'sem erros de JavaScript ({errors[:2]})')
    b.close()
finish()
