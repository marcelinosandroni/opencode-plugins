# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o versionamento segue [SemVer](https://semver.org/lang/pt-BR/).

## [Não publicado]

Nenhuma mudança pendente.

## [0.3.0] - 2026-11-29

### Adicionado

- **`progress.toChat`** (padrão `true`): além do push, o progresso é publicado **dentro do chat da sessão** — cada ferramenta executada aparece ao vivo no aplicativo, no lugar do "working". `progress.toPhone` (padrão `true`) controla o push para a tela bloqueada.

### Corrigido

- `toolHint` passou a ler strings dentro de arrays nos argumentos das ferramentas.

## [0.2.0] - 2026-11-28

### Adicionado

- **Push de progresso**: enquanto o turno roda, cada ferramenta executada gera um push dizendo o que o agente está fazendo agora (`bash: npm run test`, `edit: src/index.ts`), com anti-spam embutido — espaçamento mínimo de 45 s por sessão, teto de 8 por turno e trecho do argumento opcional (`progress.includeInput`). Subagentes não geram progresso.

## [0.1.1] - 2026-11-28

### Alterado

- O teto do corpo (`bodyLimit`) subiu de 300 para 1000 caracteres — o orçamento de texto puro do relay (~2700 bytes) comporta relatórios longos, como o resumo semanal do `opencode-model-usage`. O padrão continua 140.

## [0.1.0] - 2026-11-27

### Adicionado

- Notificação ao fim de cada turno (concluído, falhado ou interrompido), com templates configuráveis.
- Ferramenta `notify_phone` para avisos personalizados do agente.
- RPC `mobile-notifications`: `pair` (contrato do app iOS) e `send` (para outros plugins).
- Pareamento ECDH P-256 + HKDF-SHA256 + AES-256-GCM com o relay de push do OpenCode.
