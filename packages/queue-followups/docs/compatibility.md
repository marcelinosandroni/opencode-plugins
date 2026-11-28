# Compatibilidade

## OpenCode

| Versão | Status | Observações |
| --- | --- | --- |
| `2.4.1` | Testada | Versão do servidor usada durante o desenvolvimento e a validação do hook. |
| `2.4.2` | Compatível esperada | Usa a mesma API pública do plugin. |
| OpenCode V1 | Não suportada | A API de plugins e o modelo de inbox são diferentes. |

O plugin requer a API pública de hooks de sessão introduzida no OpenCode V2.

## Node.js e Bun

- Node.js 20+ é o baseline dos testes automatizados; o runner `tsx` permite executar os arquivos TypeScript diretamente.
- Bun também é suportado pelo loader de plugins do OpenCode.
- O pacote mantém o código em TypeScript e publica o ponto de entrada `index.ts`, como plugins locais do OpenCode.

## Dependências

A única dependência de runtime é `\@opencode/plugin`. O pacote usa a API pública de hooks dessa SDK e deve ser instalado com uma versão compatível com o OpenCode utilizado.

## Clientes

O plugin não depende do cliente. Ele atua depois que a requisição chega ao servidor.

- Clientes que omitem `delivery` recebem `steer` por padrão e são alterados para `queue`.
- Clientes que já enviam `delivery: "queue"` mantêm o mesmo resultado.
- Clientes que enviam `steer` explicitamente também são alterados, porque o hook não distingue uma escolha explícita do valor padrão.

A última limitação é intencional para este plugin: o objetivo é impedir interrupções no servidor, inclusive quando um cliente antigo não oferece uma opção de fila.
