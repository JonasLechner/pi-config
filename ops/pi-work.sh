#!/usr/bin/env bash
# Launch on Hostinger as the dedicated unprivileged user, never as the deployment account.
set -euo pipefail
umask 077
if [[ $(id -un) != pi-work || $EUID == 0 || -S /var/run/docker.sock && -w /var/run/docker.sock ]]; then
  echo 'Use a dedicated pi-work account without Docker or administrator access.' >&2
  exit 1
fi
project=$HOME/work/tradeup-calculator
cd "$project"
[[ -d .git && -f $HOME/.pi/agent/extensions/schedule.ts ]] || { echo 'Missing checkout or scheduler.' >&2; exit 1; }
for path in /opt/tradeup/.env.bot.local /opt/tradeup/data .env.bot.local .tradeup-data; do
  if [[ -r $path ]]; then echo 'Production or local bot data accessible; isolate this account first.' >&2; exit 1; fi
done
export PATH="$HOME/.local/bin:$PATH"
command -v pi >/dev/null
command -v tmux >/dev/null
# This does not change the VPS system timezone or restart an existing session.
exec tmux new-session -A -s pi-work -c "$project" env TZ="${PI_WORK_TZ:-Europe/Vienna}" pi "$@"
