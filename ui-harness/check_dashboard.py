import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def wait_dashboard(page):
    page.wait_for_function("document.querySelector('#dashboard-items-count').textContent.trim() !== '0'", timeout=30000)
    page.wait_for_function("document.querySelector('[data-deadline-total=\"overdue\"]') && /^\\d+$/.test(document.querySelector('[data-deadline-total=\"overdue\"]').textContent.trim())", timeout=30000)
    page.wait_for_timeout(600)

with sync_playwright() as p:
    print('Administrador')
    b, page = open_page(p)
    wait_dashboard(page)

    ok(page.evaluate("document.querySelector('#dashboard-value-card')?.hidden === false"), 'card de valor visível para admin')
    note = page.evaluate("document.getElementById('dashboard-value-note')?.textContent.trim() || ''")
    ok(note == 'Baseado em 5 de 12 itens com custo cadastrado', f'nota do valor ({note!r})')
    ok(page.evaluate("!!document.querySelector('#dashboard-value-card #dashboard-value-note')"), 'nota fica dentro do card de valor')
    expected = page.evaluate("""(async () => {
      const { fixtures } = await import('/ui-harness/fixtures.js');
      return fixtures.products.filter(x => x.is_active !== false).reduce((t, x) => t + Number(x.stock) * Number(x.average_cost), 0);
    })()""")
    shown = page.evaluate("document.getElementById('dashboard-value-count').textContent")
    num = float(shown.replace('R$', '').replace('\xa0', '').replace('.', '').replace(',', '.').strip())
    ok(abs(num - expected) < 0.005, f'valor total igual à soma das fixtures ({shown} vs {expected:.2f})')

    vis = page.evaluate("(() => { const s = document.getElementById('pro-attention'); return s && !s.hidden && getComputedStyle(s).display !== 'none'; })()")
    ok(bool(vis), '#pro-attention visível quando há avisos')
    text = page.evaluate("document.getElementById('pro-attention')?.innerText || ''")
    ok('atenção hoje' in text.lower(), 'título "Atenção hoje"')
    ok('2' in text and 'atrasad' in text.lower() and 'pendência' in text.lower(), f'lista as 2 pendências atrasadas ({text!r})')
    ok('ponto de pedido' in text.lower(), 'lista o ponto de pedido (contador = 1)')
    ok('sem estoque' not in text.lower() and 'vencid' not in text.lower(), 'não lista contadores zerados')
    ok(page.evaluate("(() => { const a = document.getElementById('pro-attention'), c = document.querySelector('#dashboard .cards'); return !!a && !!c && (a.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0; })()"), '#pro-attention fica antes dos cards')
    ok(page.evaluate("getComputedStyle(document.getElementById('dashboard-loan-alert')).display") == 'none', 'aviso antigo de pendências não duplica a informação')

    print('Atualiza com os contadores')
    page.evaluate("""['#dashboard-minimum-count','#dashboard-reorder-count','#dashboard-expiry-count','#dashboard-overdue-loan-list-count','[data-deadline-total="overdue"]'].forEach(s => { document.querySelector(s).textContent = '0'; }); 0""")
    page.wait_for_timeout(400)
    ok(not page.evaluate("(() => { const s = document.getElementById('pro-attention'); return s && !s.hidden && getComputedStyle(s).display !== 'none'; })()"), 'fica oculta quando todos os contadores são 0')
    page.evaluate("document.querySelector('#dashboard-minimum-count').textContent = '3'; 0")
    page.wait_for_timeout(400)
    text = page.evaluate("document.getElementById('pro-attention')?.innerText || ''")
    ok('3' in text and 'sem estoque' in text.lower(), f'reaparece quando um contador sobe ({text!r})')
    page.evaluate("document.querySelector('#dashboard-reorder-count').textContent = '1'; 0")
    page.wait_for_timeout(400)
    page.click('#pro-attention button:has-text("ponto de pedido")'); page.wait_for_timeout(600)
    ok(page.evaluate("document.querySelector('.view.active').id") == 'products', 'clicar no aviso abre a aba do card correspondente')
    b.close()

    print('Operador')
    b, page = open_page(p, role='operador')
    wait_dashboard(page)
    ok(page.evaluate("document.querySelector('#dashboard-value-card').hidden === true"), 'operador não vê o card de valor')
    ok(not page.is_visible('#dashboard-value-note'), 'operador não vê a nota')
    b.close()
finish()
