# Builds do Samuh

> **Dados de terceiro, fora da licença MIT.** `static/samuh-builds.json` e
> `static/samuh-pecas/` são dados da conta do Samuh, e `static/bba-cup.webp` é
> o logo do torneio Bebam Água Cup, da comunidade dele. Estão no repositório
> com autorização do Samuh, mas ficam fora da licença MIT do projeto: não
> reutilize sem pedir a ele.

## Inventário de equipamentos

### Histórico dos aprimoramentos

O detalhe de cada peça, no inventário e nas builds do personagem, inclui
**Histórico de aprimoramento**: subatributos iniciais, aumentos no +3/+6/+9/+12/+15,
bônus de reforja separados e indicação dos rolls anteriores indisponíveis.
O painel apresenta os valores iniciais em cartões compactos, uma linha do tempo
com os marcos de aprimoramento e os bônus de reforja em verde. A pedido do
usuário, o bloco do atributo modificado, seu selo e a nota explicativa foram
retirados do histórico. O valor atual continua na lista normal de subatributos.
Recuperar o histórico por nível exige um arquivo com
as opções originais; uma nova captura depois da modificação não restaura os
rolls anteriores que o jogo zerou.
`scripts/import_samuh_builds.py` reconstrói o campo público `historico` a partir
de `raw.op` (ou `op`), sem publicar a resposta bruta, IDs ou o código da gema.
As marcas `u` e `c` não contam como aprimoramentos; a quantidade de atributos
iniciais segue a raridade. O importador confere a quantidade de entradas, os
tipos e os totais antes de atribuir um nível a cada aumento.

A modificação zera as entradas anteriores do atributo substituído: esses
valores e o tipo original aparecem como indisponíveis, preservando o restante
do histórico. Arquivos antigos com apenas totais continuam compatíveis e
mostram que o histórico não foi informado. Dados inconsistentes também não
produzem rolls estimados. O JSON atual do Samuh foi preservado: o histórico
será preenchido quando for importado um arquivo dele com as opções originais.

Validação real: bota épica +0 → +3 (Ataque +5%) → +6 (Vida +6%); anel épico
85 → 90 preservando os rolls e acrescentando os bônus `u`; arma épica 75 +15
já modificada com Vida fixa 291 e entradas anteriores zeradas. Outras raridades
seguem a estrutura por raridade do importador, coberta por testes sintéticos;
não foram aprimoradas ao vivo nesta validação. Reforja junto de modificação
e modificações repetidas não foram testadas ao vivo.

`/#samuh/equipamentos`, acessível por **Samuh → Equipamentos**, abre a grade de
consulta inspirada no inventário do jogo: tipos, raridade, conjuntos,
localização, busca por personagem/atributo e ordenação por nível, aprimoramento,
raridade ou pelos 11 atributos de equipamento, em todas as categorias. Ataque,
vida e defesa têm opções separadas para valores fixos e percentuais; também há
velocidade, chance crítica, dano crítico, eficácia e resistência. A seleção por clique ou setas do teclado atualiza a ficha
com o atributo principal, subatributos, marcas de modificação e portador.
Os atributos são ordenados do maior para o menor somando **somente os
subatributos** do mesmo tipo, para todos os atributos: um colar de Vida % principal
sem Vida % rolado vai para o fim (pedido do Taka em 06/10/2026). A busca por nome
de atributo segue a mesma regra. O cartão sempre mostra o atributo principal real;
o valor usado na ordenação aparece na dica ao passar o mouse e no rótulo
acessível. A ficha mantém o principal
e os subatributos discriminados. O portador aparece com retrato e nome, e o filtro de
conjuntos mostra ícone e nome na lista e na opção selecionada, com suporte a teclado.
Pontuação e cadeado só aparecem quando informados, sem inventar dados.
Não existem ações de equipar, vender, excluir ou modificar a conta.

O JSON público atual foi preservado; tem 1.681 peças vinculadas e não inclui
imagens individuais nem itens livres. A tela usa os ícones de slot como reserva
e informa essa cobertura. Carrega inicialmente 56 cartões e permite carregar
mais, com rolagem própria, evitando montar todo o inventário no DOM.
Desktop e celular usam a mesma seleção e filtros; os textos acompanham PT/EN.

Busca usa um índice por snapshot, e cada ordenação é calculada no primeiro uso
e reaproveitada ao mudar de categoria ou filtro; textos traduzidos
são refeitos ao trocar o idioma. Os filtros reutilizam cartões e imagens, ignoram
resultados idênticos e a seleção altera apenas as duas peças envolvidas. O cache
mantém até 224 cartões ou a quantidade que o usuário carregou, se maior, descartando
os antigos que não estão visíveis. Voltar à aba preserva seleção, rolagem e quantidade
carregada. Uma nova importação invalida o índice e a ficha para evitar dados antigos.
No celular, os controles têm pelo menos 44 px de altura, e as barras de rolagem
reservam espaço para evitar que a grade mude de largura.

Medição local com 40 alternâncias entre nível e velocidade, incluindo layout:
8,32 ms → 3,33 ms em média por filtro; 67.280 → 40 normalizações de texto;
56 → 2 alterações de atributos na grade por seleção. O teste usa as 1.681 peças
do arquivo público e não mede a latência da rede. A regressão cobre reutilização,
seleção sem redesenho, retorno à aba e invalidação após troca do snapshot.

O importador `scripts/import_samuh_builds.py` agora inclui, nas próximas
importações explicitamente escolhidas, `equipamentos`, `imagens` e
`conjuntos_equipamentos`. Preserva PNGs de `assets.images` por `imageId`,
valida tamanhos e checksums, usa `currentMain` quando presente e inclui peças
livres sem expor IDs de instância ou campos brutos da conta. Liga os portadores
por ID durante a conversão, publicando apenas nome/cópia. Vínculos não
reconhecidos são indicados, sem atribuir a peça pelo nome.
O parâmetro `incluir_inventario=True` é usado pelo CLI; chamadas antigas da
função que geram só builds continuam compatíveis. A interface também aceita
snapshots antigos, derivando a grade das peças já vinculadas.

```powershell
python scripts/import_samuh_builds.py "caminho/conta-do-samuh.json"
```

Esse comando publica os equipamentos do arquivo escolhido, inclusive livres.
Não foi executado contra o arquivo público nesta alteração. Testes: 14 casos
de navegador do inventário, 21 da ficha Samuh, 19 de navegação geral e 61 testes
Python de rotas/importação, todos passando. Imagens embutidas, dados inválidos,
itens livres, idiomas, recuperação de erro e largura móvel foram verificados.

## Ficha de builds

Acesse `/#samuh`. O painel público usa exclusivamente `static/samuh-builds.json`.
A promoção do visual em 30/09/2026 preservou esse arquivo byte por byte:
SHA-256 `44a89104c40c4b3174dfcb979432c5c5f5ed4d3fa6cd85a2d7dd032bd10cca82`.
Ele continha 263 personagens com build e 286 cópias equipadas (os números
atuais estão no `resumo` do próprio arquivo). Até o export de 31/10/2026,
artefatos, equipamentos exclusivos e imprint não vinham nesse JSON; a tela
não inventa esses campos nem soma bônus ausentes. Seus atributos permanecem
uma referência de nível 60 com equipamentos e conjuntos.

A página reutiliza `templates/public_page.html`, `static/samuh.js` e `static/samuh.css`.
Na ficha pública, o personagem aparece em destaque, com atributos à esquerda,
equipamentos nas laterais e uma lista pesquisável de heróis com build à direita.
Em telas estreitas, a lista passa para baixo da ficha e rola na horizontal.
O painel mantém a mesma altura ao trocar de personagem ou de cópia, com
dimensões próprias para desktop e celular. As colunas de equipamentos têm
recuos simétricos e ficam centralizadas na cena; detalhes longos rolam na
coluna de atributos sem aumentar a moldura ou deslocar os equipamentos.
Equipamentos e artefatos abrem uma janela de consulta, sem deslocar a página.
A animação pausa durante a consulta e retoma ao fechar. A lista lateral é
reutilizada entre personagens e refeita quando o arquivo ou idioma muda.
As seis fichas expandidas de equipamentos só são montadas quando a lista abre.
Busca e filtros reutilizam os cartões e retratos da grade, com índice e ordem
por idioma atualizados quando o catálogo ou o arquivo muda. Voltar à lista
restaura a posição de rolagem e o foco no personagem escolhido. A troca entre
cópias mantém a animação carregada e atualiza os atributos e equipamentos;
selecionar a cópia já ativa não redesenha a ficha. Ao sair da aba, o diálogo é
fechado e o contexto WebGL é liberado. Na página pública, arquivo e catálogo
começam a carregar em paralelo, compartilhando as requisições em andamento.
O nome segue o idioma selecionado, sem subtítulo em inglês. Todas as estrelas
da cópia aparecem: apenas a quantidade de despertares usa a estrela desperta;
as restantes usam a estrela amarela da aba Builds.
O teste do Taka foi retirado: `/interno/builds-taka` e
`/api/interno/builds-taka` retornam 404, inclusive com sessão administrativa.
Não há link para ele no painel. Capturas e arquivos locais não foram publicados.

Para substituir o arquivo público do Samuh, escolha explicitamente o JSON
correto do Samuh e use `python scripts/import_samuh_builds.py "caminho/arquivo.json"`.
Nunca copie uma captura de outra conta para `static/samuh-builds.json`.

Desde o export de 31/10/2026, quando o arquivo é o `conta.json` do extrator
(tem `artifacts`), o importador passa as builds pelo mesmo conversor completo
do `e7_taka_builds` (artefato, exclusivo, imprint e progressão da cópia), sem
as confirmações locais de imprint — elas são da conta do Taka — e sem gravar
em `cache/taka-builds.json`. Ficam só as cópias com peça, e a importação é
recusada se elas não baterem peça por peça com o inventário. Nesse export:
271 cópias com artefato, 120 com exclusivo e 10 com o modo de imprint
confirmado; nas demais o grau aparece e o bônus não é somado. Peça livre sem
atributo principal (três `ecs28*` nesse export) fica fora e é contada em
`resumo.equipamentos_livres_sem_principal`.

O conversor de dados completos de conta permanece disponível localmente
(na raiz do projeto):

```powershell
py -3 -m e7.e7_taka_builds "caminho/conta.json"
```

O mesmo comando aceita o `autosave.json` do otimizador do Fribbels. Esse formato
não traz artefato, imprint nem ícones das peças: a página mostra artefato e
imprint como não informados e usa a arte genérica de cada slot.

A importação grava apenas a visualização em `cache/taka-builds.json`, com troca
atômica. Esse arquivo privado não é servido pelo site. A página pública revalida
os dados ao navegar depois de um minuto; recarregar a página atualiza na hora.
Não escolhe automaticamente arquivos recebidos de testadores.

As cópias de personagens são vinculadas por ID de instância durante a
importação. A visualização guarda equipamentos equipados, ícones PNG,
artefatos e imprint, sem IDs da conta, respostas brutas ou inventário livre.
Imprint não informado aparece como desconhecido. Atributos das peças usam
`currentMain`; o importador calcula a base de cada cópia com seu nível,
estrelas e despertar, somando equipamento, conjuntos e ataque/vida do artefato
antes do arredondamento final. O imprint próprio
ativo e confirmado também entra no total, usando o grau exato e os valores de
`e7_codex.imprints`, compartilhados com a aba Builds. Percentuais de ataque,
defesa e vida incidem sobre a base do herói; o bônus de ataque em dupla aparece
na respectiva linha. O imprint para o time é exibido, sem somar ao próprio herói.
O atributo do equipamento exclusivo também entra no total, pelo valor real
capturado em `exclusiveEquipment[].options`/`raw.op` (ou `stats` normalizado).
O vínculo é por ID de instância, nunca pelo nome ou código do personagem.
Percentuais usam a base e são somados antes do arredondamento final; velocidade
é um valor direto. Opções `ek_c...` identificam a variante da habilidade e
nunca viram atributos. Equipamentos livres ou de outra cópia não são somados.
O exclusivo aparece ao lado do artefato e abre uma consulta com seu atributo e
opção de habilidade. Dados ausentes ou desconhecidos ficam sem bônus, com
aviso; não se usa o mínimo ou máximo do catálogo no lugar do valor capturado.
Passivas e efeitos de habilidades ainda não entram no total. O extrator respeita o limite da cópia do
artefato (15 + 3 por quebra de limite), mesmo se a experiência acumulada passar
desse teto. Exportações antigas precisam ser regeneradas a partir da resposta
salva ou de uma nova captura para corrigir níveis que ultrapassavam esse limite.

O grau e o modo são informações independentes: `imprint.mode` aceita `self`
ou `team`, com `modeStatus=confirmed/calculated`. Ausência ou hipótese de modo
mostra "Modo não confirmado" e não aplica bônus. As opções exatas `raw.opt=1`
(time) e `21` (próprio) foram conferidas no cliente PC com Ras e Muwi. Outras
opções ficam desconhecidas; não se removem dígitos nem se supõe uma máscara de
bits. O importador reavalia `mode=null` de exportações antigas com esse
mapeamento, sem reescrever o JSON original.
O importador também aceita evidências locais em
`cache/extractor_imprint_confirmations.json`, vinculadas ao ID, código, `d` e
`opt` exatos (`rawValue`, `rawOption`, `mode`). Isso permite usar um JSON antigo
sem reescrever a captura. Não reutilize a confirmação se esses valores mudarem.

Progressão é calculada em `app_desktop/extractor_progression.py`, compartilhado
pelo servidor do extrator e por `e7/e7_taka_builds.py`. O servidor exporta
`heroes[].progression` (nível, limite, estrelas, despertar e base; percentuais
em pontos percentuais).
O importador também aceita arquivos anteriores: deriva o nível da experiência
acumulada, usando a coluna da **raridade natural**, com limite de `estrelas × 10`.
Usa a tabela de experiência versionada em `app_desktop/hero_experience.json` e
os atributos de acampamento/despertar do catálogo local. Não exige captura nova.
Ausência de EXP não vira nível 60: o cálculo permanece identificado como
referência e não recebe o rótulo de nível capturado. A página só apresenta os
valores calculados no importador, inclusive a base dos acréscimos em laranja.
Bonificações adicionais já presentes no catálogo são preservadas separadamente
em `bonus_catalogo`, com aviso da árvore de especialização não verificada.

Regressão conferida com a imagem do Muwi: nível 50, cinco estrelas e quatro
despertares; base 764/364/4091 de ataque/defesa/vida, total 1898/664/9305 após
equipamentos, artefato +20 e imprint próprio de eficácia +18%.

Validação:

```powershell
python -m unittest tests.test_taka_builds tests.test_samuh tests.test_site -q
python tests/test_site.py --serve
# Em outro terminal, com Playwright e Edge disponíveis:
node tests/test_builds_game_browser.cjs
node tests/test_samuh_browser.cjs
```

O teste `test_builds_game_browser.cjs` intercepta a requisição do JSON apenas
no próprio navegador, usando a captura privada local para validar os campos
completos. Não altera o arquivo do Samuh em disco. O teste `test_samuh_browser.cjs`
confere o JSON público real. Ambos devem usar o servidor isolado.
