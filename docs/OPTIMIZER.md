# Otimizador de builds — cálculos e velocidade

Atualização de 13/09/2026. A prioridade desta revisão é a precisão dos cálculos e a velocidade da busca no site existente.

## Alterações entregues

- Cálculo com bônus fixos, percentuais sobre a base e multiplicadores finais separados. Os percentuais dos equipamentos continuam incidindo sobre a base original do herói.
- Filtros mínimos e máximos inclusivos usam os mesmos valores inteiros exibidos na tabela. Um mínimo de 250,5 exige pelo menos 251 na tabela; um máximo de 250 aceita um valor bruto de 250,9 antes da truncagem.
- Métricas compostas preservam os valores intermediários e os truncamentos da referência: por exemplo, dano por velocidade parte do dano já truncado. Crítico e dano crítico recebem os limites da fórmula de comparação.
- Busca com limites conservadores, vetores NumPy e avaliação em blocos. Ramos só são descartados quando não podem satisfazer os filtros ou melhorar os melhores resultados encontrados.
- Busca inicial curta para encontrar candidatos viáveis quando há múltiplas metas. Ela ajuda a iniciar o ranking, mas não elimina equipamentos da busca completa nem certifica a solução sozinha.
- Execução assíncrona, progresso e cancelamento. Trocar personagem, filtros, inventário ou aba invalida respostas antigas, inclusive quando a primeira solicitação ainda aguarda resposta.
- Seleção de cópias do mesmo personagem, identificação das peças equipadas, proteção de outros heróis e opção de manter o equipamento atual.
- Editor de bônus e configurações salvas por personagem/cópia no navegador. O arquivo bruto pode não trazer artefato, imprint, exclusivo ou passivas consolidadas: confira esses campos antes de comparar com o jogo.
- Painel local reiniciado pelo supervisor existente e validado em `127.0.0.1:8711`. O Waitress 3.0.2, já previsto nas dependências mas ausente do ambiente, foi instalado e confirmado como servidor ativo. A busca assíncrona também foi conferida nesse serviço.

## Comparação medida neste computador

Inventário autorizado `gear.txt`, com 2.795 equipamentos. Mesma entrada, ordenação por velocidade, até 25 resultados, peças 85+ e +15 e inclusão de itens travados. Tempos de uma execução por cenário, medidos no motor Python, sem rede ou renderização. A carga do computador pode alterar os tempos.

| Cenário | Motor anterior do site | Motor atualizado | Qualidade do resultado |
| --- | --- | --- | --- |
| Ran: Velocidade, SPD ≥ 280 | 12,7473 s, parcial | 0,2839 s, confirmado | Melhor SPD: 320 → 322 |
| Achates: Velocidade + Vida, SPD ≥ 240, HP ≥ 18.000, RES ≥ 100 | 12,7270 s, parcial | 12,0032 s, parcial | Melhor SPD encontrada: 255 → 270 |

No cenário Ran, a execução ficou aproximadamente **45 vezes mais rápida**, com resultado melhor e confirmado. Foram avaliadas 14.910 combinações completas; as demais foram descartadas por limites seguros. O número de combinações possíveis inclui o espaço anterior à poda por atributos.

No cenário Achates, a busca atual encontrou três resultados válidos antes de atingir o prazo. Ainda não há prova de que SPD 270 seja o máximo do inventário. Esse cenário demonstra que metas combinadas continuam sendo mais difíceis.

Em um inventário sintético pequeno, a versão anterior levou 0,0419 s e a nova 0,0484 s, ambas com melhor SPD 308. A preparação tem custo e não há ganho garantido em todos os tamanhos de inventário.

**Esses números comparam duas versões deste site. Não foi executado um benchmark contra o aplicativo Fribbels ou seu motor com GPU.**

Reprodução a partir da pasta do projeto, usando o Python com as dependências de `requirements.txt`:

```powershell
python scripts/benchmark_optimizer.py '<pasta do inventário>\gear.txt' --caso ran
python scripts/benchmark_optimizer.py '<pasta do inventário>\gear.txt' --caso achates
```

Para comparar uma cópia anterior do motor, acrescente `--motor-anterior caminho\e7_optimizer.py`. A cópia usada nesta revisão ficou em `scratch/optimizer_antes.py`; `scratch` não é versionado. O benchmark só lê o arquivo e imprime métricas, sem alterar as peças.

## O que significa a conclusão

“Melhores resultados confirmados” significa que a busca provou o ranking dos resultados retornados. Não exige enumerar cada combinação: basta provar que os ramos restantes não conseguem superá-los. Builds empatadas na métrica podem ter equipamentos diferentes entre execuções; não há um segundo critério de desempate garantido.

“Busca incompleta” significa que houve interrupção por tempo, memória ou cancelamento. Os resultados apresentados atendem aos filtros, mas podem existir builds melhores. O prazo padrão é 12 segundos; o limite de pares pré-calculados é 500.000. Nenhum desses limites é convertido silenciosamente em uma confirmação.

O contador de aprovadas é exibido como “pelo menos” quando não representa todas as combinações válidas. A busca assíncrona admite duas execuções simultâneas no processo e uma por sessão. Requisições excedentes recebem 429. O endpoint síncrono antigo continua disponível por compatibilidade.

## Validação

- 54 testes de servidor e cálculos passaram: `python -m unittest tests.test_optimizer tests.test_optimizer_jobs tests.test_site tests.test_samuh`.
- O oráculo enumera todas as 729 combinações de inventários pequenos e compara o ranking dos oito atributos e dez métricas. Há testes de conjuntos, bônus, limites inclusivos, candidatos iniciais, proteção de peças, cancelamento, prazo, memória e isolamento de sessões.
- 7 testes de navegador específicos do otimizador e 17 regressões gerais passaram: `node tests/test_optimizer_browser.cjs` e `node tests/test_site_browser.cjs`, usando Playwright contra `python tests/test_site.py --serve`. Todos os comandos rodam a partir da raiz do projeto.
- As verificações legadas `testar_otimizador()` e `testar_motor_fribbels()` também passaram. As rotinas de GvG/Garo que escrevem dados reais não foram executadas nessa validação.
- Conferência visual com o inventário real: Ran com 25 resultados, SPD 322 e indicação de ranking confirmado. A interface também foi testada com largura de 390 pixels e armazenamento local bloqueado.

## Escopo e diferenças ainda existentes

Esta revisão melhora o cálculo e a busca com o equipamento existente. Ainda não constitui paridade completa com o Fribbels: faltam simulação integrada de reforja e gemas na busca combinatória, cálculo específico de S1/S2/S3, aceleração por GPU e fluxo equivalente de salvar/equipar builds. A rotina legada de sugestão de gemas continua separada.

Os valores base usam o catálogo local de nível 60 totalmente desperto. Bônus ausentes no arquivo começam em zero e exigem conferência no editor. Métricas de dano são indicadores de comparação, não simulações completas de combate. Penetração usa o alvo padrão de 1.500 de defesa e Fúria usa sua condição ativa; não há editor dessas condições nesta versão.

O inventário fica salvo no navegador. Ao buscar, as peças são enviadas ao servidor deste site e processadas em memória, sem gravação do inventário em arquivo. Resultados assíncronos são privados à sessão, limitados e expiram após 180 segundos, com limpeza ao acessar o gerenciador novamente.

## Referências consultadas

- [Fribbels Epic 7 Optimizer — funcionalidades e uso](https://github.com/fribbels/Fribbels-Epic-7-Optimizer).
- [StatCalculator.java — fórmulas, bônus e truncamentos](https://github.com/fribbels/Fribbels-Epic-7-Optimizer/blob/main/backend/src/main/java/com/fribbels/core/StatCalculator.java).
- [OptimizationRequestHandler.java — busca e execução com GPU](https://github.com/fribbels/Fribbels-Epic-7-Optimizer/blob/main/backend/src/main/java/com/fribbels/handler/OptimizationRequestHandler.java).
- [reforge.js — regras de reforja](https://github.com/fribbels/Fribbels-Epic-7-Optimizer/blob/main/app/js/lib/reforge.js).

Fórmulas consultadas em 13/09/2026. O novo motor usa float64; não promete reproduzir todos os efeitos de arredondamento de float32 do Java em valores limítrofes. Os testes conferem fórmulas e ranking, mas não equivalem a um teste cruzado completo com o executável Fribbels.
