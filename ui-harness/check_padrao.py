import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

VIEWS = ['products', 'movement', 'receipts', 'serials', 'laboratory', 'loans', 'client-loans', 'inventory', 'registry', 'users', 'statement', 'epis']
with sync_playwright() as p:
    b, page = open_page(p, 1440, 900)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    print('Padrão visual das abas')
    for v in VIEWS:
        page.evaluate(f"document.querySelector('#pro-nav [data-view={v}]').click()"); page.wait_for_timeout(700)
        r = page.evaluate("""() => {
          const view = document.querySelector('.view.active');
          const title = document.querySelector('#page-title').getBoundingClientRect();
          const btns = [...view.querySelectorAll('.toolbar-actions button.primary, .client-loans-header-actions button.primary, .receipts-page-header button.primary')].filter(e => e.offsetParent);
          const out = btns.map(btn => { const r = btn.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
            return { clickable: el === btn || btn.contains(el), top: r.top, right: r.right, h: r.height }; });
          const cards = [...view.querySelectorAll('.loan-metric,.client-loan-metric,.statement-metric,.epi-metrics .metric,.receipts-metrics article,.history-metrics article')].filter(e => e.offsetParent);
          const styles = cards.map(c => { const s = getComputedStyle(c); return [s.borderLeftWidth, s.backgroundColor, s.borderTopLeftRadius].join('|'); });
          return { out, titleMid: title.top + title.height/2, cardStyles: [...new Set(styles)], cards: cards.length, over: document.documentElement.scrollWidth > innerWidth };
        }""")
        for o in r['out']:
            ok(o['clickable'], f'{v}: botão principal clicável (não coberto por outro bloco)')
            ok(abs((o['top'] + o['h']/2) - r['titleMid']) < 14, f'{v}: botão principal na linha do título ({o["top"] + o["h"]/2:.0f} x {r["titleMid"]:.0f})')
            ok(o['right'] > 1300, f'{v}: botão principal no canto direito ({o["right"]:.0f})')
        if r['cards']:
            ok(len(r['cardStyles']) == 1 and r['cardStyles'][0].startswith('4px|rgb(255, 255, 255)|10px'), f'{v}: {r["cards"]} cartões no mesmo estilo ({r["cardStyles"]})')
        ok(not r['over'], f'{v}: sem barra de rolagem lateral')
    wr = page.evaluate("(window.__writes||[]).length")
    ok(wr == 0, f'nenhuma gravação ({wr})')
    ok(not errors, f'sem erros de JavaScript {errors}')
    finish()
