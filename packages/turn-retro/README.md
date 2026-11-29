# opencode-turn-retro

Plugin OpenCode V2: **retrospectiva automática ao fim de cada turno**. Um
analista em background revisa a interação que acabou de acontecer e devolve
melhorias acionáveis **no chat atual**, sem atrapalhar o trabalho em andamento.

## O que faz

0. **Relatório de agentes (grátis, todo turno):** ao fim de cada turno, sem
   chamar modelo nenhum, o plugin lê as mensagens do turno e posta quem
   trabalhou e fazendo o quê — agente principal com contagem de ferramentas e
   cada subagente spawnado com sua descrição. Assim você sempre vê quantos
   agentes entraram em cena e suas funções.
1. Observa o evento `session.execution.succeeded` (fim de turno).
2. Em plano separado (nunca bloqueia o chat), monta um digest compacto da
   interação: mensagens do usuário, respostas do agente e ferramentas usadas.
3. Um modelo analisa o digest com instrução diretiva e devolve no máximo N
   melhorias, uma linha cada, começando por `IMPACTO (alto|médio|baixo):`.
4. O resultado volta ao chat como mensagem sintética marcada
   (**Retro do turno (análise em background)**), com descrição própria.

Foco da análise: erros cometidos e como evitá-los, trabalho repetido que uma
skill/script evitaria, skills ou ferramentas do harness que merecem
atualização, e oportunidades de orquestração (subagentes, paralelismo, perfil
de modelo) não aproveitadas.

## Exemplo de saída no chat

```
**Turno — agentes: 3**
• `build` — shell×6, read×3, edit×2
• subagente `explore` ×1 — "localizar handlers de API"
• subagente `general` ×2 — "rodar benchmark shard A", "rodar health check"
```

Logo depois (se houver melhoria real e o cooldown permitir):

```
**Retro do turno (análise em background):**
alto: rodar health.py antes do code.py evita 40min de timeouts em modelos lentos
médio: documentar na skill o limite por modelo medido hoje
```

## Instalação

```bash
opencode plugin add "github:marcelinosandroni/opencode-plugins#main::path:packages/turn-retro"
```

ou no `~/.config/opencode/opencode.json`:

```json
{
  "plugins": [
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/turn-retro", "options": {} }
  ]
}
```

## Opções

| Opção | Default | O que faz |
| --- | --- | --- |
| `enabled` | `true` | Liga/desliga o plugin. |
| `agentReport` | `true` | Posta o relatório de agentes do turno (agente principal + subagentes e funções). Grátis: não gasta modelo. |
| `push` | `true` | Espelha relatório e retro como push notification via o RPC do `phone-notify`. Necessário porque o app iOS só renderiza o chat (user+assistente) — posts sintéticos ficam invisíveis lá. |
| `cooldownMs` | `120000` | Intervalo mínimo entre retrospectivas da mesma sessão (evita ruído em turnos triviais). |
| `minMessages` | `3` | Sessões com poucas mensagens são ignoradas. |
| `maxItems` | `5` | Máximo de linhas de melhoria pedidas ao analista. |
| `maxDigestChars` | `6000` | Teto do digest da interação enviado ao analista. |
| `model` | _(vazio)_ | Modelo da análise em background. Vazio = modelo padrão da sessão. Ex.: `{ "id": "poolside/laguna-xs-2.1", "providerID": "nvidia" }` para usar um modelo rápido e não gastar o principal. |

## Comando manual

`/retro` força uma retrospectiva da sessão atual, ignorando o cooldown.

## Notas de comportamento

- **Carga única garantida:** o server carrega todo plugin mais de uma vez no
  startup (observado: todos os packages aparecem 2-3x no log). A primeira
  instância Claim um slot em `globalThis`; as demais não subscrevem — sem
  posts duplicados por construção (além do dedupe por texto).
- **Deduplicação de conteúdo:** antes de postar, o plugin confere se a última
  mensagem sintética já tem o mesmo texto e não repete.
- **Tool calls são contadas por ID:** retries do provider duplicam partes de
  tool call nas mensagens; a contagem ignora o mesmo `id` repetido, então o
  número de `shell×N` é o real, não o inflado por retry.

- **Deduplicação:** antes de postar, o plugin confere se a última mensagem
  sintética já tem o mesmo texto e não repete. Motivo: em algumas versões do
  server, os plugins são carregados em duplicidade no startup (cada carga cria
  um subscriber de eventos), o que postaria duas vezes. O dedupe torna o
  comportamento idempotente independente da causa.

- Sessões de subagente (`parentID` presente) são ignoradas: o retro é do dono
  da conversa, não de cada worker.
- Falhas são silenciosas por natureza (log `warn`)，nunca quebram o chat.
- Se não houver melhoria real, o analista responde `SEM MELHORIAS` e nada é
  postado.