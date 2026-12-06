import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

width = lambda page: page.evaluate("Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)")
collapsed = lambda page: page.evaluate("document.body.classList.contains('pro-menu-collapsed')")

with sync_playwright() as p:
    print('1440 px, sem preferência salva')
    b, page = open_page(p, 1440, 900)
    ok(collapsed(page), 'começa recolhido em tela abaixo de 1600 px')
    ok(width(page) <= 72, f'menu recolhido estreito ({width(page)} px)')
    ok(page.is_visible('#pro-collapse-toggle'), 'botão de recolher/expandir visível')
    ok(not page.is_visible('#pro-nav .nav-group-title') or page.evaluate("document.querySelector('#pro-nav .nav-group-title').getBoundingClientRect().height") <= 2, 'títulos de grupo viram separadores')
    box = page.evaluate("(() => { const r = document.querySelector('#pro-nav [data-view=products] span').getBoundingClientRect(); return [r.width, r.height]; })()")
    ok(box[0] <= 2 and box[1] <= 2, 'nome do item não ocupa espaço (recolhido)')
    ok(page.evaluate("document.querySelector('#pro-nav [data-view=products]').title") == 'Produtos', 'cada item tem dica (title) com o nome')
    ok(page.evaluate("document.querySelector('#pro-nav [data-view=products]').innerText.trim()") != '' or page.evaluate("document.querySelector('#pro-nav [data-view=products]').textContent.trim()") == 'Produtos', 'nome continua acessível a leitores de tela')
    nav_boxes = page.evaluate("[...document.querySelectorAll('#pro-nav .nav-link')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return [r.right, r.bottom]; })")
    ok(len(nav_boxes) == 13 and all(r <= 72 and bt <= 900 for r, bt in nav_boxes), 'os 13 itens cabem na coluna e na altura da tela')

    page.evaluate("document.querySelector('#pro-nav [data-view=movement]').click()"); page.wait_for_timeout(1500)
    ow = page.evaluate("(() => { const e = document.querySelector('.movement-history-table-wrap'); return [e.clientWidth, e.scrollWidth]; })()")
    ok(ow[1] <= ow[0] + 1, f'tabela de Movimentações cabe sem rolar de lado em 1440 px ({ow[1]} de {ow[0]})')

    page.click('#account-button'); page.wait_for_timeout(300)
    pop = page.evaluate("(() => { const r = document.getElementById('account-popover').getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerWidth, innerHeight]; })()")
    ok(pop[0] >= 0 and pop[1] <= pop[4] and pop[2] >= 0 and pop[3] <= pop[5] and page.is_visible('#account-popover'), f'menu da conta aparece inteiro dentro da tela ({pop})')
    page.click('#account-button'); page.wait_for_timeout(200)

    print('Expandir e lembrar')
    page.click('#pro-collapse-toggle'); page.wait_for_timeout(400)
    ok(not collapsed(page) and width(page) >= 240, f'botão expande o menu ({width(page)} px)')
    ok(page.is_visible('#pro-nav [data-view=products] span'), 'nomes visíveis ao expandir')
    page.reload(); page.wait_for_selector('.sidebar', state='attached'); page.wait_for_timeout(1200)
    ok(not collapsed(page), 'escolha de expandido é lembrada após recarregar')
    page.click('#pro-collapse-toggle'); page.wait_for_timeout(400)
    ok(collapsed(page), 'botão recolhe de novo')
    page.reload(); page.wait_for_selector('.sidebar', state='attached'); page.wait_for_timeout(1200)
    ok(collapsed(page), 'escolha de recolhido é lembrada após recarregar')
    page.evaluate("document.querySelector('#pro-nav [data-view=products]').click()"); page.wait_for_timeout(600)
    ok(page.evaluate("document.querySelector('.view.active').id") == 'products', 'navegar continua funcionando recolhido')
    b.close()

    print('1920 px, sem preferência salva')
    b, page = open_page(p, 1920, 1000)
    ok(not collapsed(page) and width(page) >= 240, 'começa expandido em tela grande')
    b.close()
finish()
