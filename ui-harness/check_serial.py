import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

STATUS = ['disponivel','com_colaborador','com_veiculo','instalacao_termo_pendente','instalado_cliente','emprestado','aguardando_triagem','laboratorio','manutencao','defeito','baixado']
UNIQUE = [s for s in STATUS if s != 'instalacao_termo_pendente']  # "termo pendente" aparece como "Com técnico" (mesmo nome, mesma cor)

with sync_playwright() as p:
    b, page = open_page(p, 1600, 900)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(2500)
    page.evaluate("window.__writes && (window.__writes.length = 0)")
    page.evaluate("document.querySelector('#pro-nav [data-view=serials]').click()"); page.wait_for_timeout(1500)
    print('Serial / MAC')

    print(' linha: Mover + Histórico à vista, resto no ⋯')
    row = '#serials-table tr:first-child'
    ok(page.is_visible(f'{row} [data-move-serial]') and page.is_visible(f'{row} [data-history-serial]'), 'Mover e Histórico continuam à vista')
    ok(not page.is_visible(f'{row} [data-edit-serial]'), 'Editar saiu da frente da linha')
    ok(page.is_visible(f'{row} .pro-row-menu-toggle'), 'o botão ⋯ aparece')
    page.click(f'{row} .pro-row-menu-toggle'); page.wait_for_timeout(300)
    ok(page.is_visible(f'{row} [data-edit-serial]'), 'ao clicar no ⋯ aparece o Editar')
    ok(not page.is_visible(f'{row} [data-delete-serial]'), 'Excluir continua escondido (não liberado)')
    h = page.evaluate("document.querySelector('#serials-table tr:first-child .pro-row-menu-list').getBoundingClientRect().height")
    ok(h > 24, f'o menu tem conteúdo de verdade ({h:.0f}px)')
    page.keyboard.press('Escape'); page.wait_for_timeout(200)

    print(' coluna Identificação')
    heads = [t.strip() for t in page.eval_on_selector_all('#serials .serial-catalog-panel thead th', 'els=>els.map(e=>e.textContent)')]
    ok(heads == ['Item','Identificação','Local / cliente','Status','Ações'], f'colunas: {heads}')
    cell = page.inner_text('#serials-table tr:nth-child(3) td:nth-child(2)')
    ok('007320' in cell and '7C1CF1CA7EE7' in cell and 'TG5241-AAA' in cell, 'Identificação reúne patrimônio, MAC e serial')
    first = page.evaluate("document.querySelector('#serials-table tr:nth-child(3) td:nth-child(2) b').textContent.trim()")
    ok('007320' in first, f'patrimônio em destaque ({first})')

    print(' busca continua funcionando')
    page.fill('#serial-search', '007320'); page.wait_for_timeout(700)
    n = page.evaluate("document.querySelectorAll('#serials-table tr').length")
    ok(n == 1, f'buscar pelo patrimônio acha 1 unidade ({n})')
    page.fill('#serial-search', 'AA-BB-CC-00-00-02'); page.wait_for_timeout(700)
    ok(page.evaluate("document.querySelectorAll('#serials-table tr').length") == 1, 'buscar pelo MAC acha 1 unidade')
    page.fill('#serial-search', ''); page.wait_for_timeout(700)

    print(' cores dos status')
    ok(page.evaluate("[...document.querySelectorAll('#serials-table .badge')].every(b=>b.dataset.serialStatus)"), 'cada selo de status leva o status verdadeiro da unidade')
    colors = page.evaluate("""(statuses)=>{const host=document.querySelector('#serials-table');const out={};
      statuses.forEach(s=>{const el=document.createElement('span');el.className='badge';el.dataset.serialStatus=s;el.textContent=s;host.closest('table').parentElement.append(el);
        const c=getComputedStyle(el);out[s]=c.backgroundColor+'|'+c.color;el.remove()});return out}""", UNIQUE)
    ok(len(set(colors.values())) == len(UNIQUE), f'{len(UNIQUE)} status com {len(set(colors.values()))} cores diferentes')
    ok(colors['defeito'] != colors['baixado'] and colors['instalado_cliente'] != colors['com_colaborador'], 'Defeito ≠ Baixado e Instalado ≠ Com técnico')

    print(' parte de cima mais leve')
    top = page.evaluate("document.querySelector('#serials .serial-catalog-panel').getBoundingClientRect().top")
    ok(top < 250, f'a lista começa mais alto ({top:.0f}px)')
    wrap = page.evaluate("(()=>{const r=document.querySelector('#serials .serial-catalog-panel .table-wrap').getBoundingClientRect();return [r.top,r.bottom]})()")
    ok(wrap[1] >= 800, f'a tabela ocupa até o fim da tela ({wrap[1]:.0f}px)')
    ok(page.evaluate("document.documentElement.scrollHeight <= window.innerHeight + 4"), 'a página não ganha barra de rolagem própria')

    w = page.evaluate("window.__writes.length")
    ok(w == 0, f'nenhuma gravação ({w})')
    ok(not errors, f'sem erros de JavaScript {errors[:2]}')
    finish()
