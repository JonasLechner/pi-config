# Pi message scheduler

Install `agent/extensions/schedule.ts` in `~/.pi/agent/extensions/`, then `/reload`. Interactive Pi only. Commands send plain text to the active session, not shell commands or expanded slash commands. Scheduled turns have normal agent permissions. Do not schedule secrets. Use one Pi process per session.

- `/schedule 18:30 Review the changes` — next occurrence in the Pi process's timezone.
- `/schedule +30m Run tests` or `/schedule +2h Summarize progress` — elapsed time.
- `/schedule reset Continue the interrupted task` — after a known upcoming Codex reset in this session. Replaces an automatic continuation for that reset.
- `/schedule list`, `/schedule cancel <id>` or `/schedule cancel` (all pending messages).
- `/autoresume on`, `/autoresume off`, `/autoresume status` — off by default, per session. Turning it off removes the automatic job, not explicit messages.

The extension waits until Pi is idle. Only a final Codex usage-limit error with a recognizable reset within approximately five hours triggers continuation. Exact timestamps get 5 seconds of margin; Pi's rounded minute estimates get 35 seconds. No polling, account switching or attempts to bypass limits. No reliable reset? Use a clock time. Automatic retries stop after three consecutive failed continuations. A successful turn, a new run, or an abort supersedes a pending automatic continuation. A new task may change the context in which explicit messages run.

Queue files in `~/.pi-schedule/` are local plaintext; protect the account. Jobs are consumed before dispatch to avoid duplicate execution after a crash. Check the transcript if delivery was interrupted. Conflicting writes pause scheduling; close duplicate processes before restarting. Only remove a stale `.lock` after verifying no Pi process is using it. Branch navigation via `/tree` clears schedules. A saved session must be reopened in the same folder and on the same host for overdue messages to fire. Ephemeral sessions are memory only. Complete a normal prompt before relying on restart persistence in a fresh session.

## Hostinger: work while the PC is off

Run Pi **on the VPS** in tmux, not on Windows. The VPS owns its own checkout, chat and queue. Nothing syncs automatically. Use a separate unprivileged user without sudo, Docker access, forwarded SSH agent, deployment secrets, or production data. Do not run Pi as root or reuse the deployment user. If local users can read production directories or reach sensitive unauthenticated local services, use an isolated VM instead.

1. On a Debian/Ubuntu VPS as administrator, install prerequisites and create the account once:

```sh
apt-get update && apt-get install -y tmux git ca-certificates
adduser --disabled-password --gecos '' pi-work
loginctl enable-linger pi-work
install -d -m 700 -o pi-work -g pi-work /home/pi-work/.pi /home/pi-work/.pi/agent /home/pi-work/.pi/agent/extensions /home/pi-work/work
```

2. From Windows PowerShell, in the `pi-config` repository, transfer only the reviewed files. No API credentials, SSH keys, session files or production configuration are needed for this step.

```powershell
scp agent/extensions/schedule.ts ops/pi-work.sh root@2.24.173.56:/home/pi-work/
ssh root@2.24.173.56
```

3. On the VPS as administrator:

```sh
install -m 600 -o pi-work -g pi-work /home/pi-work/schedule.ts /home/pi-work/.pi/agent/extensions/schedule.ts
chown pi-work:pi-work /home/pi-work/pi-work.sh
chmod 700 /home/pi-work/pi-work.sh
sudo -iu pi-work
```

4. As `pi-work`, install Node 24 and npm if unavailable using your trusted Node distribution. Use read-only GitHub access for a private repository; never put tokens in clone URLs. Keep this checkout separate from `/opt/tradeup`. The launcher refuses to start if it detects readable production bot data or Docker access. Do not relax those checks.

```sh
node -v
npm install -g --prefix "$HOME/.local" --ignore-scripts @earendil-works/pi-coding-agent@1.12.0
git clone https://github.com/JonasLechner/tradeup-calculator.git ~/work/tradeup-calculator
cd ~/work/tradeup-calculator
git switch -c pi-work
npm ci
bash ~/pi-work.sh
```

Use `/login` in Pi on the VPS, then verify the selected model uses OpenAI Codex. Do not copy Windows auth files. The launcher defaults to `Europe/Vienna`; set `PI_WORK_TZ` to your IANA timezone before first launch if different. Send a harmless first prompt and try `/schedule +1m Reply with scheduler OK only`. Detach with **Ctrl+B**, then **D**. Disconnect SSH and reconnect after a minute. As `pi-work`, run `bash ~/pi-work.sh` again to attach and verify the response. Then `/autoresume on` if desired.

The PC can now be off while the remote Pi process stays running. An approval prompt still waits for you. Closing Pi or rebooting the VPS stops processing; use `bash ~/pi-work.sh --resume` and select the original session after restart. No boot service, remote control port, automatic Git push, production access, or Windows-to-VPS session migration is configured.

## Local checks

`node --experimental-strip-types --test test/schedule.test.mjs` and `bash -n ops/pi-work.sh`. Tests use simulated time, isolated temporary homes and mocked Pi events, not live model calls.
