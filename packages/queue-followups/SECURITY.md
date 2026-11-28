# Segurança

## Versões suportadas

A versão mais recente na branch `main` recebe correções de segurança.

## Relato de vulnerabilidade

Não publique detalhes de uma vulnerabilidade em uma issue pública. Envie um relatório privado pelo mecanismo **Security advisory** do repositório no GitHub.

Inclua:

- versão do plugin e do OpenCode;
- passos de reprodução;
- impacto esperado;
- configuração relevante, sem segredos.

Você receberá uma confirmação em até cinco dias úteis. A correção será coordenada com o mantenedor antes da divulgação.

## Superfície do plugin

O plugin:

- registra um hook de admissão de prompt;
- altera apenas `event.delivery`;
- não lê o texto do prompt;
- não grava dados;
- não faz requisições de rede;
- não executa código fornecido pelo prompt.

## Limitações conhecidas

A configuração pode limitar quais sessões são afetadas, mas o hook não conhece a origem HTTP da requisição. Se a distinção por cliente for necessária, ela deve ser feita no cliente ou por uma API pública que exponha essa informação.
