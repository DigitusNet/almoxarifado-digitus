import os, sys, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def norm(t): return re.sub(r'\s+', ' ', t).strip()

with sync_playwright() as p:
    b, page = open_page(p)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.wait_for_function("document.querySelectorAll('#dashboard-requests-table tr').length >= 6", timeout=20000)
    # a identificação é carregada em segundo plano: espera ela chegar
    page.wait_for_function("document.querySelector('#dashboard-requests-table').innerText.includes('007136')", timeout=20000)

    print('Pendências dos técnicos (Painel) — status e identificação')
    rows = page.evaluate("[...document.querySelectorAll('#dashboard-requests-table tr')].map(r => r.innerText.replace(/\\s+/g,' ').trim())")
    r20 = next((r for r in rows if '007136' in r), '')
    r5 = next((r for r in rows if '007320' in r), '')
    r72 = next((r for r in rows if '007293' in r), '')
    ok('No prazo' in r20 and 'faltam 20 h' in r20, f'faltam 20 h → "No prazo" com o tempo que falta ({r20[-70:]})')
    ok('Vence em breve' in r5 and 'faltam 5 h' in r5, f'faltam 5 h → "Vence em breve" ({r5[-70:]})')
    ok('No prazo' in r72 and 'faltam 3 dias' in r72, f'faltam 72 h → "No prazo · faltam 3 dias" ({r72[-70:]})')
    head = norm(page.inner_text('.dashboard-pending-panel thead'))
    ok('identificação' in head.lower(), f'coluna "Identificação" na tabela ({head})')
    ok('Patrimônio: 007136' in r20 and 'Serial: 2227207004941' in r20 and 'MAC: 00-EB-D8-54-2B-AC' in r20, 'linha mostra patrimônio, serial e MAC')
    overdue = [r for r in rows if 'Atrasado' in r]
    ok(len(overdue) == 2, f'as 2 atrasadas continuam "Atrasado" ({len(overdue)})')
    page.fill('#dashboard-material-filter', '7C1CF1CA7EE7'); page.wait_for_timeout(500)
    found = page.evaluate("[...document.querySelectorAll('#dashboard-requests-table tr')].map(r => r.innerText.replace(/\\s+/g,' ').trim())")
    ok(len(found) == 1 and '007320' in found[0], f'buscar pelo MAC acha só a linha do equipamento ({found})')
    page.fill('#dashboard-material-filter', '')
    warn = page.inner_text('[data-deadline-total="warning"]')
    ok(warn.strip() == '1', f'contador "Vencem em breve" = 1 ({warn})')

    print('Empréstimos — mesmo critério e prazo padrão de 24 h')
    page.evaluate("document.querySelector('#pro-nav [data-view=loans]').click()"); page.wait_for_timeout(1000)
    card = norm(page.inner_text('[data-loan-card-filter="hoje"]'))
    ok(card.startswith('Vence em breve') and card.endswith('1'), f'cartão "Vence em breve" = 1 ({card})')
    opt = page.evaluate("[...document.querySelectorAll('#loan-status-filter option')].map(o => o.textContent.trim())")
    ok('Vence em breve' in opt and 'Vencendo hoje' not in opt, f'filtro de status ({opt})')
    rows = page.evaluate("[...document.querySelectorAll('#loans-table tr')].map(r => r.innerText.replace(/\\s+/g,' ').trim())")
    ok(sum('Vence em breve' in r for r in rows) == 1, 'só o empréstimo com 5 h aparece "Vence em breve"')
    ok(any('Em andamento' in r and 'faltam 20 h' in r for r in rows), 'empréstimo com 20 h: "Em andamento · faltam 20 h"')
    ok(any('Em andamento' in r and 'faltam 3 dias' in r for r in rows), 'empréstimo com 72 h: "Em andamento · faltam 3 dias"')
    page.click('#add-loan'); page.wait_for_timeout(500)
    diff = page.evaluate("(new Date(document.querySelector('#loan-due').value) - new Date(document.querySelector('#loan-issued-at').value)) / 3600000")
    ok(abs(diff - 24) < 0.05, f'prazo padrão do novo empréstimo = 24 h ({diff:.2f} h)')

    ok(page.evaluate('window.__writes.length') == 0, 'nenhuma escrita registrada')
    ok(not errors, f'sem erros de JavaScript ({errors[:2]})')
    b.close()
finish()
