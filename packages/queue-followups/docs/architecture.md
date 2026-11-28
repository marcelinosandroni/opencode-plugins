# Arquitetura

## Objetivo

O plugin tem uma única responsabilidade: alterar o modo de entrega de um prompt de `steer` para `queue` durante a admissão.

## Fluxo de admissão

No OpenCode V2, o fluxo relevante é:

1. O cliente envia `POST /api/session/:sessionID/prompt`.
2. O servidor cria ou reconcilia o ID do prompt.
3. O core dispara o hook `session.prompt`.
4. O hook pode alterar o texto, os anexos, os metadados e o modo de entrega.
5. O core resolve arquivos, agents e skills.
6. O prompt é persistido na inbox da sessão.
7. A execução é acordada, salvo quando a requisição usa `resume: false`.
8. O runner prioriza prompts `steer` no turno ativo e deixa prompts `queue` parados até poder executá-los.

O plugin participa apenas do passo 3:

```ts
await ctx.session.hook("prompt", (event) => {
  event.delivery = "queue"
})
```

## Por que o hook é o ponto correto

- Ele ocorre antes da persistência, portanto o modo `queue` já fica registrado na inbox.
- Ele ocorre antes do runner consumir a mensagem, evitando uma corrida entre interromper e enfileirar.
- A API é pública e documentada; não é necessário modificar o core nem reiniciar o servidor.
- O registro do hook pertence ao ciclo de vida do plugin e é descartado durante hot reload.

## Efeito no runner

Quando um prompt `queue` é admitido durante um turno ativo:

- a etapa atual do modelo não é abortada;
- o prompt aparece como pendente na inbox;
- ele é entregue quando a execução ativa termina;
- a ordem relativa à fila existente é preservada pelo servidor.

Quando a sessão está ociosa, o prompt não fica preso indefinidamente: o wake da sessão o entrega normalmente. Uma requisição explícita com `resume: false` permanece pendente até uma futura ativação da sessão.

## Escopo

O evento do hook contém `sessionID`, mas não contém o cabeçalho HTTP nem o cliente de origem. Por isso, o padrão é global.

Para restringir o efeito, use `sessions` ou `excludeSessions`. Essas listas são avaliadas no momento da admissão:

1. `enabled: false` impede qualquer alteração;
2. `sessions` não vazio exige que o ID esteja na lista;
3. `excludeSessions` sempre tem precedência.

## Superfície de confiança

O plugin considera confiável o payload do hook fornecido pelo host. Ele não tenta validar ou sanitizar prompts, não acessa banco de dados e não executa comandos.
