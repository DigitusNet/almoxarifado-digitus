import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

def norm(t): return ' '.join(t.split())
def rgb(page, sel, prop='backgroundColor'):
    return page.evaluate("([s,p])=>getComputedStyle(document.querySelector(s))[p]", [sel, prop])

with sync_playwright() as p:
    b, page = open_page(p, 1600, 1000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(2500)
    page.evaluate("document.querySelector('#pro-nav [data-view=movement]').click()"); page.wait_for_timeout(1500)
    print('Movimentações — duas telas (Registrar | Histórico)')

    print(' tela Registrar')
    ok(page.is_visible('[data-movement-mode=register]') and page.is_visible('[data-movement-mode=history]'), 'botões Registrar | Histórico no topo')
    ok(page.evaluate("document.querySelector('#movement').dataset.mode") == 'register', 'abre em Registrar')
    ok(page.is_visible('#movement-form') and not page.is_visible('#movement-history'), 'em Registrar só aparece o formulário (histórico escondido)')
    ok(page.is_visible('#scan-movement-code'), 'botão Ler código visível')
    ok(not page.is_visible('#movement-note'), 'Observação recolhida em Mais detalhes')
    ok(page.evaluate("!!document.querySelector('details.movement-more #movement-work-order')"), 'campo OS está dentro de Mais detalhes')
    page.click('details.movement-more > summary')
    ok(page.is_visible('#movement-note') and page.is_visible('#movement-work-order'), 'Mais detalhes abre e mostra OS e Observação')
    ok(not page.is_visible('#movement-installation-customer'), 'Cliente não aparece em Saída')
    page.select_option('#movement-type', 'uso_os'); page.wait_for_timeout(300)
    ok(page.is_visible('#movement-installation-customer'), 'em Instalação aparece Cliente')
    page.select_option('#movement-type', 'saida'); page.wait_for_timeout(300)
    x = page.evaluate("(()=>{const a=document.querySelector('#movement-product').getBoundingClientRect(),b=document.querySelector('#movement-person').getBoundingClientRect();return [a.left,b.left]})()")
    ok(x[1] > x[0] + 200, f'formulário em duas colunas (produto x={x[0]:.0f}, técnico x={x[1]:.0f})')
    ok(page.evaluate("document.scrollingElement.scrollHeight") <= 1000, 'Registrar cabe na tela sem rolar (1000px)')

    print(' tela Histórico')
    page.click('[data-movement-mode=history]'); page.wait_for_timeout(500)
    ok(page.is_visible('#movement-history') and not page.is_visible('#movement-form'), 'em Histórico só aparece a lista (formulário escondido)')
    ok(page.is_visible('#history-search') and page.is_visible('#history-type') and page.is_visible('#history-period-quick'), 'filtros principais: busca, tipo e período')
    ok(not page.is_visible('#history-from') and not page.is_visible('#history-holder'), 'filtros extras escondidos atrás de "Mais filtros"')
    page.click('#history-more-toggle'); page.wait_for_timeout(200)
    ok(page.is_visible('#history-from') and page.is_visible('#history-holder') and page.is_visible('#history-order'), '"Mais filtros" mostra destino, datas e ordem')
    page.click('#history-more-toggle')
    heads = [norm(t) for t in page.evaluate("[...document.querySelectorAll('.movement-history-table thead th')].map(t=>t.textContent)")]
    ok(heads == ['Data / horário', 'Tipo', 'Produto', 'Quantidade', 'Detalhes', 'Ações'], f'tabela com 6 colunas ({heads})')
    over = page.evaluate("(()=>{const w=document.querySelector('.movement-history-table-wrap');return w.scrollWidth-w.clientWidth})()")
    ok(over <= 1, f'tabela cabe sem rolar para o lado ({over}px)')
    page.click('[data-history-expand]'); page.wait_for_timeout(300)
    ok(page.is_visible('.movement-detail-row') and page.evaluate("document.querySelector('.movement-detail-row td').colSpan") == 6, 'Detalhes abre a linha expandida')
    page.click('[data-history-expand]')

    print(' período')
    page.select_option('#history-period-quick', '7'); page.wait_for_timeout(600)
    ok(page.input_value('#history-from') != '' and page.input_value('#history-to') != '', 'Período "7 dias" preenche as datas')
    page.select_option('#history-period-quick', ''); page.wait_for_timeout(600)
    ok(page.input_value('#history-from') == '' and page.input_value('#history-to') == '', '"Qualquer período" limpa as datas')

    print(' cores dos status (cada uma diferente)')
    cores = {}
    for tipo, sel in [('entrada','entry'),('saida','exit'),('tecnico','technician'),('instalacao','installation'),('devolucao','return'),('recebimento','receipt'),('ajuste','admin')]:
        page.select_option('#history-type', tipo); page.wait_for_timeout(500)
        if page.locator(f'#movement-history .movement-type.{sel}').count():
            cores[sel] = rgb(page, f'#movement-history .movement-type.{sel}')
    print('   status com linha na massa de teste:', ', '.join(cores))
    todos = page.evaluate("""() => { const out = {}; const box = document.querySelector('#movement-history') || document.body;
      for (const v of ['entry','receipt','exit','technician','installation','return','admin']) { const e = document.createElement('span'); e.className = 'movement-type ' + v; e.textContent = v; box.appendChild(e);
        out[v] = getComputedStyle(e).backgroundColor + '|' + getComputedStyle(e, '::before').backgroundColor; e.remove(); } return out; }""")
    ok(len(set(todos.values())) == 7, f'os 7 status têm cor própria ({len(set(todos.values()))} combinações para 7)')
    ok(todos['exit'].startswith('rgb(252, 235, 235)') and 'rgb(226, 75, 74)' in todos['exit'], f'Saída em vermelho ({todos["exit"]})')
    ok(len(set(cores.values())) == len(cores), f'nenhum status repete a cor ({len(set(cores.values()))} cores para {len(cores)} status)')
    ok(cores.get('exit') in ('rgb(252, 235, 235)',), f'Saída está em vermelho ({cores.get("exit")})')
    ok(cores.get('entry') == 'rgb(234, 243, 222)', f'Entrada em verde ({cores.get("entry")})')
    page.select_option('#history-type', 'entrada'); page.wait_for_timeout(500)
    tipos = page.evaluate("[...document.querySelectorAll('#movement-history .movement-type')].map(e=>e.textContent.trim())")
    ok(tipos and all('Entrada' in t for t in tipos), f'filtro Tipo = Entradas continua funcionando ({set(tipos)})')
    page.fill('#history-search', 'zzzz-nao-existe'); page.wait_for_timeout(500)
    ok('Nenhuma movimentação' in page.inner_text('#movement-history'), 'busca sem resultado mostra a mensagem')

    print(' atalhos de outras telas')
    page.evaluate("document.querySelector('#pro-nav [data-view=dashboard]').click()"); page.wait_for_timeout(800)
    page.evaluate("document.querySelector('#dashboard-exits-card').click()"); page.wait_for_timeout(900)
    ok(page.evaluate("document.querySelector('#movement').dataset.mode") == 'history', 'cartão "Saídas" do Painel abre o Histórico')
    page.evaluate("window.proSetMovementMode('register')")
    ok(page.is_visible('#movement-form'), 'Registrar volta a mostrar o formulário')

    ok(page.evaluate('window.__writes.length') == 0, 'nenhuma escrita registrada')
    ok(not errors, f'sem erros de JavaScript ({errors[:2]})')
    b.close()
finish()
