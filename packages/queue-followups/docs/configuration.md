# Configuração

## Opções

As opções são JSON e podem ser fornecidas na entrada `plugins` da configuração.

| Opção | Tipo | Padrão | Efeito |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Quando `false`, o hook é registrado, mas não altera o modo. |
| `sessions` | `string[]` | `[]` | Lista inclusiva de IDs de sessão. Uma lista vazia significa todas. |
| `excludeSessions` | `string[]` | `[]` | Lista excludente de IDs de sessão. |

Entradas que não são strings são ignoradas. Uma lista `sessions` não vazia restringe o efeito mesmo se nenhuma entrada for válida; nesse caso, nenhuma sessão é afetada. A comparação de IDs é feita exatamente, sem normalização.

## Comportamento global

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "enabled": true
      }
    }
  ]
}
```

Este é o comportamento padrão e o mais simples. Todos os prompts de usuário admitidos pelo hook passam a usar `queue`.

## Aplicar somente a uma sessão

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "sessions": ["ses_abc123", "ses_def456"]
      }
    }
  ]
}
```

IDs de sessão podem ser obtidos com:

```bash
opencode api get /api/session
```

## Excluir uma sessão

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "excludeSessions": ["ses_abc123"]
      }
    }
  ]
}
```

## Desativar temporariamente

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "enabled": false
      }
    }
  ]
}
```

## Precedência

- `enabled: false` desativa a transformação.
- Se `sessions` tiver itens, somente eles são elegíveis.
- Uma sessão em `excludeSessions` nunca é alterada.
- Nas demais sessões elegíveis, o modo final é `queue`.

## Mesclando com outros plugins

A entrada deste plugin não precisa remover outros plugins. Por exemplo:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-mobile-notifications",
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "sessions": ["ses_abc123"]
      }
    }
  ]
}
```

O plugin de notificações e o plugin de fila são independentes e podem coexistir.
