import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

ALL = ['dashboard','movement','receipts','products','serials','laboratory','inventory','loans','client-loans','epis','registry','users','statement']

with sync_playwright() as p:
    print('Desktop 1440 (admin)')
    b, page = open_page(p)
    links = page.query_selector_all('#pro-nav .nav-link')
    ok(len(links) == 13, f'13 itens no menu (achou {len(links)})')
    ok([l.get_attribute('data-view') for l in links if l.get_attribute('data-view')] and set(l.get_attribute('data-view') for l in links) == set(ALL), 'todos os data-view preservados')
    ok(all(l.query_selector('svg.nav-icon') for l in links), 'cada item tem svg.nav-icon')
    ok(all((l.inner_text() or '').strip() for l in links), 'cada item mostra um nome')
    ds = [l.query_selector('svg.nav-icon path').get_attribute('d') for l in links if l.query_selector('svg.nav-icon path')]
    ok(len(set(ds)) == 13, f'13 ícones diferentes (achou {len(set(ds))})')
    ok(len(page.query_selector_all('#pro-nav .nav-group-title')) == 4, '4 títulos de grupo')
    boxes = [l.bounding_box() for l in links if l.is_visible()]
    ok(len(boxes) == 13 and all(bx['x'] + bx['width'] <= 270 and bx['y'] + bx['height'] <= 900 for bx in boxes), 'menu em coluna, todos visíveis na tela, sem quebrar em 2 linhas')
    sb = page.query_selector('.sidebar').bounding_box(); mn = page.query_selector('main').bounding_box()
    ok(mn['x'] >= sb['x'] + sb['width'] - 1, 'conteúdo não fica sobre o menu')
    page.evaluate("(document.querySelector('#pro-nav [data-view=products]')||{click(){}}).click()"); page.wait_for_timeout(500)
    ok(page.evaluate("!!(document.querySelector('#pro-nav [data-view=products]')&&document.querySelector('#pro-nav [data-view=products]').classList.contains('active'))"), 'item ativo acompanha a aba')
    ok(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'sem rolagem horizontal da página')
    b.close()

    print('Desktop 1440 (operador)')
    b, page = open_page(p, role='operador')
    ok(not page.is_visible('#pro-nav [data-view=users]') and not page.is_visible('#pro-nav [data-view=statement]'), 'operador não vê Usuários nem Extrato')
    b.close()

    print('Celular 390 (admin)')
    b, page = open_page(p, 390, 844)
    nav = lambda: page.query_selector('#pro-nav').bounding_box()
    ok(page.is_visible('#pro-menu-toggle'), 'botão de menu visível')
    ok(nav()['x'] + nav()['width'] <= 0, 'menu começa fora da tela')
    page.click('#pro-menu-toggle'); page.wait_for_timeout(400)
    ok(page.get_attribute('#pro-menu-toggle', 'aria-expanded') == 'true', 'aria-expanded=true ao abrir')
    ok(nav()['x'] >= 0 and page.is_visible('#pro-nav [data-view=products] span'), 'menu abre com nomes visíveis')
    page.click('#pro-nav [data-view=products]'); page.wait_for_timeout(500)
    ok(nav()['x'] + nav()['width'] <= 0, 'menu fecha ao escolher uma aba')
    ok(page.evaluate("!!(document.querySelector('#pro-nav [data-view=products]')&&document.querySelector('#pro-nav [data-view=products]').classList.contains('active'))"), 'item ativo acompanha a aba no celular')
    page.click('#pro-menu-toggle'); page.wait_for_timeout(300); page.keyboard.press('Escape'); page.wait_for_timeout(400)
    ok(nav()['x'] + nav()['width'] <= 0, 'Esc fecha o menu')
    ok(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'sem rolagem horizontal da página')
    b.close()

    print('Celular 390 (operador)')
    b, page = open_page(p, 390, 844, role='operador')
    page.click('#pro-menu-toggle'); page.wait_for_timeout(400)
    ok(not page.is_visible('#pro-nav [data-view=users]') and not page.is_visible('#pro-nav [data-view=statement]'), 'operador no celular não vê Usuários nem Extrato')
    b.close()
finish()
