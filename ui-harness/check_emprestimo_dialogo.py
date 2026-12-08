import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import ok, open_page, finish, sync_playwright

with sync_playwright() as p:
    b, page = open_page(p, 1440, 900)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(2500)
    page.evaluate("document.querySelector('#pro-nav [data-view=loans]').click()"); page.wait_for_timeout(1000)
    page.evaluate("window.__writes && (window.__writes.length = 0)")
    page.evaluate("document.querySelector('#add-loan').click()"); page.wait_for_timeout(800)
    print('Registrar empréstimo')

    # 1. sem corte lateral
    m = page.evaluate("""(()=>{const d=document.querySelector('#loan-dialog');return {cw:d.clientWidth,sw:d.scrollWidth,sl:d.scrollLeft,
      bad:[...d.querySelectorAll('input,select,textarea,label,.split,.transfer-item,button.primary')].filter(e=>{const r=e.getBoundingClientRect(),dr=d.getBoundingClientRect();return r.right>dr.right+1||r.left<dr.left-1}).map(e=>e.tagName+'#'+e.id)}})()""")
    ok(m['sw'] <= m['cw'] + 1 and m['sl'] == 0, f'diálogo não tem rolagem lateral ({m})')
    ok(not m['bad'], f'nenhum campo passa da borda do diálogo ({m["bad"]})')
    title_box = page.evaluate("(()=>{const h=document.querySelector('#loan-dialog h2').getBoundingClientRect(),d=document.querySelector('#loan-dialog').getBoundingClientRect();return h.left>=d.left})()")
    ok(title_box, 'título aparece inteiro')

    # 2. botões de prazo rápido
    quick = page.eval_on_selector_all('#loan-dialog [data-loan-due-hours]', 'els=>els.map(e=>[e.textContent.trim(),e.dataset.loanDueHours,e.type])')
    print('  prazos rápidos:', quick)
    ok([q[0] for q in quick] == ['Hoje', '24 h', '48 h', '1 semana'], 'botões Hoje / 24 h / 48 h / 1 semana')
    ok(all(q[2] == 'button' for q in quick), 'botões de prazo não enviam o formulário')
    issued = page.input_value('#loan-issued-at')
    for label, hours in (('48 h', 48), ('1 semana', 168), ('24 h', 24)):
        page.click(f'#loan-dialog [data-loan-due-hours]:has-text("{label}")'); page.wait_for_timeout(150)
        diff = page.evaluate("""([a,b])=>{const x=new Date(a),y=new Date(b);return Math.round((y-x)/3600000)}""", [issued, page.input_value('#loan-due')])
        ok(diff == hours, f'{label} define o prazo {hours} h depois da retirada (deu {diff} h)')
    page.click('#loan-dialog [data-loan-due-hours]:has-text("Hoje")'); page.wait_for_timeout(150)
    due = page.input_value('#loan-due')
    ok(due[:10] == issued[:10] and due > issued, f'Hoje define o prazo ainda hoje, depois da retirada ({issued} → {due})')
    ok(page.evaluate("!!document.querySelector('#loan-dialog [data-loan-due-hours].active')"), 'o botão escolhido fica marcado')
    page.fill('#loan-due', '2030-01-01T10:00'); page.wait_for_timeout(150)
    ok(not page.evaluate("!!document.querySelector('#loan-dialog [data-loan-due-hours].active')"), 'digitar a data na mão desmarca o botão')

    # 3. busca do equipamento
    ok(page.is_visible('#loan-item-search'), 'campo de busca do equipamento visível')
    n0 = page.evaluate("document.querySelector('#loan-item').options.length")
    page.fill('#loan-item-search', 'zzz-nao-existe'); page.wait_for_timeout(200)
    ok(page.evaluate("document.querySelector('#loan-item').options.length") == 0, 'busca sem resultado esvazia a lista')
    ok('Nenhum' in page.inner_text('#loan-item-details'), 'prévia avisa que nada foi encontrado')
    page.fill('#loan-item-search', 'mf-0001'); page.wait_for_timeout(200)
    ok(page.evaluate("document.querySelector('#loan-item').options.length") == 1, 'busca por serial acha o equipamento')
    page.fill('#loan-item-search', '007999'); page.wait_for_timeout(200)
    ok(page.evaluate("document.querySelector('#loan-item').options.length") == 1, 'busca por patrimônio acha o equipamento')
    page.fill('#loan-item-search', 'fusão'); page.wait_for_timeout(200)
    ok(page.evaluate("document.querySelector('#loan-item').options.length") == 1, 'busca por nome acha o equipamento')
    page.fill('#loan-item-search', ''); page.wait_for_timeout(200)
    ok(page.evaluate("document.querySelector('#loan-item').options.length") == n0, 'limpar a busca devolve a lista inteira')
    page.fill('#loan-item-search', '007999'); page.press('#loan-item-search', 'Enter'); page.wait_for_timeout(300)
    ok(page.evaluate("document.querySelector('#loan-dialog').open"), 'Enter na busca (leitor) não envia o formulário')
    ok(page.evaluate("document.activeElement && document.activeElement.id") == 'loan-collaborator', 'Enter com 1 resultado leva o cursor para o técnico')

    # 4. prévia do item
    t = page.inner_text('#loan-item-details')
    ok('Máquina de fusão' in t and '007999' in t and 'MF-0001' in t, 'prévia mostra nome, patrimônio e serial')
    ok('Almoxarifado Central' in t, f'prévia mostra onde o equipamento está ({t!r})')

    # nada foi gravado, formulário continua válido
    page.select_option('#loan-collaborator', index=1)
    ok(page.evaluate("document.querySelector('#loan-form').checkValidity()"), 'formulário válido com técnico escolhido')
    ok(page.evaluate("(window.__writes||[]).length") == 0, 'nenhuma gravação feita só de abrir/preencher')
    page.screenshot(path='/tmp/Emprestimo-registrar-novo.png')
    ok(not errors, f'sem erros de script ({errors})')
    b.close()
finish()
