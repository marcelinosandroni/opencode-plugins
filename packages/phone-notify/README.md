# opencode-phone-notify

Plugin do **OpenCode V2** que envia notificações push para o seu telefone pelo aplicativo OpenCode para iOS.

Implementação independente, escrita do zero sobre WebCrypto, compatível com o protocolo de pareamento e entrega que o aplicativo já usa (ECDH P-256 + HKDF-SHA256 + AES-256-GCM contra o relay público de push).

## Recursos

- **Notifica ao fim de cada turno por padrão** (`notifyMode: "all"`): qualquer execução que terminar — concluída, falhada ou interrompida — em uma sessão que tenha um telefone pareado gera um push.
- **Mensagem 100% configurável**: templates de título e de corpo por desfecho, com placeholders (`{session}`, `{status}`, `{duration}`, `{time}`, `{date}`).
- **Zero custo por padrão**: o texto vem dos templates, sem chamada de modelo. Com `generate: true`, o modelo da sessão escreve o resumo.
- **Ferramenta `notify_phone`** para o agente enviar avisos personalizados; um envio bem-sucedido substitui o aviso automático daquele turno.
- **RPC `send`** para outros plugins: o resumo diário de uso do [`opencode-model-usage`](https://github.com/marcelinosandroni/opencode-model-usage) viaja por aqui.
- **Criptografia de ponta a ponta** quando o telefone está pareado: título, corpo, sessão e desfecho viajam cifrados; sem pareamento, o relay recebe `{}` e entrega um alerta genérico.
- Nunca envia o texto do erro: falhas dizem que falharam, nada mais.

## Instalação

```bash
opencode plugin add github:marcelinosandroni/opencode-phone-notify
```

Ou pela configuração global:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-phone-notify",
      "options": {}
    }
  ]
}
```

O OpenCode recarrega plugins automaticamente após alterar a configuração; não é preciso reiniciar o servidor. O pareamento é feito pelo próprio aplicativo iOS ao ativar as notificações da sessão.

> Substitui outros plugins de notificação? Sim — desinstale o anterior antes, para que não existam dois plugin IDs fazendo push.

## Configuração

Todas as opções são opcionais.

| Opção | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Liga/desliga o plugin sem removê-lo. |
| `notifyMode` | `"all"` \| `"phone"` | `"all"` | `all` notifica todo turno de sessão com telefone; `phone` notifica só turnos iniciados pelo telefone. |
| `title` | `string` | `{session}` | Template do título da notificação automática. |
| `body.succeeded` | `string` | `Turno concluído · {duration}` | Template do corpo quando o turno termina bem. |
| `body.failed` | `string` | `Turno falhou · {duration}` | Template do corpo quando o turno falha. |
| `body.interrupted` | `string` | `Turno interrompido · {duration}` | Template do corpo quando o turno é interrompido. |
| `generate` | `boolean` | `false` | Usa o modelo da sessão para escrever o resumo (mais lento e consome tokens). |
| `generateTimeoutMs` | `number` | `30000` | Tempo máximo da geração. |
| `tool` | `boolean` | `true` | Registra a ferramenta `notify_phone`. |
| `relayOrigins` | `string[]` | relay oficial | Origens aceitas para callbacks. |
| `allowHTTP` | `boolean` | `false` | Permite HTTP para relays locais **listados** em `relayOrigins`. |
| `titleLimit` / `bodyLimit` | `number` | `40` / `140` | Limites do texto (tetos de 80/1000 — o relay aceita até ~2700 bytes por box). |
| `phoneTtlDays` | `number` | `30` | Quanto tempo uma sessão guarda o callback do telefone. |
| `maxPairings` | `number` | `256` | Teto de pareamentos armazenados. |
| `progress.enabled` | `boolean` | `true` | **Progresso ao vivo**: ao executar cada ferramenta, anuncia o que o agente está fazendo agora. |
| `progress.toChat` | `boolean` | `true` | Publica o progresso **dentro do chat da sessão** (aparece no aplicativo em vez do "working"). |
| `progress.toPhone` | `boolean` | `true` | Manda o progresso também como push para a tela bloqueada. |
| `progress.includeInput` | `boolean` | `true` | Mostra um trecho do argumento da ferramenta (ex.: o comando do bash), não só o nome. |
| `progress.minIntervalMs` | `number` | `45000` | Espaçamento mínimo entre pushes de progresso da mesma sessão. |
| `progress.maxPerTurn` | `number` | `8` | Teto de pushes de progresso por turno. |
| `progress.inputLimit` | `number` | `48` | Tamanho do trecho do argumento. |
| `progress.body` | `string` | `{tool}: {input}` | Template do corpo do push de progresso. |

O push de progresso usa o mesmo canal cifrado e o mesmo telefone da sessão (ou de um ancestral). Subagentes não geram progresso — só o turno principal, para não dobbrar o apito em trabalho paralelo. O aviso de conclusão do turno continua vindo no fim, independentemente dos progressos.

### Placeholders dos templates

| Placeholder | Valor |
| --- | --- |
| `{session}` | Título da sessão (limitado ao `titleLimit`). |
| `{status}` | `concluído`, `falhou` ou `interrompido`. |
| `{duration}` | Duração do turno (`3m 12s`). |
| `{time}` | Hora local do fim (`20:07`). |
| `{date}` | Data local do fim (`27/11/2026`). |

Exemplo:

```json
{
  "title": "{session}",
  "body": {
    "succeeded": "Pronto às {time} · {duration}",
    "failed": "Falhou às {time} · vale revisar",
    "interrupted": "Parado às {time}"
  }
}
```

## Como outros plugins enviam pushes

O RPC `mobile-notifications` expõe o método `send`, que qualquer plugin pode chamar com `ctx.rpc.client`:

```jsonc
// entrada
{ "title": "Resumo diário", "body": "12 req · in 1.2M · $0.42" }
// saída
{ "sent": true, "encrypted": true, "targets": 1 }
```

Sem `sessionID`, o push vai para o telefone visto mais recentemente; com `sessionID`, para o telefone daquela sessão (ou de um ancestral, no caso de subagentes).

## Segurança

- O callback precisa pertencer a uma origem permitida e ter o formato exato `/v1/notify/:token` ou `/v2/notify/:token`; query, fragmento, credenciais e redirecionamentos são rejeitados.
- A chave do telefone é validada como ponto P-256 válido e em base64 canônico.
- Falha de cifragem **nunca** degrada para conteúdo em texto claro: o relay recebe `{}`.
- O texto do erro não é enviado; o payload respeita o teto de 2700 bytes do relay.
- Pareamentos e callbacks vivem no storage do plugin e expiram em 30 dias; HTTP 410 esquece a URL.

Veja [docs/security.md](docs/security.md) para o modelo completo e [docs/architecture.md](docs/architecture.md) para o fluxo de eventos.

## Origem e licença

Código **novo**, escrito com WebCrypto a partir da especificação do protocolo de pareamento/entrega do aplicativo (formato da mensagem na rede, não código de terceiros). Nenhum arquivo de outros plugins foi copiado ou traduzido. Licença [MIT](LICENSE).

## Desenvolvimento

```bash
npm install
npm run check   # typecheck + testes
```
