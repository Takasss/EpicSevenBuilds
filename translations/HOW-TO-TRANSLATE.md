# Tradução do compêndio de Epic Seven para pt-BR

Você vai traduzir o texto de habilidades, equipamentos exclusivos e artefatos
de Epic Seven, do inglês para o **português do Brasil**. O texto sai num site
de referência de PvP, onde a pessoa consulta o que a habilidade faz antes de
montar um time.

Trabalhe em lotes. Cada lote é um arquivo JSON com o texto em inglês na chave
e o valor em branco:

```json
{
 "**Increases Attack** by {{variable}}.": "",
 "Attacks the enemy with a staff.": ""
}
```

Você devolve **o mesmo arquivo com os valores preenchidos**. Não mexa nas
chaves — nem um espaço, nem a pontuação. A chave é o que casa a tradução com o
texto no site; se ela mudar, a tradução simplesmente nunca aparece.

---

## 1. As quatro regras que não podem quebrar

Estas não são preferência de estilo. Se qualquer uma falhar, o lote é
rejeitado pelo validador.

### 1.1 `{{variable}}` é sagrado

`{{variable}}` é um número que o site injeta na hora (8%, 20 turnos, 1.500 de
dano). Ele precisa aparecer na tradução **a mesma quantidade de vezes** e na
**mesma ordem lógica**, porque os valores são consumidos em sequência.

```
EN: Increases Attack by {{variable}} and Defense by {{variable}}.
PT: Aumenta o Ataque em {{variable}} e a Defesa em {{variable}}.   ✅
PT: Aumenta a Defesa em {{variable}} e o Ataque em {{variable}}.   ❌ inverteu os valores
PT: Aumenta o Ataque e a Defesa em {{variable}}.                   ❌ perdeu um
```

Nunca escreva um número no lugar de `{{variable}}`, e nunca traduza a palavra
"variable".

### 1.2 Os marcadores `**`, `++` e `--` continuam envolvendo o mesmo trecho

O jogo marca os termos que aparecem coloridos na tela:

| marcador | o que é | cor no site |
|---|---|---|
| `**assim**` | efeito comum / termo em destaque | branco em negrito |
| `++assim++` | buff (efeito bom) | verde |
| `--assim--` | debuff (efeito ruim) | vermelho |

Mantenha o mesmo par ao redor do **termo traduzido correspondente**, não na
mesma posição da frase.

```
EN: has a {{variable}} chance to --burn-- for 1 turn
PT: há {{variable}} de chance de causar --queimadura-- por 1 turno   ✅
PT: há {{variable}} de chance de causar queimadura por 1 turno       ❌ perdeu o marcador
PT: --há {{variable}} de chance de causar queimadura-- por 1 turno   ❌ marcou a frase toda
```

O validador conta os marcadores: se o original tem quatro `**`, a tradução
precisa ter quatro `**`.

### 1.3 Quebras de linha (`\n`) se mantêm

Algumas descrições têm dois parágrafos separados por `\n`. Preserve.

### 1.4 O glossário manda

`glossary_pt.json` traz **273 termos travados** — nomes de buff, debuff,
efeito e rótulos de aprimoramento. Esses termos já estão em uso no site, com
ícone e tooltip próprios. Sempre que um deles aparecer no texto, use
**exatamente** a tradução do glossário.

```json
"Increase Combat Readiness": "Aumenta a Prontidão de Combate",
"Decrease Defense": "Reduz Defesa",
"Stealth": "Furtividade"
```

Se o texto disser "increases Combat Readiness", escreva "aumenta a Prontidão
de Combate" — não "aumenta a prontidão", não "aumenta o CR", não "enche a
barra".

---

## 2. Vocabulário fixo

Além do glossário, estes termos aparecem o tempo todo e precisam sair sempre
iguais:

| inglês | português |
|---|---|
| Attack / Defense / Health / Speed | Ataque / Defesa / Vida / Velocidade |
| Critical Hit Chance | Chance de Acerto Crítico |
| Critical Hit Damage | Dano Crítico |
| Critical Hit Resistance | Resistência a Crítico |
| Effectiveness | Eficácia |
| Effect Resistance | Resistência a Efeitos |
| Combat Readiness | Prontidão de Combate |
| Dual Attack | Ataque Duplo |
| Evasion / Hit Chance | Evasão / Chance de Acerto |
| Penetration | Penetração |
| max Health | Vida máxima |
| caster | lançador |
| ally / allies | aliado / aliados |
| enemy / enemies | inimigo / inimigos |
| turn | turno |
| buff / debuff | buff / debuff (não traduzir) |
| Soul | alma |
| Soulburn | queima de alma |
| barrier | barreira |
| stealth | furtividade |
| damage dealt | dano causado |
| damage suffered / taken | dano recebido |
| non-attack skill | habilidade sem ataque |
| extra attack / extra turn | ataque extra / turno extra |
| Single Attack | ataque simples |
| Elite or Boss monster | monstro de Elite ou Chefe |
| injuries | ferimentos |
| to stack | acumular |
| to dispel | dissipar |
| to cleanse | remover (debuff) |

**buff e debuff ficam em inglês de propósito.** É como o jogador brasileiro de
Epic Seven fala, e o site inteiro já usa assim.

### Frases de rodapé que se repetem muito

Traduza sempre igual — elas aparecem em dezenas de textos:

| inglês | português |
|---|---|
| Can only be activated once per turn. | Só pode ser ativado uma vez por turno. |
| Can only be activated once every N turns. | Só pode ser ativado uma vez a cada N turnos. |
| Effect does not stack with other Artifacts of the same name. | O efeito não acumula com outros artefatos de mesmo nome. |
| This Artifact's skill effect can only apply to one Hero within a team. | O efeito deste artefato vale para um só herói do time. |
| When more than one damage reduction effect is granted, only the strongest effect is applied. | Quando há mais de um efeito de redução de dano, só o mais forte vale. |
| Damage dealt increases proportional to the caster's max Health. | O dano causado aumenta conforme a Vida máxima do lançador. |
| The skill effect of this Artifact does not increase when enhanced. | O efeito deste artefato não aumenta com o aprimoramento. |

---

## 3. Estilo

- **Português direto, voz ativa, presente do indicativo.** "Ataca o inimigo",
  não "irá atacar" nem "atacará".
- **Sem inventar sujeito.** O jogo escreve "Attacks the enemy" sem sujeito;
  mantenha "Ataca o inimigo".
- **Não explique, não resuma, não melhore.** Se o original é confuso, a
  tradução é confusa igual. Isso é ficha técnica, não texto de blog.
- **Não invente números.** Se o original diz 50%, é 50%.
- **Erro de digitação do original se traduz pelo sentido.** Aparecem coisas
  como "Increaes Attack", "decreasess", "streangth". Traduza o que se quis
  dizer, sem replicar o erro.
- **Nome próprio de herói, habilidade e artefato não se traduz.** "Increases
  damage dealt by Ambush" vira "Aumenta o dano causado por Ambush".
- **Nome de carta de tarô se traduz** (aparecem em artefatos): "IV. The
  Emperor" → "IV. O Imperador", "III. The Empress" → "III. A Imperatriz".

---

## 4. Exemplos completos

```
EN: **Increases Attack** by {{variable}}. At the end of the turn, when the caster
    has a debuff, **increases Combat Readiness** by {{variable}} and grants
    ++stealth++ for 2 turns.

PT: **Aumenta o Ataque** em {{variable}}. No fim do turno, se o lançador estiver
    com um debuff, **aumenta a Prontidão de Combate** em {{variable}} e concede
    ++furtividade++ por 2 turnos.
```

```
EN: **Increases Attack** by 10%. If a non-critical hit is made when attacking,
    has a {{variable}} chance to --burn-- for 1 turn. Can only be activated once
    per turn.

PT: **Aumenta o Ataque** em 10%. Se o ataque não for crítico, há {{variable}} de
    chance de causar --queimadura-- por 1 turno. Só pode ser ativado uma vez por
    turno.
```

```
EN: **Dispels one debuff** from all allies and **recovers** {{variable}} of each
    ally's max Health after using a non-attack skill. Can only be activated once
    every 3 turns.

PT: **Remove um debuff** de todos os aliados e **recupera** {{variable}} da Vida
    máxima de cada um após usar uma habilidade sem ataque. Só pode ser ativado
    uma vez a cada 3 turnos.
```

---

## 5. O que entregar

O mesmo JSON, com todos os valores preenchidos. Nada de comentário, nada de
markdown em volta, nada de chave a mais ou a menos. Só o objeto:

```json
{
 "texto original em inglês": "tradução em português",
 "outro texto original": "outra tradução"
}
```

Se ficar em dúvida em alguma frase, **traduza mesmo assim** e liste as dúvidas
numa mensagem à parte — nunca deixe um valor em branco, porque o lote inteiro
é rejeitado.

---

## 6. Fluxo do lado de cá

Comandos rodados na pasta do projeto:

```bash
py -3 scripts/translate_codex.py estado
```

```bash
py -3 scripts/translate_codex.py glossario translations/glossary_pt.json
```

```bash
py -3 scripts/translate_codex.py lote skills 120 translations/batch_skills_01.json
```

Manda para a outra IA: **`HOW-TO-TRANSLATE.md` + `glossary_pt.json` + o lote.**

Quando o arquivo traduzido voltar:

```bash
py -3 scripts/translate_codex.py conferir translations/batch_skills_01.json
```

```bash
py -3 scripts/translate_codex.py juntar translations/batch_skills_01.json
```

O `conferir` só valida; o `juntar` valida e grava. Lote com problema não entra
— nada é gravado pela metade. O que já foi traduzido nunca se perde quando o
espelho do compêndio é refeito.

### Os baldes, em ordem de prioridade

| balde | textos | caracteres | o que é |
|---|---:|---:|---|
| `skills` | 1.187 | 230.167 | descrição das habilidades e da queima de alma |
| `exclusivo` | 494 | 47.175 | equipamento exclusivo (texto e efeitos) |
| `artefatos` | 193 | 32.849 | o que o artefato faz |
| `historias` | 271 | 46.690 | ambientação dos artefatos (decorativo) |

Lotes de **100 a 150 textos** funcionam bem: dá ~25 mil caracteres, cabe numa
conversa só e mantém o vocabulário consistente dentro do lote.
