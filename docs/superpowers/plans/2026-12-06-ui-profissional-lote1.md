# Lote 1 — Visual e uso profissional: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deixar o sistema com cara profissional (menu, avisos, confirmações, carregamento, painel, celular) sem tocar no banco nem em nenhum dado existente.

**Architecture:** Camada nova por cima do app atual: `pro-ui.css` e `pro-ui.js` carregados por último, mais ajustes pontuais em `index.html` (menu e nota do painel) e nos 19 `confirm()` de `app.js`. Verificação rodando o app de verdade no Chrome com um Supabase falso (dados inventados) que registra qualquer tentativa de escrita.

**Tech Stack:** JavaScript puro (módulos ES), Vite (só no deploy), CSS, Playwright em Python + Google Chrome para verificar. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-06-ui-profissional-lote1-design.md`

## Global Constraints

- Nenhuma alteração no banco: sem SQL, sem migração, sem RPC nova, sem mudar permissões.
- Nenhuma chamada de escrita nova; os `.rpc(...)`, `.from(...).insert/update/delete/upsert` existentes ficam byte a byte iguais.
- Nada vai para a `main` nem para produção: tudo na branch `ui-profissional-lote1`, sem `git push`.
- Sem dependências novas em `package.json`.
- Manter todos os `data-view`, `data-go`, `data-admin-only`, `data-manager-only` e `id` existentes; itens `data-admin-only` continuam só para admin.
- Identidade: azul `#29668a`/`#173f5b`, laranja `#d87733`, fontes DM Sans e Space Grotesk.
- Se `proConfirm` falhar ao abrir, cair para o `confirm()` nativo; nunca executar uma exclusão sem pergunta.
- Erros de `alert` ficam na tela até fechar; sucessos somem em 5 s.
- Arquivos da verificação ficam em `ui-harness/` (fora do que o Vite publica); capturas em `ui-harness/shots/` ficam no `.gitignore`.

## Review Focus

- Operador (não admin) não vê Usuários nem Extrato no menu novo, em desktop e celular → Tarefa 2.
- Cancelar, Esc ou clicar fora da confirmação equivale a "não": nenhuma escrita é registrada → Tarefa 4.
- `proConfirm` quebrado cai no `confirm()` nativo e o fluxo segue → Tarefa 4.
- Mensagem de erro com `<` e `>` (ex.: texto de erro do servidor) aparece como texto, nunca como HTML → Tarefa 3.
- Vários avisos seguidos e texto muito longo não cobrem a tela nem bloqueiam cliques abaixo → Tarefa 3.
- Celular a 390 px: menu abre e fecha, item ativo acompanha a aba, sem rolagem horizontal da página → Tarefas 2 e 5.

## File Structure

- Create `ui-harness/` — `server.py` (serve o app, troca `import.meta.env` e injeta o mapa de módulos), `stub-supabase.js`, `stub-empty.js`, `fixtures.js`, `shoot.py`, `check_*.py`.
- Create `pro-ui.css` — tokens, menu lateral, avisos, janela de confirmação, carregamento, ações perigosas, tabelas no celular, painel.
- Create `pro-ui.js` — `proToast`, `proConfirm`, menu do celular, faixa "Atenção hoje".
- Modify `index.html` — `<nav>` do `.sidebar` agrupado com ícones SVG, `link`/`script` novos, nota no card de valor.
- Modify `app.js` — helper `askConfirm`, 19 `confirm()` trocados, nota do card de valor em `renderDashboardStockValue`.
- Modify `.gitignore` — `ui-harness/shots/`.

---

### Task 1: Verificação com Supabase falso e capturas "antes"

**Files:**
- Create: `ui-harness/server.py`, `ui-harness/stub-supabase.js`, `ui-harness/stub-empty.js`, `ui-harness/fixtures.js`, `ui-harness/shoot.py`
- Modify: `.gitignore`

**Interfaces:**
- Produces: servidor em `http://localhost:8766/?role=admin|operador` (padrão `admin`). No navegador, `window.__writes: Array<{kind:'rpc'|'insert'|'update'|'delete'|'upsert', target:string, args:any}>` registra toda escrita e `window.__consoleErrors: string[]` os erros de console. `shoot.py <pasta> ` grava `<pasta>/<largura>-<aba>.png` para as 13 abas (`data-view`) em 1440 e 390 px e imprime `ERROS: n` e `ESCRITAS: n`.

- [ ] **Step 1:** `server.py`: `http.server` em Python que serve a raiz do repositório, mapeia `/digitus-*.png`, `/og.png` para `public/`, troca `import.meta.env` por `({VITE_SUPABASE_URL:'http://stub',VITE_SUPABASE_PUBLISHABLE_KEY:'stub'})` em todo `.js` servido e injeta no `index.html` um `<script type="importmap">` apontando `@supabase/supabase-js` → `/ui-harness/stub-supabase.js` e `read-excel-file/browser` → `/ui-harness/stub-empty.js`, mais um script que preenche `window.__consoleErrors`.
- [ ] **Step 2:** `stub-supabase.js`: exporta `createClient()` com `auth.getSession/onAuthStateChange/signOut/getUser` devolvendo uma sessão falsa (papel vindo de `?role=`), `from(table)` encadeável (`select, order, range, eq, neq, in, ilike, or, is, gte, lte, not, limit, abortSignal, single, maybeSingle`, `then`) que devolve `fixtures[table] ?? []` com `count`, `rpc(name,args)` e `functions.invoke`. `insert/update/delete/upsert` e `rpc` registram em `window.__writes` e respondem `{data:null,error:null}`.
- [ ] **Step 3:** `fixtures.js`: dados **inventados** (nunca copiados do banco real) para `profiles, products, movements, serial_items, serial_movements, collaborators, vehicles, stock_locations, suppliers, receipts, receipt_items, client_loans, tool_loans, technician_pendencies, technician_pending_items, technician_pending_events, inventory_sessions, inventory_counts, material_requests, dashboard_reminders`: ~12 produtos (alguns com custo 0), 2 pendências atrasadas, 1 estoque mínimo, 3 colaboradores, 2 veículos.
- [ ] **Step 4:** `shoot.py` com Playwright (`/usr/bin/google-chrome`, `--no-sandbox`): abre cada aba com `document.querySelector('.sidebar .nav-link[data-view="X"]').click()` via `page.evaluate` (independe do menu estar visível ou em gaveta), espera 800 ms, salva a captura; ao final imprime `ERROS: n` (de `__consoleErrors`) e `ESCRITAS: n` (de `__writes`).
- [ ] **Step 5:** Rodar `python3 ui-harness/server.py &` e `python3 ui-harness/shoot.py ui-harness/shots/antes`. Esperado: 26 imagens, `ESCRITAS: 0`. Se houver erro de console por dado de teste faltando, completar `fixtures.js` até `ERROS: 0`. Registrar o que sobrou como "erros que já existiam".
- [ ] **Step 6:** Commit `chore: ambiente de verificação com Supabase falso`.

### Task 2: Menu lateral agrupado

**Files:**
- Create: `pro-ui.css`, `pro-ui.js`, `ui-harness/check_nav.py`
- Modify: `index.html` (`<nav aria-label="Navegação principal">` dentro de `.sidebar`; `<head>`; script no fim)

**Interfaces:**
- Produces: `pro-ui.css` (carregado depois de `serial-catalog.css`) e `pro-ui.js` (`<script type="module" src="pro-ui.js">` **antes** de `app.js`). Menu do celular alterna a classe `pro-menu-open` em `<body>` pelo botão `#pro-menu-toggle` (criado por `pro-ui.js`, `aria-expanded` e `aria-controls="pro-nav"` corretos).

- [ ] **Step 1:** `check_nav.py`: com `?role=admin` confirma 13 botões `.sidebar .nav-link`, cada um com texto visível e `svg.nav-icon`, ícones todos diferentes (comparar o `d` do `path`), 4 títulos `.nav-group-title`, nenhuma quebra de linha do menu em 1440 px (altura do `nav` ≤ altura da janela), `main` sem sobreposição com o menu. Com `?role=operador` confirma que `[data-view=users]` e `[data-view=statement]` não estão visíveis. Em 390 px confirma que `#pro-nav` está fora da tela até clicar em `#pro-menu-toggle`, que abre mostrando os nomes e fecha ao escolher uma aba, e que `document.documentElement.scrollWidth <= 390`.
- [ ] **Step 2:** Rodar `python3 ui-harness/check_nav.py`; esperado: FALHA (menu atual não tem ícones/nomes/grupos).
- [ ] **Step 3:** Em `index.html`, reescrever o `<nav>` do `.sidebar` com id `pro-nav` e os grupos: **Operação** (dashboard, movement, receipts), **Estoque** (products, serials, laboratory, inventory), **Empréstimos e equipamentos** (loans, client-loans, epis), **Gestão** (registry, users, statement). Cada botão mantém `class="nav-link"`, `data-view` e `data-admin-only`/`hidden` atuais, ganha um `<svg class="nav-icon">` próprio em linha e `<span>` com o nome. Manter o `.side-rail` como está (já escondido).
- [ ] **Step 4:** `pro-ui.css`: `.app-shell` em duas colunas (menu de 248 px fixo à esquerda, altura da tela, rolagem própria; conteúdo à direita), marca no topo e conta no rodapé, item ativo em laranja, títulos de grupo discretos. Até 850 px o menu vira gaveta (`translateX(-100%)`, aberta com `body.pro-menu-open`) com barra superior e botão. Declarar em `:root` as variáveis `--pro-blue`, `--pro-blue-dark`, `--pro-orange`, `--pro-line`, `--pro-text`, `--pro-radius` com os valores da identidade.
- [ ] **Step 5:** `pro-ui.js`: cria `#pro-menu-toggle`, alterna `pro-menu-open`, fecha ao clicar em item do menu ou fora, e com Esc.
- [ ] **Step 6:** Rodar `check_nav.py` (esperado: PASSA) e `shoot.py ui-harness/shots/depois`; olhar 1440 e 390 px do Painel.
- [ ] **Step 7:** Commit `feat: menu lateral agrupado com ícones e nomes`.

### Task 3: Avisos na tela no lugar de `alert()`

**Files:**
- Modify: `pro-ui.js`, `pro-ui.css`
- Test: `ui-harness/check_toast.py`

**Interfaces:**
- Produces: `window.proToast(message: string, kind?: 'info'|'success'|'error'): void` e `window.alert = (message?: unknown) => undefined` (continua devolvendo `undefined`, pois `app.js` usa `return alert(...)`). Container `#pro-toasts` com `role="status"` e `aria-live="polite"`. Tipo inferido quando omitido: `error` se casar `/não foi possível|erro|apenas administradores|falha|selecione|preencha|inválid/i`; `success` se casar `/sucesso|importad|salv|conclu|registrad/i`; senão `info`.

- [ ] **Step 1:** `check_toast.py`: via `page.evaluate`, `alert('<img src=x onerror=window.__xss=1>')` não cria elemento `img` nem define `__xss` e mostra o texto literal; `alert('Importado com sucesso.')` some em ~5 s; `alert('Não foi possível salvar.')` continua após 6 s e fecha no botão "Fechar"; 8 avisos seguidos mantêm no máximo 4 visíveis (os mais antigos saem); clicar num botão por baixo do container funciona (`pointer-events:none` no container, `auto` nos avisos); `alert()` devolve `undefined`.
- [ ] **Step 2:** Rodar `check_toast.py`; esperado: FALHA.
- [ ] **Step 3:** Implementar `proToast` com `textContent` (nunca `innerHTML`), botão "Fechar", limite de 4, e `window.alert = message => { proToast(String(message ?? '')); }`.
- [ ] **Step 4:** Estilos em `pro-ui.css`: canto superior direito (desktop) / inferior (celular), borda colorida por tipo, largura máxima de 420 px, texto longo com quebra e `max-height` com rolagem.
- [ ] **Step 5:** Rodar `check_toast.py` (PASSA) e `shoot.py` com `ERROS: 0 · ESCRITAS: 0`.
- [ ] **Step 6:** Commit `feat: avisos na tela no lugar das janelas do navegador`.

### Task 4: Confirmações na tela nos 19 pontos de `confirm()`

**Files:**
- Modify: `pro-ui.js`, `pro-ui.css`, `app.js` (linhas 706, 1315, 1322, 1534, 2247, 2261, 2619, 2940, 3061, 3071, 3079, 3087, 3097, 3105, 3115, 3123, 3135, 3147, 3415)
- Test: `ui-harness/check_confirm.py`

**Interfaces:**
- Produces em `pro-ui.js`: `window.proConfirm(message: string, options?: {title?: string, confirmLabel?: string, danger?: boolean}): Promise<boolean>`. `danger` padrão: verdadeiro se a mensagem casar `/definitivamente|apagar|excluir|remover|não pode ser desfeita/i`; nesse caso rótulo padrão "Sim, excluir", foco inicial em "Cancelar" e botão vermelho. Senão rótulo "Confirmar". Esc, clique fora e "Cancelar" resolvem `false`.
- Produces em `app.js` (logo após `const $ = ...`): `const askConfirm = (message: string, options?: object): Promise<boolean>` que usa `window.proConfirm` e, se ele não existir ou lançar erro, devolve `confirm(message)`.

- [ ] **Step 1:** `check_confirm.py` (aba Cadastros, papel admin, Supabase falso): clicar `Remover` num colaborador abre `dialog#pro-confirm-dialog` com o nome na mensagem e foco em "Cancelar"; "Cancelar", Esc e clique fora deixam `__writes` vazio; "Sim, excluir" registra exatamente 1 escrita (a existente de `deleteCollaborator`); "Desativar" (não perigoso) mostra botão "Confirmar" azul; com `window.proConfirm = () => { throw new Error('x') }` o `confirm()` nativo é chamado (interceptar `page.on('dialog')`) e o fluxo segue.
- [ ] **Step 2:** Rodar `check_confirm.py`; esperado: FALHA.
- [ ] **Step 3:** Implementar `proConfirm` com `<dialog>` criado uma vez, texto por `textContent`, e `askConfirm` em `app.js`.
- [ ] **Step 4:** Em `app.js`, trocar cada `confirm(` dos 19 pontos por `await askConfirm(`. Todas as funções envolvidas já são `async` (conferido); nas condições compostas como `if (!item || !confirm(...)) return;` usar `if (!item || !(await askConfirm(...))) return;`. Nenhuma outra linha desses blocos muda.
- [ ] **Step 5:** Estilos da janela em `pro-ui.css` seguindo `<dialog>` existentes (cantos, sombra, botão `.danger` vermelho distinto de "Cancelar").
- [ ] **Step 6:** `node --check app.js pro-ui.js`; rodar `check_confirm.py` (PASSA) e conferir `git diff app.js` contém apenas `confirm(`→`await askConfirm(` e o helper.
- [ ] **Step 7:** Commit `feat: confirmações na tela nos pontos de exclusão e ação`.

### Task 5: Carregamento, ações perigosas e tabelas no celular

**Files:**
- Modify: `pro-ui.css`
- Test: `ui-harness/check_polish.py`

**Interfaces:**
- Consumes: `prepareActiveView` já define `aria-busy="true"` e `inert` na `section.view` enquanto carrega (`app.js:234`); todos os botões de exclusão usam a classe `.danger-button`.

- [ ] **Step 1:** `check_polish.py`: atrasar as respostas do Supabase falso em 1,5 s e confirmar que, enquanto `section.view.active[aria-busy="true"]`, existe o texto "Carregando…" visível sobre a aba e que ele some depois; confirmar que `.danger-button` tem cor vermelha e margem esquerda ≥ 8 px em relação ao vizinho; em 390 px, `.table-wrap` tem `overflow-x:auto`, a primeira coluna é `position:sticky` e `document.documentElement.scrollWidth <= 390`, nas abas Produtos, Serial/MAC, Movimentações e Comodatos.
- [ ] **Step 2:** Rodar; esperado: FALHA.
- [ ] **Step 3:** CSS: `.view[aria-busy="true"]::before` com faixa "Carregando…" e esqueleto discreto; `.danger-button` contornado em vermelho, fundo transparente, separado do botão vizinho; tabelas em celular com rolagem horizontal e primeira coluna fixa; contorno visível de foco (`:focus-visible`, 2 px laranja) em botões, links, campos e itens do menu (o teste confirma `outline-width ≥ 2px` ao focar um botão do menu com Tab).
- [ ] **Step 4:** Rodar `check_polish.py` (PASSA) e `shoot.py`; olhar Produtos e Comodatos em 390 px.
- [ ] **Step 5:** Commit `feat: indicador de carregamento, ações perigosas e tabelas no celular`.

### Task 6: Painel com "Atenção hoje" e nota no valor do estoque

**Files:**
- Modify: `index.html` (card `#dashboard-value-card`), `app.js` (`renderDashboardStockValue`, ~linha 322), `pro-ui.js`, `pro-ui.css`
- Test: `ui-harness/check_dashboard.py`

**Interfaces:**
- Consumes: contadores `#dashboard-minimum-count`, `#dashboard-reorder-count`, `#dashboard-expiry-count`, `#dashboard-overdue-loan-list-count` e `[data-deadline-total="overdue"]` (pendências atrasadas, de `dashboard-view.js`).
- Produces: `<small id="dashboard-value-note">` dentro do card de valor, preenchido por `renderDashboardStockValue` com `Baseado em X de Y itens com custo cadastrado` (X = produtos ativos com `average_cost > 0`, Y = produtos ativos); `<section id="pro-attention">` antes de `.cards`, atualizada por `MutationObserver` sobre os contadores, mostrando só os itens com valor > 0 (cada um clicável para a mesma aba do card correspondente).

- [ ] **Step 1:** `check_dashboard.py` com as fixtures (12 produtos, 5 com custo): nota exibe `Baseado em 5 de 12 itens com custo cadastrado`; o número do valor total é idêntico ao calculado a partir das fixtures (soma de `stock × average_cost`); `#pro-attention` lista as 2 pendências atrasadas e o estoque mínimo, e fica oculta quando todos os contadores são 0; operador não vê o card de valor nem a nota.
- [ ] **Step 2:** Rodar; esperado: FALHA.
- [ ] **Step 3:** Implementar a nota (somente leitura de `state.products`) em `renderDashboardStockValue` e o marcado em `index.html`; implementar `#pro-attention` em `pro-ui.js` e estilos.
- [ ] **Step 4:** Rodar `check_dashboard.py` (PASSA), `node --check`, `shoot.py` (`ESCRITAS: 0`).
- [ ] **Step 5:** Commit `feat: painel com atenção de hoje e nota no valor do estoque`.

### Task 7: Auditoria final e entrega para aprovação

**Files:** nenhum arquivo de produto.

- [ ] **Step 1:** Auditoria do diff contra `14880e2`: `git diff 14880e2 -- app.js` só contém o helper `askConfirm`, os 19 `confirm(`→`await askConfirm(` e a nota do valor; `git diff 14880e2 -- . ':!ui-harness' ':!docs' | grep -E '^[+-].*(\.rpc\(|\.from\(|\.insert\(|\.update\(|\.delete\(|\.upsert\()'` não imprime nada; `package.json` e `package-lock.json` sem diferença; nenhum `.sql` alterado.
- [ ] **Step 2:** Rodar todos os `check_*.py`, `node --check` em todo JS alterado e `shoot.py ui-harness/shots/depois` (`ERROS` igual ao de "antes" ou menor, `ESCRITAS: 0`).
- [ ] **Step 3:** Montar comparativo antes/depois (Painel, Produtos, Movimentações, Comodatos; 1440 e 390 px) e mostrar ao dono, com a lista do que não foi provado (comportamento com dados reais).
- [ ] **Step 4:** Não publicar nada. Perguntar ao dono se aprova; só então pedir acesso de escrita ao repositório, abrir PR da branch `ui-profissional-lote1` (sem merge) e explicar que o merge na `main` publica automaticamente.
