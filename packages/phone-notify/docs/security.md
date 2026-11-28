# Modelo de segurança

## Pareamento (RPC `pair`)

1. O aplicativo gera um callback no relay (`https://<origem>/v2/notify/<token>`), uma referência de dispositivo (UUID) e um par de chaves ECDH P-256.
2. O plugin valida: origem na lista `relayOrigins`, esquema https, caminho exato `/v2/notify/:token`, sem query/fragmento/credenciais, referência no formato UUID e chave pública como ponto P-256 válido em base64 canônico.
3. O servidor gera seu próprio par ECDH e responde com a chave pública **não comprimida** em base64.
4. Os dois lados derivam a mesma chave: HKDF-SHA256 sobre o segredo ECDH, com `salt = ref` e `info = rótulo do protocolo`, 32 bytes.

Um re-pareamento do mesmo dispositivo para a mesma URL dentro do TTL devolve a chave pública do servidor já armazenada (a chamada é idempotente). Conflito (mesma URL, dispositivo diferente) falha com `pairing_failed`.

## Entrega cifrada

- Payload em claro: `{"title", "body", "sessionID", "status"}` — título/corpo normalizados e cortados; `sessionID` precisa casar com o formato do servidor; `status` é um dos três desfechos.
- Teto: 2700 bytes menos nonce (12) e tag (16). Payload maior não é enviado.
- AES-256-GCM com nonce aleatório de 12 bytes e **associated data** `rótulo:ref` — um box de outra sessão/dispositivo não abre.
- Corpo do POST: `{"box": "<base64(nonce ‖ ciphertext ‖ tag)>"}`, `content-type: application/json`, sem redirecionamento, tempo limite de 10 s.
- HTTP 410 esquece a URL (callback expirado no relay).

## Degradação segura

- Sem pareamento para a URL, ou em qualquer falha de cifragem, o corpo enviado é `{}`: o relay entrega um alerta genérico **sem nenhum conteúdo da sessão**.
- O texto do erro nunca sai do servidor: falhas informam que falharam.
- A URL do callback nunca é gravada no storage — só o hash dela, como chave do pareamento.

## Limites de privacidade

- O relay vê origem, destino e o box cifrado (ou um corpo `{}`); não vê título, corpo nem identificadores quando o pareamento está válido.
- O storage do plugin guarda pareamentos, callbacks e vínculos de sessão no servidor do usuário; nada é enviado a outros serviços.
- `allowHTTP: true` existe para relays locais listados explicitamente em `relayOrigins`; use apenas em rede confiável.
