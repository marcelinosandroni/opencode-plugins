# Desenvolvimento

## Pré-requisitos

- Node.js 20 ou superior
- npm 10 ou superior
- Git

## Preparação

```bash
git clone https://github.com/marcelinosandroni/opencode-queue-followups.git
cd opencode-queue-followups
npm install
```

## Comandos

```bash
npm run typecheck
npm test
npm run check
```

`npm run check` é o comando usado pela CI e deve passar antes de abrir um PR.

## Executar localmente no OpenCode

Adicione o clone à configuração global:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/caminho/absoluto/opencode-queue-followups"
  ]
}
```

Depois de alterar o código, toque no ponto de entrada para acionar o watcher:

```bash
touch index.ts
```

Arquivos sob diretórios de configuração vigiados são recarregados automaticamente. Se um clone local estiver fora dessas diretórios e o servidor não detectar a alteração, reinicie o serviço durante o desenvolvimento.

Para confirmar:

```bash
opencode plugin list
```

## Estrutura

```text
.
├── index.ts                 # ponto de entrada publicado
├── src/index.ts             # implementação do plugin
├── test/index.test.ts       # testes do hook e das opções
├── docs/                    # documentação técnica
└── .github/workflows/       # CI
```

## Estratégia de testes

Os testes usam `node:test` por meio do `tsx` e um contexto mínimo do host. Eles verificam:

- registro do hook `prompt`;
- conversão padrão para `queue`;
- desativação por `enabled`;
- lista inclusiva `sessions`;
- lista inválida sem fallback para escopo global;
- lista excludente `excludeSessions`.

## Pull requests

1. Crie uma branch a partir de `main`.
2. Faça a alteração e acrescente testes quando necessário.
3. Rode `npm run check`.
4. Atualize a documentação e o changelog.
5. Abra o pull request usando o template apropriado.

## Versionamento e publicação

O projeto segue SemVer:

- **PATCH:** correções sem mudança de contrato;
- **MINOR:** nova opção ou comportamento compatível;
- **MAJOR:** mudança incompatível de configuração ou API.

A publicação no npm não é automática. Gere e revise o pacote com:

```bash
npm pack --dry-run
```

Depois de revisar o artefato, publique com o escopo correto:

```bash
npm publish --access public
```
