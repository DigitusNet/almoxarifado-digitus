import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

UNIQUE = ['disponivel','com_colaborador','com_veiculo','instalado_cliente','emprestado','aguardando_triagem','laboratorio','manutencao','defeito','baixado']

with sync_playwright() as p:
    b, page = open_page(p, 1600, 900)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(2500)
    page.evaluate("window.__writes && (window.__writes.length = 0)")
    page.evaluate("document.querySelector('#pro-nav [data-view=serials]').click()"); page.wait_for_timeout(1500)
    print('Serial / MAC')

    print(' filtros por status (chips)')
    chips = [c.strip() for c in page.eval_on_selector_all('#serial-chips button', 'els=>els.map(e=>e.textContent.replace(/\\s+/g," "))')]
    ok(any(c.startswith('Todos') and c.endswith('19') for c in chips), f'chip Todos com o total ({chips})')
    ok(any(c.startswith('Em estoque') and c.endswith('5') for c in chips), 'chip Em estoque com a contagem')
    ok(any(c.startswith('Com técnico') and c.endswith('13') for c in chips), 'chip Com técnico com a contagem')
    ok(not page.is_visible('.serial-catalog-summary') and not page.is_visible('#serial-status-filter'), 'cartões e lista de status antigos saíram da frente')
    page.click('#serial-chips button:has-text("Em estoque")'); page.wait_for_timeout(600)
    n = page.evaluate("document.querySelectorAll('#serials-table tr').length")
    ok(n == 5, f'clicar em Em estoque mostra só as 5 unidades ({n})')
    ok(page.evaluate("document.querySelector('#serial-chips .active')?.textContent.includes('Em estoque')"), 'o chip escolhido fica marcado')
    page.click('#serial-chips button:has-text("Todos")'); page.wait_for_timeout(600)
    ok(page.evaluate("document.querySelectorAll('#serials-table tr').length") >= 10, 'Todos volta a mostrar tudo')

    print(' lista enxuta')
    heads = [t.strip() for t in page.eval_on_selector_all('#serials .serial-catalog-panel thead th', 'els=>els.map(e=>e.textContent)')]
    ok(heads == ['Equipamento','Onde está','Status'], f'colunas: {heads}')
    ok(page.evaluate("document.querySelectorAll('#serials-table button').length") == 0, 'nenhum botão dentro das linhas')
    cell = page.inner_text('#serials-table tr:nth-child(3) td:nth-child(1)')
    ok('007320' in cell and 'ONU Modelo B' in cell, 'a linha mostra o nome do equipamento e o patrimônio')
    big = page.inner_text('#serials-table tr:nth-child(3) td:nth-child(1) b').strip()
    small = page.inner_text('#serials-table tr:nth-child(3) td:nth-child(1) small').strip()
    ok(big == 'ONU Modelo B' and small == '007320', f'nome do equipamento em destaque e patrimônio menor (grande={big!r}, pequeno={small!r})')

    print(' painel de detalhes')
    ok(page.is_visible('#serial-detail') and 'Clique' in page.inner_text('#serial-detail'), 'sem seleção o painel orienta a clicar numa unidade')
    pos = page.evaluate("(()=>{const l=document.querySelector('#serials .serial-catalog-panel').getBoundingClientRect(),d=document.querySelector('#serial-detail').getBoundingClientRect();return [l.right,d.left,l.top,d.top]})()")
    ok(pos[1] >= pos[0] and abs(pos[2]-pos[3]) < 40, f'o painel fica ao lado direito da lista (lista termina em {pos[0]:.0f}, painel começa em {pos[1]:.0f})')
    page.click('#serials-table tr:nth-child(3)'); page.wait_for_timeout(500)
    ok(page.evaluate("document.querySelector('#serials-table tr:nth-child(3)').classList.contains('selected')"), 'a linha clicada fica destacada')
    t = page.inner_text('#serial-detail')
    ok('007320' in t and '7C1CF1CA7EE7' in t and 'TG5241-AAA' in t and 'Com técnico' in t and 'Técnico' in t, 'painel mostra patrimônio, MAC, serial, status e onde está')
    ok(all(page.is_visible(f'#serial-detail {s}') for s in ('[data-move-serial]','[data-edit-serial]','[data-history-serial]')), 'painel tem Mover, Editar e Histórico')
    page.click('#serial-detail [data-move-serial]'); page.wait_for_timeout(400)
    ok(page.is_visible('#serial-transfer-dialog'), 'Mover abre a mesma tela de movimentação de hoje')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.click('#serial-detail [data-edit-serial]'); page.wait_for_timeout(400)
    ok(page.is_visible('#edit-serial-dialog'), 'Editar abre a mesma tela de edição de hoje')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.click('#serial-detail [data-history-serial]'); page.wait_for_timeout(600)
    ok(page.is_visible('#serial-history-dialog'), 'Histórico abre o histórico completo de hoje')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)

    print(' últimos movimentos')
    page.click('#serials-table tr:nth-child(1)'); page.wait_for_timeout(800)
    t = page.inner_text('#serial-detail')
    ok('007999' in t and 'últimos movimentos' in t.lower() and 'Técnico Um' in t, 'mostra os últimos movimentos da unidade')
    ok(page.evaluate("document.querySelectorAll('#serial-detail .serial-detail-move').length") == 3, 'no máximo 3 movimentos')

    print(' quem está com a unidade')
    page.fill('#serial-search', '007320'); page.wait_for_timeout(700)
    ok(page.evaluate("[...document.querySelectorAll('#serial-detail dt')].some(d=>d.textContent==='Técnico')"), 'unidade com técnico mostra o campo "Técnico"')
    page.fill('#serial-search', '008201'); page.wait_for_timeout(700)
    t = page.inner_text('#serial-detail')
    ok(page.evaluate("[...document.querySelectorAll('#serial-detail dt')].some(d=>d.textContent==='Cliente')") and 'Cliente Teste Silva' in t, 'unidade instalada mostra o campo "Cliente" com o nome do cliente')
    ok('Instalado' in t, 'e o status Instalado')
    page.fill('#serial-search', ''); page.wait_for_timeout(700)

    print(' busca')
    page.fill('#serial-search', '007320'); page.wait_for_timeout(700)
    ok(page.evaluate("document.querySelectorAll('#serials-table tr').length") == 1, 'buscar pelo patrimônio acha 1 unidade')
    ok('007320' in page.inner_text('#serial-detail') and 'MAC' in page.inner_text('#serial-detail'), 'quando a busca acha uma só, o painel já abre sozinho')
    page.fill('#serial-search', 'AA-BB-CC-00-00-02'); page.wait_for_timeout(700)
    ok(page.evaluate("document.querySelectorAll('#serials-table tr').length") == 1, 'buscar pelo MAC acha 1 unidade')
    page.fill('#serial-search', ''); page.wait_for_timeout(700)

    print(' cores dos status')
    ok(page.evaluate("[...document.querySelectorAll('#serials-table .badge')].every(b=>b.dataset.serialStatus)"), 'cada selo de status leva o status verdadeiro')
    colors = page.evaluate("""(statuses)=>{const host=document.querySelector('#serials .serial-catalog-panel');const out={};
      statuses.forEach(s=>{const el=document.createElement('span');el.className='badge';el.dataset.serialStatus=s;host.append(el);
        const c=getComputedStyle(el);out[s]=c.backgroundColor+'|'+c.color;el.remove()});return out}""", UNIQUE)
    ok(len(set(colors.values())) == len(UNIQUE), f'{len(UNIQUE)} status com {len(set(colors.values()))} cores diferentes')

    print(' tamanho')
    top = page.evaluate("document.querySelector('#serials .serial-catalog-panel').getBoundingClientRect().top")
    ok(top < 260, f'a lista começa alto ({top:.0f}px)')
    wrap = page.evaluate("document.querySelector('#serials .serial-catalog-panel .table-wrap').getBoundingClientRect().bottom")
    ok(wrap >= 770, f'a tabela ocupa até o fim da tela ({wrap:.0f}px)')
    ok(page.evaluate("document.documentElement.scrollHeight <= window.innerHeight + 4"), 'a página não ganha barra de rolagem própria')

    w = page.evaluate("window.__writes.length")
    ok(w == 0, f'nenhuma gravação ({w})')
    ok(not errors, f'sem erros de JavaScript {errors[:2]}')
    finish()
