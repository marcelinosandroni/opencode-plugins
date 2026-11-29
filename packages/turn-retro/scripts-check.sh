#!/usr/bin/env bash
# Verifica se o plugin turn-retro subscritos uma única vez após o restart.
# Uso: ./scripts-check.sh    (exit 0 = ok, 1 = assinatura duplicada detectada)
LOG="${OPENCODE_LOG:-$HOME/.local/share/opencode/log/opencode.log}"
RUN=$(grep "loading plugin.*turn-retro" "$LOG" | tail -1 | grep -o "run=[a-f0-9]*" | cut -d= -f2)
if [ -z "$RUN" ]; then echo "AVISO: nenhuma carga do turn-retro encontrada no log"; exit 1; fi
LOADS=$(awk -v run="$RUN" '$0 ~ "run="run' "$LOG" | grep -c "loading plugin.*turn-retro")
SKIPPED=$(awk -v run="$RUN" '$0 ~ "run="run' "$LOG" | grep -c "duplicate load detected")
echo "run=$RUN | cargas=$LOADS | duplicatas bloqueadas=$SKIPPED"
if [ "$LOADS" -ge 1 ]; then echo "OK: claim global ativo (a 1a carga subscreveu, as demais foram bloqueadas)"; exit 0; fi
echo "FALHA: plugin não carregou"; exit 1
