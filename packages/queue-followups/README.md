# OpenCode Queue Follow-ups

[![CI](https://github.com/marcelinosandroni/opencode-queue-followups/actions/workflows/ci.yml/badge.svg)](https://github.com/marcelinosandroni/opencode-queue-followups/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Plugin para **OpenCode V2** que altera mensagens de acompanhamento para o modo `queue`. Em vez de interromper o trabalho que está em andamento, a mensagem permanece na inbox durável do servidor e é processada quando o turno atual terminar.

O problema é mais visível em clientes móveis que ainda enviam follow-ups como `steer`: nesse modo, a mensagem pode interromper o turno ativo para ser atendida imediatamente.

## Por que existe

O OpenCode suporta dois modos de entrega de prompts:

| Modo | Comportamento |
| --- | --- |
| `steer` | Solicita que a mensagem seja atendida no turno ativo, com prioridade sobre o trabalho em andamento. |
| `queue` | Mantém a mensagem pendente e a executa depois que o turno ativo termina. |

O hook oficial de admissão de prompts permite trocar o modo **antes** da persistência. Este plugin faz exatamente isso, sem alterar o core do OpenCode.

## Compatibilidade

- **OpenCode:** V2, a partir da versão `2.4.1`, testada neste repositório.
- **Runtime:** Node.js 20+ ou Bun.
- **API usada:** `ctx.session.hook("prompt")` e `event.delivery`.

O plugin não usa APIs internas ou privadas do servidor.

## Instalação

### Pelo CLI

```bash
opencode plugin add github:marcelinosandroni/opencode-queue-followups
```

O OpenCode recarrega plugins automaticamente após a alteração da configuração. Não é necessário reiniciar o servidor.

### Pela configuração global

Edite `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "github:marcelinosandroni/opencode-queue-followups"
  ]
}
```

### Durante o desenvolvimento

```bash
git clone https://github.com/marcelinosandroni/opencode-queue-followups.git
cd opencode-queue-followups
npm install
```

Adicione o caminho local à configuração:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/caminho/absoluto/opencode-queue-followups"
  ]
}
```

## Uso

Nenhuma configuração adicional é necessária. Depois que o plugin está ativo, todo prompt admitido pelo hook `prompt` é convertido para `queue`.

Para confirmar que o plugin foi carregado:

```bash
opencode plugin list
```

A saída deve conter:

```text
opencode.queue-followups
```

## Configuração

A configuração é opcional. Para passar opções, use a forma de objeto:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "github:marcelinosandroni/opencode-queue-followups",
      "options": {
        "enabled": true,
        "sessions": ["ses_exemplo"],
        "excludeSessions": []
      }
    }
  ]
}
```

| Opção | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Desative com `false` para manter o comportamento original. |
| `sessions` | `string[]` | `[]` | Quando não está vazio, somente estes IDs de sessão são afetados. |
| `excludeSessions` | `string[]` | `[]` | IDs de sessão que nunca serão alterados. |

Consulte [docs/configuration.md](docs/configuration.md) para exemplos e regras de precedência.

## Como funciona

```mermaid
sequenceDiagram
    participant C as Cliente
    participant S as Servidor OpenCode
    participant H as Hook do plugin

    C->>S: POST /api/session/:id/prompt
    S->>H: evento prompt (delivery=steer)
    H->>H: event.delivery = queue
    H-->>S: prompt admitido
    S-->>C: item persistido na inbox
    S->>S: executa após o turno ativo
```

O hook oficial `prompt` é executado antes da resolução de anexos/skills e antes da admissão durável. Detalhes em [docs/architecture.md](docs/architecture.md).

## Limitações

- Por padrão, a mudança vale para todos os clientes conectados ao servidor. O hook não recebe o `User-Agent` HTTP nem uma marca de origem do aplicativo.
- Uma configuração `sessions` pode limitar o efeito a sessões específicas.
- O plugin não altera prompts sintéticos, comandos de shell ou controles de compactação; o hook oficial cobre a admissão de prompts do usuário.
- Clientes modernos já podem enviar `delivery: "queue"` diretamente. Nesse caso, o resultado é o mesmo.

## Segurança e privacidade

- O plugin não lê nem modifica o texto dos prompts.
- O plugin não faz requisições de rede.
- O plugin não cria armazenamento próprio.
- A única alteração é o modo de entrega do prompt.

Leia [SECURITY.md](SECURITY.md) para detalhes.

## Desenvolvimento

```bash
npm install
npm run check
```

- `npm run typecheck`: valida os tipos com TypeScript estrito.
- `npm test`: executa os testes unitários do hook.
- `npm run check`: executa typecheck e testes.

Veja [docs/development.md](docs/development.md) para o fluxo completo.

## Documentação

- [Arquitetura](docs/architecture.md)
- [Configuração](docs/configuration.md)
- [Compatibilidade](docs/compatibility.md)
- [Desenvolvimento](docs/development.md)

## Problemas e contribuições

Abra uma issue em [Issues](https://github.com/marcelinosandroni/opencode-queue-followups/issues). Contribuições são bem-vindas; leia [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença

[MIT](LICENSE) © 2026 Marcelino Sandroni.
