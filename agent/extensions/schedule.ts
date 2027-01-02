import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const minute = 60_000;
const resume = "Continue the task interrupted by the usage limit. Check current progress before acting. Do not repeat completed actions or bypass any approvals.";
type Job = { id: string; at: number; text: string; auto?: boolean; reset?: boolean };
type State = { enabled: boolean; jobs: Job[]; reset?: number; attempts: number };
const initial = (): State => ({ enabled: false, jobs: [], attempts: 0 });
const display = (at: number) => new Date(at).toLocaleString(undefined, { timeZoneName: "short" });

export function due(spec: string, now: number) {
  const relative = /^\+([1-9]\d{0,5})([mh])$/.exec(spec);
  if (relative) return now + Number(relative[1]) * minute * (relative[2] === "h" ? 60 : 1);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(spec)) return;
  const [h, m] = spec.split(":").map(Number);
  const date = new Date(now);
  date.setHours(h, m, 0, 0);
  if (+date <= now) date.setDate(date.getDate() + 1);
  if (date.getHours() === h && date.getMinutes() === m) return +date;
}

// Pi's Codex adapter rounds resets_at to the nearest minute. Allow for rounding
// plus five seconds. Never assume that the window starts at the failed request.
export function resetTime(error: string, now: number) {
  if (!/usage_limit_reached|ChatGPT usage limit/i.test(error) || /monthly|weekly|workspace|billing/i.test(error)) return;
  const stamp = /["']?resets_at["']?\s*[:=]\s*(\d{10})\b/.exec(error);
  const mins = /try again in\s*~?(\d+)\s*min/i.exec(error);
  const at = stamp ? Number(stamp[1]) * 1000 : mins ? now + Number(mins[1]) * minute + 30000 : NaN;
  if (at >= now && at <= now + 301 * minute) return at + 5000;
}

export default function schedule(pi: ExtensionAPI) {
  let ctx: ExtensionContext | undefined;
  let state = initial();
  let file = "";
  let previous: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reset: number | undefined;
  let dialogs = 0;
  let failed = false;
  const dir = join(homedir(), ".pi-schedule");
  function fail() {
    failed = true;
    clearTimeout(timer);
    ctx?.ui.notify("Scheduler paused: check private schedule storage and reopen the session.", "error");
  }
  function arm() {
    clearTimeout(timer);
    if (!ctx || failed) return;
    const next = state.jobs[0];
    const at = next && Math.max(next.at, state.reset ?? 0);
    ctx.ui.setStatus("schedule", next ? `${state.jobs.length} scheduled · ${display(at)}` : state.enabled ? "Auto-resume on" : undefined);
    if (next) timer = setTimeout(dispatch, Math.max(50, Math.min(60000, at - Date.now()))).unref();
  }
  function save() {
    if (!ctx || failed) return false;
    state.jobs.sort((a, b) => a.at - b.at);
    try {
      if (file) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const lock = `${file}.lock`;
        writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
        try {
          const disk = existsSync(file) ? readFileSync(file, "utf8") : undefined;
          if (disk !== previous) throw Error("Concurrent session");
          const tmp = `${file}.${randomUUID()}.tmp`;
          const next = JSON.stringify(state);
          writeFileSync(tmp, next, { flag: "wx", mode: 0o600, flush: true });
          renameSync(tmp, file);
          previous = next;
        } finally { unlinkSync(lock); }
      }
    } catch { fail(); return false; }
    arm();
    return true;
  }
  function dispatch() {
    const job = state.jobs[0];
    if (!ctx || failed || !job) return;
    if (Date.now() < Math.max(job.at, state.reset ?? 0)) return arm();
    if (dialogs || !ctx.isIdle() || ctx.hasPendingMessages()) {
      timer = setTimeout(dispatch, 1000).unref();
      return;
    }
    // Consume durably before dispatch: an interrupted handoff must not replay side effects.
    state.jobs.shift();
    if (job.auto) state.attempts++;
    if (!save()) return;
    try { pi.sendUserMessage(job.text); }
    catch { ctx.ui.notify(`Dispatch of ${job.id} failed. Check the session before scheduling again.`, "error"); }
  }
  function cancelAuto() { state.jobs = state.jobs.filter(j => !j.auto); }
  function auto() {
    if (!state.enabled || !state.reset || state.reset <= Date.now() || state.jobs.some(j => j.reset)) return;
    if (state.attempts >= 3) {
      state.enabled = false;
      ctx?.ui.notify("Auto-resume stopped after three unsuccessful continuations.", "warning");
      return;
    }
    state.jobs.push({ id: "auto", auto: true, reset: true, at: state.reset, text: resume });
  }
  pi.on("session_start", (_, current) => {
    if (current.mode !== "tui") return;
    ctx = current;
    failed = false;
    dialogs = 0;
    state = initial();
    const sm = ctx.sessionManager;
    const path = sm.getSessionFile();
    const key = createHash("sha256").update(JSON.stringify([sm.getSessionId(), path, ctx.cwd])).digest("hex");
    file = path ? join(dir, `${key}.json`) : "";
    try {
      previous = file && existsSync(file) ? readFileSync(file, "utf8") : undefined;
      if (previous !== undefined) state = JSON.parse(previous);
      if (!Array.isArray(state.jobs) || state.jobs.some(j => !Number.isSafeInteger(j.at) || typeof j.text !== "string")) throw Error();
      arm();
    } catch { fail(); }
  });
  pi.on("session_shutdown", () => { clearTimeout(timer); ctx = undefined; });
  pi.on("session_tree", () => {
    if (!ctx) return;
    state = initial();
    save();
    ctx.ui.notify("Branch changed: schedules and auto-resume cleared.", "info");
  });
  pi.on("ui_prompt_start", () => { dialogs++; });
  pi.on("ui_prompt_end", () => { dialogs = Math.max(0, dialogs - 1); });
  pi.on("agent_start", () => {
    reset = undefined;
    if (ctx && state.jobs.some(j => j.auto)) { cancelAuto(); save(); }
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    reset = message.provider === "openai-codex" && message.stopReason === "error"
      ? resetTime(message.errorMessage ?? "", Date.now()) : undefined;
  });
  pi.on("agent_settled", ({ aborted }) => {
    if (!ctx || failed || (!state.enabled && !state.reset && !reset)) return;
    cancelAuto();
    state.reset = aborted ? undefined : reset;
    if (state.reset) {
      auto();
      ctx.ui.notify(`Reported quota reset with safety margin: ${display(state.reset)}.`, "info");
    }
    else state.attempts = 0;
    save();
  });
  pi.registerCommand("autoresume", {
    description: "Resume after a reported Codex quota reset: on | off | status",
    handler: async (args, current) => {
      if (!ctx || failed) return current.ui.notify("Scheduler unavailable in this session.", "warning");
      const cmd = args.trim();
      if (cmd === "on" || cmd === "off") {
        state.enabled = cmd === "on";
        if (!state.enabled) { cancelAuto(); state.attempts = 0; }
        else auto();
        if (!save()) return;
      } else if (cmd && cmd !== "status") return current.ui.notify("Use /autoresume on, off or status", "warning");
      current.ui.notify(`Auto-resume ${state.enabled ? "on" : "off"} for this session.${state.reset && state.reset > Date.now() ? ` Reset: ${display(state.reset)}` : ""}`, "info");
    },
  });
  pi.registerCommand("schedule", {
    description: "Schedule plain text: HH:MM | +30m | +2h | reset <message> · list · cancel [id]",
    handler: async (args, current) => {
      if (!ctx || failed) return current.ui.notify("Scheduler unavailable in this session.", "warning");
      const [spec, ...words] = args.trim().split(/\s+/);
      if (spec === "list") return current.ui.notify(state.jobs.map(j => `${j.id} · ${display(Math.max(j.at, state.reset ?? 0))} · ${j.text.slice(0, 80)}`).join("\n") || "No pending messages.", "info");
      if (spec === "cancel") {
        const before = state.jobs.length;
        state.jobs = state.jobs.filter(j => words.length && j.id !== words.join(" "));
        if (save()) current.ui.notify(`Cancelled ${before - state.jobs.length} message(s).`, "info");
        return;
      }
      const text = args.trim().slice(spec.length).trim();
      const now = Date.now();
      const at = spec === "reset" ? state.reset : due(spec, now);
      if (spec === "reset" && (!at || at <= now)) return current.ui.notify("No upcoming Codex reset reported in this session. Use HH:MM or +2h.", "warning");
      if (!at || !text) return current.ui.notify("Use /schedule HH:MM|+30m|+2h|reset <message>, list or cancel [id]", "warning");
      if (spec === "reset") cancelAuto();
      const id = randomUUID().slice(0, 8);
      state.jobs.push({ id, text, at, reset: spec === "reset" });
      if (save()) current.ui.notify(`${id} scheduled for ${display(Math.max(at, state.reset ?? 0))} in this session.${file ? "" : " Memory only."}`, "info");
    },
  });
}
