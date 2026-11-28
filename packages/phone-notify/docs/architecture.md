# Arquitetura

## Visão geral

```text
App iOS ──pair(callbackURL, ref, publicKey)──▶ RPC mobile-notifications ──▶ storage (pareamento)
App iOS ──prompt(metadata.notification.callbackURL)──▶ session.inbox.enqueued ──▶ vínculo sessão↔telefone
OpenCode ──session.execution.*──▶ finish() ──▶ compose() ──▶ seal() ──▶ POST relay ──▶ push
```

## Fluxo de eventos

| Evento | Uso |
| --- | --- |
| `session.inbox.enqueued` | Um prompt do usuário com `metadata.notification.callbackURL` válida vincula a sessão ao telefone (`phone:<session>`, `pending:<session>`) e atualiza o telefone visto mais recentemente (`latest-phone`). |
| `session.inbox.cancelled` | Descarta o `pending` daquela execução. |
| `session.execution.started` | Guarda o instante de início para o placeholder `{duration}`. |
| `session.execution.succeeded` | Dispara o push de conclusão. |
| `session.execution.failed` | Dispara o push de falha (sem o texto do erro). |
| `session.execution.interrupted` | Dispara o push de interrupção, exceto em `shutdown`. |

Cada despacho de evento é reivindicado por `event.id` num mapa global do processo: cópias antigas do plugin que sobrevivem a um hot reload não duplicam o push.

## Escolha do telefone

```text
pending:<session>            → o callback que iniciou o turno atual
phone:<session>              → o último callback que a sessão viu (TTL de phoneTtlDays)
metadata.notification.always → o callback de Always Notify de uma sessão raiz
```

- `notifyMode: "all"` (padrão): `pending ?? phone ?? always`.
- `notifyMode: "phone"`: só `pending` — turno precisa ter nascido do telefone.

Subagentes (sessões com `parentID`) nunca notificam; o push sai pela sessão do telefone. Um turno que já mandou `notify_phone` não gera o push automático.

## Composição da mensagem

1. `generate: false` (padrão): os templates de `title`/`body` são renderizados com `{session}`, `{status}`, `{duration}`, `{time}` e `{date}`, e cortados nos limites configurados.
2. `generate: true`: um prompt lateral via `session.generate` pede `{title, body}` em JSON; resposta inválida cai nos templates.

## Pareamento e entrega

Detalhados em [security.md](security.md): ECDH P-256 + HKDF-SHA256 (salt = referência do dispositivo, info = rótulo do protocolo) deriva a chave AES-256-GCM; o `box` é `base64(nonce ‖ ciphertext ‖ tag)` com `rótulo:ref` como associated data, postado como `{"box": "…"}`.

## Storage

| Chave | Conteúdo |
| --- | --- |
| `pairing:<sha256(callback)>` | Pareamento (ref, chave pública do telefone, chave pública do servidor, chave derivada, `createdAt`). A URL em si nunca é gravada. |
| `phone:<session>` | Último callback visto pela sessão, com `savedAt`. |
| `pending:<session>` | Callback e `inboxID` do turno em andamento. |
| `latest-phone` | Telefone visto mais recentemente (alvo do `send` sem `sessionID`). |
