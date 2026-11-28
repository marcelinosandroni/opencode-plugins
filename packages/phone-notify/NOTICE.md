# Aviso de origem

Este repositório contém uma **implementação independente** do plugin de notificações push do OpenCode.

- O código em `src/` e `index.ts` foi escrito do zero, usando a API WebCrypto (ECDH P-256, HKDF-SHA256, AES-256-GCM).
- A especificação seguida foi o **formato de mensagem na rede** (o contrato de pareamento e entrega que o aplicativo OpenCode para iOS já fala): formas das mensagens RPC, algoritmos e o formato do `box` enviado ao relay. Protocolos e interfaces não são código de terceiros.
- Nenhum arquivo, trecho, estrutura ou nomenclatura de outra implementação foi copiado ou traduzido.
- O relay de entrega (`opencode-notify-relay.anomalyco.workers.dev`) é um serviço público de terceiros, usado como destino das entregas; este plugin não o redistribui nem o altera.
- A marca "OpenCode" pertence aos seus donos; este projeto apenas declara compatibilidade, sem implicar afiliação.

Licença: [MIT](LICENSE).
