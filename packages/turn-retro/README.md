# opencode-turn-retro

Plugin OpenCode V2: **retrospectiva automática ao fim de cada turno**. Um
analista em background revisa a interação que acabou de acontecer e devolve
melhorias acionáveis **no chat atual**, sem atrapalhar o trabalho em andamento.

## O que faz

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
| `cooldownMs` | `120000` | Intervalo mínimo entre retrospectivas da mesma sessão (evita ruído em turnos triviais). |
| `minMessages` | `3` | Sessões com poucas mensagens são ignoradas. |
| `maxItems` | `5` | Máximo de linhas de melhoria pedidas ao analista. |
| `maxDigestChars` | `6000` | Teto do digest da interação enviado ao analista. |
| `model` | _(vazio)_ | Modelo da análise em background. Vazio = modelo padrão da sessão. Ex.: `{ "id": "poolside/laguna-xs-2.1", "providerID": "nvidia" }` para usar um modelo rápido e não gastar o principal. |

## Comando manual

`/retro` força uma retrospectiva da sessão atual, ignorando o cooldown.

## Notas de comportamento

- Sessões de subagente (`parentID` presente) são ignoradas: o retro é do dono
  da conversa, não de cada worker.
- Falhas são silenciosas por natureza (log `warn`)，nunca quebram o chat.
- Se não houver melhoria real, o analista responde `SEM MELHORIAS` e nada é
  postado.