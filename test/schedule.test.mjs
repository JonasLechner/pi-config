import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import schedule, { due, resetTime } from '../agent/extensions/schedule.ts';

const now = +new Date(2027, 0, 5, 18, 30);
const quota = 'You have hit your ChatGPT usage limit (plus plan). Try again in ~2 min.';
function session(t, id = 'a') {
  const events = {}, commands = {}, sent = [];
  const ctx = { cwd: 'test', mode: 'tui', isIdle: () => true, hasPendingMessages: () => false,
    ui: { notify() {}, setStatus() {} }, sessionManager: { getSessionId: () => id, getSessionFile: () => 'test.jsonl' } };
  schedule({ on: (k, f) => events[k] = f, registerCommand: (k, c) => commands[k] = c.handler, sendUserMessage: text => sent.push(text) });
  events.session_start({}, ctx);
  t.after(() => events.session_shutdown());
  return { ctx, events, sent, cmd: (k, a) => commands[k](a, ctx), limit() {
    events.agent_start(); events.message_end({ message: { role: 'assistant', provider: 'openai-codex', stopReason: 'error', errorMessage: quota } });
    events.agent_settled({ aborted: false });
  } };
}
test.beforeEach(t => {
  const home = mkdtempSync(join(tmpdir(), 'pi-schedule-'));
  const key = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const old = process.env[key]; process.env[key] = home;
  t.after(() => { if (old) process.env[key] = old; else delete process.env[key]; rmSync(home, { recursive: true, force: true }); });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
});
test('wall clock, relative, invalid and quota windows', () => {
  assert.equal(due('18:31', now), now + 60000);
  assert.equal(due('18:29', now), now + 1439 * 60000);
  assert.equal(due('+2h', now), now + 7200000);
  assert.equal(due('24:00', now), undefined);
  assert.equal(resetTime(quota, now), now + 155000);
  assert.equal(resetTime(`usage_limit_reached resets_at: ${now/1000+60}`, now), now+65000);
  for (const msg of ['429 Try again in ~2 min', 'ChatGPT usage limit', quota.replace('~2', '~5000')]) assert.equal(resetTime(msg, now), undefined);
});
test('reload restores only this session, waits while busy and consumes once', async t => {
  const a = session(t); await a.cmd('schedule', '+1m do this'); a.events.session_shutdown();
  const b = session(t, 'b'), c = session(t); c.ctx.isIdle = () => false;
  t.mock.timers.tick(60000); assert.deepEqual(c.sent, []);
  c.ctx.isIdle = () => true; t.mock.timers.tick(1000);
  assert.deepEqual(c.sent, ['do this']); assert.deepEqual(b.sent, []);
  const d = session(t); t.mock.timers.tick(60000); assert.deepEqual(d.sent, []);
});
test('manual reset replaces automatic continuation and never runs early', async t => {
  const s = session(t); s.limit(); await s.cmd('autoresume', 'on'); await s.cmd('schedule', 'reset check tests');
  t.mock.timers.tick(60000); t.mock.timers.tick(60000); t.mock.timers.tick(34999); assert.deepEqual(s.sent, []); t.mock.timers.tick(1);
  assert.deepEqual(s.sent, ['check tests']);
});
test('opt in only, cancellation, abort and session conflicts', async t => {
  const s = session(t); s.limit(); t.mock.timers.tick(160000); assert.deepEqual(s.sent, []);
  await s.cmd('autoresume', 'on'); s.limit(); await s.cmd('autoresume', 'off');
  await s.cmd('schedule', '+1m test'); await s.cmd('schedule', 'cancel'); t.mock.timers.tick(160000); assert.deepEqual(s.sent, []);
  await s.cmd('autoresume', 'on'); s.limit(); s.events.agent_settled({ aborted: true }); t.mock.timers.tick(160000); assert.deepEqual(s.sent, []);
  s.limit(); const other = session(t); t.mock.timers.tick(160000); assert.equal(s.sent.length + other.sent.length, 1);
});
