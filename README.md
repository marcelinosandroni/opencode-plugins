# opencode-plugins

Monorepo com os plugins OpenCode V2 do Marcelino Sandroni. Cada plugin é um pacote independente em `packages/`, instalável direto do GitHub por subdiretório.

| Plugin | Pacote | O que faz |
| --- | --- | --- |
| [`opencode-model-usage`](packages/model-usage) | `packages/model-usage` | Métricas de uso do modelo: RPM, tokens por turno e sessão, custo, latência, erros por tipo, retries, ferramentas e turnos por minuto; resumo diário por push. |
| [`opencode-phone-notify`](packages/phone-notify) | `packages/phone-notify` | Push para o iPhone ao fim de cada turno, com templates configuráveis, ferramenta `notify_phone` e RPC `send` para outros plugins. |
| [`opencode-nvidia-retry`](packages/nvidia-retry) | `packages/nvidia-retry` | Retry infinito para falhas do provider NVIDIA com backoff exponencial e teto rígido de 60 s. |
| [`opencode-queue-followups`](packages/queue-followups) | `packages/queue-followups` | Enfileira follow-ups em vez de interromper o turno em andamento. |
| [`opencode-turn-retro`](packages/turn-retro) | `packages/turn-retro` | Retrospectiva ao fim de cada turno: analista em background sugere melhorias e devolve no chat atual sem atrapalhar. |

## Instalação

Cada pacote é instalado pelo caminho dentro do repositório:

```bash
opencode plugin add "github:marcelinosandroni/opencode-plugins#main::path:packages/model-usage"
```

Ou direto no `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/model-usage", "options": {} },
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/phone-notify", "options": {} },
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/nvidia-retry", "options": {} },
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/queue-followups", "options": {} },
    { "package": "github:marcelinosandroni/opencode-plugins#main::path:packages/turn-retro", "options": {} }
  ]
}
```

A sintaxe `#main::path:packages/<pacote>` instala o subdiretório e acompanha a branch `main`: um `opencode plugin update` (ou o recarregamento automático) traz as novidades de todos os plugins de uma vez.

Opções de cada plugin estão documentadas no README do pacote.

## Desenvolvimento

Cada pacote é autossuficiente (sem workspaces, sem dependência cruzada):

```bash
cd packages/model-usage
npm install
npm run check   # typecheck + testes
```

O CI roda `npm run check` em todos os pacotes a cada push.

## Licença

[MIT](LICENSE) — Marcelino Sandroni.
