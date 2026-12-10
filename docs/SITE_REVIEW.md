# Revisão do site — 11/09/2026

Foram revisadas a interface pública, as ferramentas, o painel administrativo e as rotas Flask relacionadas. As alterações locais que já existiam foram preservadas.

## Correções aplicadas

| Área | Problema encontrado | Resultado |
| --- | --- | --- |
| Catálogo, builds e artefatos | Falhas de rede deixavam telas vazias ou carregando; respostas HTTP de erro podiam entrar no cache | Validação das respostas, mensagem de falha e botão para tentar novamente |
| Navegação | Abrir um herói a partir de outra seção podia deixar o painel anterior visível | A troca usa o controle central das seções |
| Histórico e links | Fragmentos de URL malformados interrompiam o JavaScript; links diretos de notas eram tratados antes da inicialização | URLs inválidas têm tratamento; notas abrem depois da inicialização; voltar/avançar não dispara dois carregamentos |
| Explorador | Erros de rede sem tratamento, respostas atrasadas, cache indefinido e datas incorretas em inglês | Recuperação de falhas, proteção contra respostas antigas, validade de dez minutos para detalhes e correção das datas |
| Otimizador | Busca digitada e campos de equipamentos importados podiam ser interpretados como HTML | Texto é inserido ou escapado de forma segura |
| Otimizador | Catálogo indisponível provocava repetição sem fim; armazenamento bloqueado derrubava a inicialização | Número limitado de tentativas e funcionamento com armazenamento indisponível |
| GvG | Nomes interpolados em handlers de clique quebravam com apóstrofos | Eventos de feedback vinculados por JavaScript, sem nomes dentro do código HTML |
| Administração | Resposta de outro herói podia preencher o formulário atual; erros de conexão ao salvar não eram tratados; falhas ao resetar eram anunciadas como sucesso | Respostas antigas ignoradas, edições preservadas e confirmação de sucesso apenas após resposta válida |
| Administração | Alterações feitas durante uma gravação podiam perder a marca de pendentes | Cada salvamento mantém a versão dos campos que foi enviada |
| Persistência | Sincronização de inventário escrevia diretamente no arquivo; edições concorrentes não protegiam toda a transação | Inventário escrito em arquivo temporário e substituído atomicamente; transação das edições protegida por trava |
| Validação de API | JSON com tipos inesperados, números não finitos ou campos inválidos podia causar HTTP 500 | Respostas JSON de erro 400/413; limite de 16 MB por requisição e validação de equipamentos/filtros |
| Login | Comparação de credenciais com caracteres acentuados podia lançar exceção | Comparação constante em bytes UTF-8 |
| Proxy de imagens | Validação por sufixo aceitava domínios parecidos; downloads não tinham limite de tamanho ou concorrência | Correspondência exata de domínio/subdomínio, redirecionamentos validados, até oito downloads e 10 MB por imagem |
| Entrega de arquivos | `text/javascript` não era comprimido; `gzip;q=0` não era respeitado; ETag/Vary não distinguiam corretamente representações | Compressão negociada, revalidação correta e reutilização da compressão dos arquivos estáticos |
| Acessibilidade | Menu de ferramentas sem navegação por setas; transição de visibilidade impedia foco imediato | Setas, Home, End e Escape funcionam no menu |
| Dependências | O código de notas usa o parser `lxml`, ausente de `requirements.txt` | Dependência declarada |

## Medição de transferência

Valores da versão corrigida, obtidos no servidor local com gzip nível 6. A comparação é contra os mesmos arquivos sem compressão; não é uma medição de tempo de carregamento ou de desempenho da Cloudflare.

| Arquivo | Sem compressão | Transferência gzip |
| --- | ---: | ---: |
| `public.js` | 330.266 bytes | 89.351 bytes |
| `public.css` | 207.753 bytes | 44.906 bytes |
| `tools.js` | 130.236 bytes | 37.546 bytes |
| **Total** | **668.255 bytes** | **171.803 bytes** |

Redução de aproximadamente **74%**. A compressão de conteúdo estático repetido também é reutilizada no servidor.

## Validação

- **20 testes de backend** aprovados em `tests/test_site.py`, incluindo autorização, JSON inválido, gravação atômica, gravações simultâneas, proxy de imagens, gzip e ETags.
- **17 testes de interface** aprovados em `tests/test_site_browser.cjs`, incluindo falhas de rede, respostas atrasadas, histórico, caracteres HTML, armazenamento bloqueado e salvamento administrativo.
- **18 verificações de layout**: Início, Builds, RTA, Explorador, Artefatos, Notas, Tier Maker, Otimizador e GvG em larguras de 1440 e 390 pixels. Sem erros de JavaScript, falhas HTTP locais ou transbordamento horizontal observados. Nenhum ID HTML duplicado encontrado.
- Testes existentes do motor de builds, filtros, bônus de herói, parser de equipamentos, Garo e endpoints executados com arquivos temporários. O caso legado que exige relatos de GvG foi pulado porque o banco temporário estava vazio.
- Sintaxe de 29 arquivos Python e dos scripts público, ferramentas e administrativo verificada.

As escritas dos testes utilizaram arquivos temporários ou respostas interceptadas. A Loja do Garo continua desabilitada na interface conforme a configuração anterior. A validação foi local; integrações externas não foram testadas exaustivamente nem sob carga de produção.

## Reexecutar

Com as dependências Python do projeto instaladas, a partir da raiz do projeto:

```powershell
python -m unittest tests.test_site -v
```

Para os testes de interface, inicie a cópia descartável do servidor (usa o catálogo já existente em `cache/herodata.json`, sem bot ou agendador):

```powershell
python tests/test_site.py --serve
```

Em outro terminal, com Playwright disponível para Node e Microsoft Edge instalado:

```powershell
node tests/test_site_browser.cjs
```

`SITE_TEST_URL` permite alterar o endereço do servidor de testes e `TEST_BROWSER` permite usar outro canal de navegador suportado pelo Playwright.

## Ativação

As mudanças estão nos arquivos do projeto. Os scripts/CSS têm uma nova versão na URL para invalidar o cache do navegador. **O processo principal do painel não foi reiniciado:** as mudanças em Python exigem reiniciar o servidor web. O bot não precisa ser encerrado para reiniciar apenas o painel.
