# Lote 1 — Visual e uso mais profissional (sem tocar no banco)

Data: 2026-12-06 · Status: aguardando aprovação · Branch: `ui-profissional-lote1`

## Por que
O sistema funciona e tem dados reais, mas passa impressão de básico: menu só com
símbolos (alguns repetidos) que quebra em duas linhas, mais de 100 janelas do navegador
(`alert`) e 19 perguntas (`confirm`), telas que abrem zeradas antes de carregar, ações
de apagar coladas ao lado de Editar, tabelas cortadas no celular, número "Valor total em
estoque" que não diz que a maioria dos itens está sem custo. Queremos que pareça um
sistema profissional **sem arriscar um único dado existente**.

## Regra de ouro (anti-objetivo)
Nenhum dado existente pode ser apagado, alterado ou perdido por causa deste lote.
- Nenhuma alteração no banco (sem SQL, sem migração, sem RPC nova, sem mudar permissões).
- Nenhuma chamada de escrita nova. As existentes continuam idênticas (mesmos RPCs, mesmos argumentos).
- Nada vai para produção sozinho: tudo fica em branch; o deploy só acontece quando o dono aprovar e fizer o merge na `main` (que publica automaticamente na Hostinger).
- Sem dependências novas.

## Objetivos
1. **Navegação**: menu lateral fixo, agrupado, com ícone único e nome em cada item (Operação, Estoque, Empréstimos e equipamentos, Gestão). No celular, menu retrátil com nomes. Mantém todos os `data-view`/`id` atuais (o JS depende deles). Itens `data-admin-only` continuam só para admin.
2. **Avisos e confirmações dentro da tela**: `alert()` vira aviso discreto (toast) que não bloqueia; os 19 `confirm()` viram janela própria. Para exclusões definitivas (comodato, unidade, histórico, movimentação, produto, usuário, colaborador, veículo, fornecedor) a janela mostra o nome do item e exige clicar em um botão vermelho distinto de "Cancelar".
3. **Ações perigosas**: "Apagar"/"Remover" com estilo vermelho discreto e afastadas de "Editar".
4. **Carregamento**: indicador "Carregando…" enquanto os dados da aba chegam, em vez de telas zeradas.
5. **Painel**: o que exige ação hoje (pendências atrasadas, estoque mínimo, ponto de pedido, vencimentos) em destaque. O card "Valor total em estoque" ganha a nota "baseado em X de Y itens com custo cadastrado" — o número em si não muda.
6. **Tabelas no celular**: rolagem horizontal com primeira coluna fixa; sem texto cortado.
7. **Base visual única**: variáveis de cor/tipografia/espaçamento em um arquivo novo carregado por último; mesma identidade (azul, laranja, DM Sans/Space Grotesk).
8. **Acessibilidade**: `aria-label` com o nome em todos os botões de navegação; foco visível.

## Fora do escopo (próximos lotes)
Permissões no banco (custos e dados de clientes por perfil), login individual, fornecedores, limpeza de dados de teste, fila dos 6.752 comodatos pendentes, relatórios, ficha de EPI assinada, mudar qualquer número ou regra de estoque.

## Restrições do ambiente
- Pacotes não podem ser instalados aqui: não há `vite build` nem os testes do projeto (dependem de `rollup`).
- Só existe um banco com este sistema (produção). Não há cópia para teste, e **não vamos usar o banco real para testar**.
- O repositório está clonado só para leitura; para criar a branch no GitHub será preciso conceder acesso de escrita.

## Como vamos verificar (sem banco real)
- `node --check` em todo JS alterado.
- Rodar o app de verdade no Chrome daqui com um **Supabase falso** (módulo substituto com dados inventados), para ver cada aba renderizar, navegar, abrir avisos e janelas de confirmação, em desktop e celular, e conferir que não há erro no console.
- Revisão do diff: nenhuma linha de `.rpc(`/`.from(` alterada; contagem de chamadas de escrita igual antes e depois.
- Capturas de tela antes/depois para o dono ver.
- O que isso não prova: comportamento com os dados reais. Por isso o merge é do dono, depois de olhar a branch, e a reversão é simples (ver abaixo).

## Abordagens consideradas
- **A. Camada nova por cima (escolhida)**: arquivos novos `pro-ui.css` e `pro-ui.js` carregados por último, mais ajustes pontuais no `index.html` e nos 19 `confirm()`. `alert` é substituído em um único ponto. Menor risco, reversível tirando as linhas do `index.html` e os `await` dos 19 pontos.
- **B. Reescrever o front-end em framework**: resultado mais limpo no longo prazo, mas sem poder instalar pacotes nem testar com banco, risco alto para um sistema em uso. Descartada.
- **C. Consolidar os 7 CSS existentes no lugar**: organiza mais, mas sem teste visual automatizado pode quebrar telas silenciosamente. Fica para depois do lote 1, quando a camada nova estiver provada.

## Decisões já tomadas pelo dono
- Começar por visual e uso, sem tocar no banco.
- Testar só com telas renderizadas aqui, sem banco e sem dados reais.
- Regra: não apagar dados existentes.

## Decisões minhas (a conferir)
- Os 19 `confirm()` estão todos dentro de funções `async`, então a troca por `await confirmarNaTela(...)` é mecânica e não muda o fluxo.
- `alert` vira toast por substituição global de `window.alert`; mensagens de erro ficam até o usuário fechar, as de sucesso somem sozinhas.
- Ícones: SVG próprios em linha, sem biblioteca.
- Se a janela de confirmação falhar ao abrir, cai para o `confirm()` nativo, para nunca bloquear uma operação legítima nem executar uma exclusão sem pergunta.

## Reversão
Voltar o `index.html` e os 19 pontos ao estado anterior (um revert do merge) devolve o sistema ao que é hoje. Nenhum dado depende deste lote.

## O que fica para quem constrói
Escolha final dos ícones e do texto dos grupos do menu, espaçamentos, textos das confirmações, e a lista exata de seletores para o estilo das ações perigosas.
