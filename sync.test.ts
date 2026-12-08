import { expect, test } from 'bun:test';
import { closeOwned, metadataArgs, plan, wanted, workspaceOf, type Hermit, type Pane, type Snapshot } from './sync';

const hermit = (name: string, transport = 'up'): Hermit => ({ name, project_dir: `/p/${name}`, runtime: 'docker', transport, state: 'present' });
const pane = (pane_id: string, workspace_id: string, cwd: string): Pane => ({ pane_id, tab_id: `${workspace_id}:t`, workspace_id, cwd, terminal_id: `term_${pane_id}` });
const snap = (panes: Pane[], labels: Record<string, string> = {}): Snapshot =>
  ({ panes, workspaces: Object.entries(labels).map(([workspace_id, label]) => ({ workspace_id, label })) });

test('workspaceOf prefers the workspace named after the hermit, then its dir, then a dir below it', () => {
  const all = snap([pane('a:p1', 'a', '/p/x-test'), pane('b:p1', 'b', '/p/x/sub'), pane('c:p1', 'c', '/p/y')], { d: 'y' });
  expect(workspaceOf({ name: 'x', project_dir: '/p/x' }, all)).toBe('b');
  expect(workspaceOf({ name: 'y', project_dir: '/p/y' }, all)).toBe('d');
  expect(workspaceOf({ name: 'z', project_dir: '/p/z' }, all)).toBeUndefined();
});

test('wanted skips hermits that are down or have no workspace', () => {
  const all = snap([pane('a:p1', 'a', '/p/up'), pane('b:p1', 'b', '/p/down')]);
  expect(wanted([hermit('up'), hermit('down', 'down'), hermit('elsewhere')], all).map(w => w.key)).toEqual(['a:/p/up']);
});

test('plan opens wanted panes that are not live and drops owned panes no longer wanted', () => {
  const want = wanted([hermit('up')], snap([pane('a:p1', 'a', '/p/up')]));
  const owned = { 'a:/p/up': 'a:p9', 'a:/p/gone': 'a:p8', 'b:/p/up': 'b:p7' };
  const result = plan(want, owned, new Set(['a:p1', 'a:p8']));
  expect(result.open.map(w => w.key)).toEqual(['a:/p/up']);
  expect(result.close).toEqual(['a:/p/gone', 'b:/p/up']);
});

test('metadataArgs reports the title and the task counts as tokens', () => {
  expect(metadataArgs({ ...hermit('x'), agent_name: 'X', working_on: 'Fix it', open: 3, waiting: 0 }))
    .toEqual(['--display-agent', 'X', '--title', 'Fix it', '--token', 'open=3', '--token', 'waiting=0']);
  expect(metadataArgs({ ...hermit('x'), working_on: null })).toEqual(['--display-agent', 'x', '--clear-title']);
});

test('closeOwned closes a live pane, forgets a gone one, and keeps one whose close failed', () => {
  const closed: string[] = [];
  const live = new Set(['a:p1 term_1']);
  expect(closeOwned('a:p1 term_1', live, id => { closed.push(id); })).toBe(true);
  expect(closed).toEqual(['a:p1']);
  expect(closeOwned('a:p2 term_2', live, () => { throw new Error('unexpected'); })).toBe(true);
  expect(closeOwned('a:p1 term_1', live, () => { throw new Error('plugin pane not found'); })).toBe(false);
});
