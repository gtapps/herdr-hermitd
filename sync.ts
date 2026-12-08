// Keeps one resident pane per running hermit in the herdr workspace for
// that hermit, and lists each hermit's background helpers in its own pane.
// Hermits and helpers come from the hermitd CLI; panes are this plugin's own.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HERDR = process.env.HERDR_BIN_PATH || 'herdr';
const PLUGIN = process.env.HERDR_PLUGIN_ID || 'gtapps.hermitd';
const ROOT = process.env.HERDR_PLUGIN_ROOT || '.';
// Never the plugin root: a linked plugin's root is its Git checkout.
const STATE_DIR = process.env.HERDR_PLUGIN_STATE_DIR ?? '';
const TICK_MS = 15_000;
// Helpers load when the pane starts and when the `helpers` action leaves this file.
// No timed refresh: each `hermitd agents` call starts Claude Code in the hermit.
const HELPERS_REQUEST = path.join(STATE_DIR, 'helpers.request');

export type Hermit = { name: string; project_dir: string; runtime: string; transport: string; state: string; agent_name?: string; execution?: string; working_on?: string | null; open?: number; waiting?: number };
export type Helper = { name: string; kind: string; state?: string; status?: string };
export type Pane = { pane_id: string; tab_id: string; workspace_id: string; cwd: string; terminal_id: string };
export type Workspace = { workspace_id: string; label: string };
export type Snapshot = { panes: Pane[]; workspaces: Workspace[] };
export type Want = { key: string; workspace: string; hermit: Hermit };

function run(cmd: string, args: string[], env?: Record<string, string>): string {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: env && { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 2).join(' ')}: ${(r.stderr || r.stdout || r.error?.message || '').trim()}`);
  return r.stdout;
}
const herdr = (...args: string[]) => JSON.parse(run(HERDR, args)).result;
const hermitd = (...args: string[]) => JSON.parse(run('hermitd', args));
const snapshot = (): Snapshot => herdr('api', 'snapshot').snapshot;
const up = (h: Hermit) => h.state === 'present' && h.transport === 'up';
// Pane ids are reused after a herdr restart; the terminal id is not.
export const ref = (p: Pane) => `${p.pane_id} ${p.terminal_id}`;
const paneId = (r: string) => r.split(' ')[0];
const hermitEnv = (h: Hermit) => ({ HERMIT_DIR: h.project_dir, HERMIT_NAME: h.name, HERMIT_RUNTIME: h.runtime });

function read<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(path.join(STATE_DIR, file), 'utf8')); } catch { return fallback; }
}
const write = (file: string, value: unknown) => fs.writeFileSync(path.join(STATE_DIR, file), JSON.stringify(value));
// The recorded hermits pane, if it is still open.
function liveSyncPane(): string | undefined {
  const pane = read<{ pane?: string }>('sync.json', {}).pane;
  return pane && snapshot().panes.some(p => ref(p) === pane) ? pane : undefined;
}

// The workspace named after the hermit, else one with a pane in its project dir, else below it.
export function workspaceOf(hermit: Pick<Hermit, 'name' | 'project_dir'>, s: Snapshot): string | undefined {
  const dir = hermit.project_dir;
  return s.workspaces.find(w => w.label === hermit.name)?.workspace_id
    ?? s.panes.find(p => p.cwd === dir)?.workspace_id
    ?? s.panes.find(p => p.cwd.startsWith(dir + '/'))?.workspace_id;
}

export function wanted(hermits: Hermit[], s: Snapshot): Want[] {
  return hermits.flatMap(hermit => {
    const workspace = up(hermit) ? workspaceOf(hermit, s) : undefined;
    return workspace ? [{ key: `${workspace}:${hermit.project_dir}`, workspace, hermit }] : [];
  });
}

// Panes to open (wanted, not live) and owned panes to drop (no longer wanted). Owned
// values and the live set hold `ref`s.
export function plan(want: Want[], owned: Record<string, string>, live: Set<string>) {
  const keys = new Set(want.map(w => w.key));
  return {
    open: want.filter(w => !live.has(owned[w.key])),
    close: Object.keys(owned).filter(key => !keys.has(key)),
  };
}

// Closes an owned pane; true once it is gone. A plain pane close, because herdr drops
// plugin ownership of open panes when the plugin is unlinked and installed again.
export function closeOwned(pane: string, live: Set<string>, close = (id: string) => { run(HERDR, ['pane', 'close', id]); }): boolean {
  return !live.has(pane) || attempt(() => close(paneId(pane)));
}

function openPane(w: Want): string {
  // No --cwd: herdr resolves the manifest's relative command paths against the working directory.
  const pane: Pane = herdr('plugin', 'pane', 'open', '--plugin', PLUGIN, '--entrypoint', 'resident', '--placement', 'tab',
    '--workspace', w.workspace, '--no-focus', ...Object.entries(hermitEnv(w.hermit)).flatMap(([k, v]) => ['--env', `${k}=${v}`])).plugin_pane.pane;
  // The tab name is cosmetic; a failure must not leave the opened pane unrecorded.
  try { run(HERDR, ['tab', 'rename', pane.tab_id, `resident: ${w.hermit.agent_name ?? w.hermit.name}`]); }
  catch (error) { console.error(`[hermitd] ${(error as Error).message}`); }
  return ref(pane);
}

// Display-only: herdr still owns the idle/working/blocked state it reads off the screen.
// The open and waiting task counts show as $open and $waiting in herdr's sidebar rows.
export function metadataArgs(h: Hermit): string[] {
  const title = h.working_on?.slice(0, 80);
  const tokens = (['open', 'waiting'] as const).flatMap(key => typeof h[key] === 'number' ? ['--token', `${key}=${h[key]}`] : []);
  return ['--display-agent', (h.agent_name ?? h.name).slice(0, 80), ...(title ? ['--title', title] : ['--clear-title']), ...tokens];
}

// True once per request the `helpers` action left.
function takeHelpersRequest(): boolean {
  try { fs.unlinkSync(HELPERS_REQUEST); return true; } catch { return false; }
}

async function loop() {
  const self = snapshot().panes.find(p => p.pane_id === process.env.HERDR_PANE_ID);
  const me = self && ref(self);
  const other = liveSyncPane();
  if (other && other !== me) {
    console.log(`[hermitd] another hermits pane (${paneId(other)}) is running; closing this one.`);
    return;
  }
  write('sync.json', { pane: me });
  // The startup hook and the open action can race: the last writer runs, the other stops.
  await Bun.sleep(500);
  if (read<{ pane?: string }>('sync.json', {}).pane !== me) return;
  const owned = read<Record<string, string>>('panes.json', {});
  const reported = new Map<string, string>();
  let helpers = new Map<string, Helper[]>();
  let helpersAt = '';
  for (let tick = 0; ; tick++) {
    // Taken first, so a failing tick cannot leave the request file and skip the sleep below.
    const refreshHelpers = takeHelpersRequest() || tick === 0;
    try {
      const hermits: Hermit[] = hermitd('list', '--json');
      const all = snapshot();
      const want = wanted(hermits, all);
      if (refreshHelpers) {
        helpersAt = new Date().toLocaleTimeString();
        helpers = new Map();
        for (const { hermit } of want) {
          try { helpers.set(hermit.name, (hermitd('agents', hermit.name, '--json') as Helper[]).filter(a => a.kind === 'background' && a.state !== 'done')); }
          catch (error) { console.error(`[hermitd] ${hermit.name} helpers: ${(error as Error).message}`); }
        }
      }
      const live = new Set(all.panes.map(ref));
      const { open, close } = plan(want, owned, live);
      for (const key of close) {
        // Kept on a failed close, so the next tick retries it instead of opening a second pane.
        if (!closeOwned(owned[key], live)) continue;
        const hermit = hermits.find(h => key.endsWith(`:${h.project_dir}`));
        // Also when the pane is already gone: its tmux client can outlive it in a container.
        if (hermit) attempt(() => run('sh', [path.join(ROOT, 'attach.sh'), 'release'], hermitEnv(hermit)));
        delete owned[key];
      }
      if (close.length) write('panes.json', owned);
      // One at a time, so a full fleet does not attach all at once.
      for (const w of open) {
        attempt(() => { owned[w.key] = openPane(w); write('panes.json', owned); });
        await Bun.sleep(1000);
      }
      for (const w of want) {
        const args = metadataArgs(w.hermit);
        if (!owned[w.key] || reported.get(owned[w.key]) === args.join('\0')) continue;
        attempt(() => {
          run(HERDR, ['pane', 'report-metadata', paneId(owned[w.key]), '--source', PLUGIN, ...args]);
          reported.set(owned[w.key], args.join('\0'));
        });
      }
      render(hermits, want, helpers, helpersAt);
    } catch (error) {
      console.error(`[hermitd] ${new Date().toLocaleTimeString()} ${(error as Error).message}`);
    }
    // Wakes early when the `helpers` action asks for a refresh.
    for (let waited = 0; waited < TICK_MS && !fs.existsSync(HELPERS_REQUEST); waited += 1000) await Bun.sleep(1000);
  }
}

// One failing hermit must not stop the others.
function attempt(fn: () => void): boolean {
  try { fn(); return true; } catch (error) { console.error(`[hermitd] ${new Date().toLocaleTimeString()} ${(error as Error).message}`); return false; }
}

function render(hermits: Hermit[], want: Want[], helpers: Map<string, Helper[]>, helpersAt: string) {
  const lines = hermits.filter(h => h.state === 'present').flatMap(h => {
    const where = want.some(w => w.hermit.name === h.name) ? 'shown' : up(h) ? 'no workspace' : h.transport;
    return [
      `${h.name.padEnd(28)} ${String(h.execution ?? '').padEnd(10)} ${where.padEnd(13)} ${h.working_on ?? ''}`,
      ...(helpers.get(h.name) ?? []).map(a => `  helper ${a.name.padEnd(40)} ${a.state ?? a.status ?? ''}`),
    ];
  });
  process.stdout.write(`\x1b[2J\x1b[H[hermitd] ${new Date().toLocaleTimeString()}   helpers as of ${helpersAt}\n\n${lines.join('\n')}\n`);
}

// Startup hook and `open` action: make sure one hermits pane exists, in a "hermits" workspace.
function openSync() {
  const current = liveSyncPane();
  if (current) {
    if (process.env.HERDR_PLUGIN_EVENT !== 'startup') run(HERDR, ['plugin', 'pane', 'focus', paneId(current)]);
    return;
  }
  const existing = herdr('workspace', 'list').workspaces.find((w: Workspace) => w.label === 'hermits');
  const created = existing ? undefined : herdr('workspace', 'create', '--label', 'hermits', '--no-focus');
  const workspace = existing?.workspace_id ?? created.workspace.workspace_id;
  herdr('plugin', 'pane', 'open', '--plugin', PLUGIN, '--entrypoint', 'sync', '--placement', 'tab', '--workspace', workspace, '--no-focus');
  // A new workspace starts with a shell tab; the hermits tab replaces it.
  if (created) run(HERDR, ['tab', 'close', created.tab.tab_id]);
}

if (import.meta.main) {
  if (!STATE_DIR) {
    console.error('[hermitd] HERDR_PLUGIN_STATE_DIR is unset; run this through herdr.');
    process.exit(1);
  }
  if (process.argv[2] === '--open') openSync();
  else if (process.argv[2] === '--helpers') {
    // The hermits pane picks the request up within a second; opening or focusing it shows the result.
    fs.writeFileSync(HELPERS_REQUEST, '');
    openSync();
  } else await loop();
}
