import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def rgb(s):
    return [int(float(x)) for x in s[s.index('(')+1:s.index(')')].replace('/', ',').split(',')[:3]]

with sync_playwright() as p:
    print('Indicador de carregamento (respostas atrasadas 1,5 s)')
    b, page = open_page(p, extra='&delay=1500')
    page.wait_for_function("document.querySelector('#dashboard-items-count').textContent.trim() !== '0'", timeout=90000)
    page.wait_for_function("!document.querySelector('.view.active[aria-busy=\"true\"]')", timeout=90000)
    page.evaluate("document.querySelector('#pro-nav [data-view=client-loans]').click()")
    try:
        page.wait_for_function("!!document.querySelector('.view.active[aria-busy=\"true\"]')", timeout=10000)
        page.wait_for_timeout(700)
        info = page.evaluate("""(() => {
          const s = document.querySelector('.view.active[aria-busy="true"]');
          const c = getComputedStyle(s, '::before');
          return { content: c.content, display: c.display, visibility: c.visibility, opacity: c.opacity };
        })()""")
    except Exception as e:
        info = {'content': 'none', 'display': 'none', 'visibility': 'hidden', 'opacity': '0'}
    ok('Carregando' in info['content'] and info['display'] != 'none' and info['visibility'] == 'visible' and info['opacity'] != '0', f'texto "Carregando…" visível durante a carga ({info})')
    try:
        page.wait_for_function("!document.querySelector('.view.active[aria-busy=\"true\"]')", timeout=120000)
        page.wait_for_timeout(300)
        gone = page.evaluate("(() => { const s = document.querySelector('.view.active'); return getComputedStyle(s, '::before').content; })()")
    except Exception:
        gone = 'ainda carregando'
    ok('Carregando' not in gone, f'indicador some depois da carga ({gone})')
    b.close()

    print('Ações perigosas e foco (desktop)')
    b, page = open_page(p)
    page.evaluate("document.querySelector('#pro-nav [data-view=products]').click()"); page.wait_for_timeout(900)
    d = page.evaluate("""(() => {
      const el = document.querySelector('.view.active .danger-button'); if (!el) return null;
      const cs = getComputedStyle(el); const prev = el.previousElementSibling;
      const r = el.getBoundingClientRect(); const pr = prev ? prev.getBoundingClientRect() : null;
      return { color: cs.color, bg: cs.backgroundColor, border: cs.borderColor, ml: parseFloat(cs.marginLeft), gap: pr ? r.left - pr.right : 99 };
    })()""")
    ok(d is not None, 'há um botão .danger-button na aba Produtos')
    if d:
        r_, g_, b_ = rgb(d['color'])
        ok(r_ > 140 and r_ > g_ + 60 and r_ > b_ + 60, f'texto do botão perigoso é vermelho ({d["color"]})')
        ok(d['bg'] in ('rgba(0, 0, 0, 0)', 'transparent'), f'fundo transparente ({d["bg"]})')
        ok(d['ml'] >= 8 and d['gap'] >= 8, f'separado do vizinho (margem {d["ml"]}px, espaço {d["gap"]:.1f}px)')
    hist = page.evaluate("""(() => {
      const box = document.createElement('div'); box.className = 'history-item'; box.style.width = '600px';
      box.innerHTML = '<span>texto</span><button class="danger-button">Excluir</button>';
      document.body.appendChild(box);
      const ml = parseFloat(getComputedStyle(box.querySelector('button')).marginLeft); box.remove(); return ml;
    })()""")
    ok(hist > 100, f'.history-item mantém o botão perigoso alinhado à direita (margin-left {hist}px)')
    focused = None
    for _ in range(12):
        page.keyboard.press('Tab')
        if page.evaluate("!!document.activeElement.closest('#pro-nav')"):
            page.wait_for_timeout(500)
            focused = page.evaluate("(() => { const cs = getComputedStyle(document.activeElement); return { w: parseFloat(cs.outlineWidth), s: cs.outlineStyle, c: cs.outlineColor }; })()")
            break
    ok(focused is not None and focused['w'] >= 2 and focused['s'] != 'none', f'foco por teclado no menu tem contorno >= 2px ({focused})')
    if focused:
        fr, fg, fb = rgb(focused['c'])
        ok(fr > 180 and 80 < fg < 170 and fb < 100, f'contorno de foco é laranja ({focused["c"]})')
    b.close()

    print('Tabelas no celular (390 px)')
    b, page = open_page(p, 390, 844)
    for view in ['products', 'serials', 'movement', 'client-loans']:
        page.evaluate(f"document.querySelector('#pro-nav [data-view={view}]').click()"); page.wait_for_timeout(1500)
        t = page.evaluate("""(() => {
          const wraps = [...document.querySelectorAll('.view.active .table-wrap, .view.active .movement-history-table-wrap')].filter(w => w.querySelector('table'));
          if (!wraps.length) return null;
          const w = wraps[0]; const th = w.querySelector('thead th'); const td = w.querySelector('tbody td');
          return { ox: getComputedStyle(w).overflowX, th: th ? getComputedStyle(th).position : 'none', td: td ? getComputedStyle(td).position : 'none', sw: document.documentElement.scrollWidth };
        })()""")
        ok(t is not None, f'{view}: há .table-wrap com tabela')
        if t:
            ok(t['ox'] in ('auto', 'scroll'), f'{view}: .table-wrap com rolagem horizontal ({t["ox"]})')
            ok(t['th'] == 'sticky' and t['td'] == 'sticky', f'{view}: primeira coluna fixa (th {t["th"]}, td {t["td"]})')
            ok(t['sw'] <= 390, f'{view}: página sem rolagem horizontal (scrollWidth {t["sw"]})')
    b.close()
finish()
