import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

for w, h in [(1920, 1080), (1440, 900), (1366, 768)]:
    with sync_playwright() as p:
        b, page = open_page(p, w, h)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.wait_for_function("document.querySelector('#dashboard-requests-table')?.innerText.includes('007136')", timeout=20000)
        page.wait_for_timeout(500)
        print(f'Painel {w}x{h} — tela travada e paginação das pendências')
        m = page.evaluate("""() => {
          const se = document.scrollingElement, main = document.querySelector('main');
          const pag = document.querySelector('#dashboard .dashboard-pending-panel .dashboard-pagination');
          const wrap = document.querySelector('#dashboard .dashboard-pending-panel .table-wrap');
          const r = pag ? pag.getBoundingClientRect() : null;
          return { pageH: se.scrollHeight, innerH: innerHeight, mainScroll: main.scrollHeight - main.clientHeight,
                   rows: document.querySelectorAll('#dashboard-requests-table tr').length,
                   wrapOverflow: wrap ? wrap.scrollHeight - wrap.clientHeight : -1,
                   pagBottom: r ? r.bottom : -1, pagTop: r ? r.top : -1 };
        }""")
        ok(m['pageH'] <= m['innerH'] + 1, f"página não rola ({m['pageH']} <= {m['innerH']})")
        ok(m['mainScroll'] <= 1, f"área principal não rola ({m['mainScroll']})")
        ok(m['rows'] == 8, f"8 pendências visíveis na página 1 ({m['rows']})")
        if h >= 1080:
            ok(m['wrapOverflow'] <= 1, f"as 8 linhas cabem sem rolar ({m['wrapOverflow']})")
        else:
            print(f"   (janela baixa: tabela rola por dentro, {m['wrapOverflow']} px; rodapé fixo)")
        ok(0 <= m['pagTop'] and m['pagBottom'] <= m['innerH'], f"rodapé de paginação visível ({m['pagTop']:.0f}–{m['pagBottom']:.0f} de {m['innerH']})")
        txt = page.inner_text('#dashboard .dashboard-pending-panel .dashboard-pagination')
        print('   rodapé:', ' '.join(txt.split()))
        nxt = page.locator('#dashboard .dashboard-pagination button', has_text='Próxim')
        ok(nxt.count() == 1 and nxt.is_enabled(), 'botão "Próxima" ativo')
        nxt.click(); page.wait_for_timeout(500)
        ok('Página 2' in page.inner_text('#dashboard .dashboard-pagination'), 'clicar em "Próxima" vai para a página 2')
        ok(page.evaluate('window.__writes.length') == 0, 'nenhuma escrita registrada')
        ok(not errors, f'sem erros de JavaScript ({errors[:2]})')
        b.close()
finish()
