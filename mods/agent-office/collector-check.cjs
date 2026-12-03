const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
function load(file, env) {
  const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const names = [...source.matchAll(/^export (?:const|(?:async )?function|class) (\w+)/gm)].map(match => match[1]);
  const main = source.match(/export default class (\w+)/)?.[1];
  const body = source.replace(/^import .*;\n/gm, '').replace(/export default class /, 'class ').replace(/^export /gm, '');
  return new Function(...Object.keys(env), body + '\nreturn {' + names.join(',') + (main ? `${names.length ? ',' : ''}default:${main}` : '') + '};')(...Object.values(env));
}
const model = load('projects.js', {}), S = load('wall-services.js', {});
const members = [
  { terminal: 't1', pane: 'p1', tab: 'tab1', workspaceFolder: '/repo/a' },
  { terminal: 't2', pane: 'p2', tab: 'tab2', workspaceFolder: '/repo/b' },
  { terminal: 't3', pane: 'p3', tab: 'tab1', workspaceFolder: '/repo/b' },
  { terminal: 't4', pane: 'p4', tab: 'tab2', workspaceFolder: '/repo/a' },
  { terminal: 't5', pane: 'p5', tab: 'tab1', workspaceFolder: '/repo/b' },
];
const room = { id: 'room-a', projectKey: 'local:a', machine: null, members };
const agent = { address: 't1', pane: 'p1', tab: 'tab1', title: 'π > 完成黑板', status: 'working', app: 'omp' };
const secondAgent = { ...agent, address: 't3', pane: 'p3', title: '第二个会话' };
let focus = { terminal: 't1', pane: 'p1', tab: 'tab1', space: room.id };
const service = { address: 't2', parent: 't1', state: 'live', foreground: { name: 'bash', pid: 44, argv: ['/bin/bash', '-lc', 'npm run serve:web | tee /tmp/dev.log'] } };
const directoryService = { address: 't4', state: 'live', foreground: { name: 'node', pid: 45, argv: ['npm run serve:other'] } };
const tabService = { address: 't5', state: 'live', foreground: { name: 'node', pid: 46, argv: ['npm run dev'] } };
let servicePresent = true, machineReady = true;
const records = () => [...(servicePresent ? [service] : []), directoryService, tabService, { address: 't1', state: 'live', created_ms: 7001, foreground: { pid: 77 } }, { address: 't3', state: 'live', created_ms: 7003, foreground: { pid: 88 } }];
let publications = [{ id: 'agent-1', kind: 'note', name: '结论', text: '接口已确认', published: true, source: 'Agent · t1' }, { id: 'agent-2', kind: 'file', name: '报告', path: '/tmp/report.html', published: true, source: 'Agent · t1', author: { terminal: 't1', createdMs: 7001 }, roomKey: room.projectKey, origin: 'local' }];
const sharedValues = { 'workspace.office-groups': [room], 'agent-columns.view': 'team' };
const projections = load('../agent-columns-spaces/path-groups.js', load('../agent-columns-spaces/project-bindings.js', {}));
const group = { id: room.id, projectKey: room.projectKey, binding: { machine: null }, entries: ['tab1', 'tab2'].map(id => ({ tab: { id }, members: members.filter(member => member.tab === id) })) };
function publishScope() {
  const view = sharedValues['agent-columns.view'];
  const focusKey = JSON.stringify([focus?.shown, focus?.terminal, focus?.agent, focus?.pane, focus?.tab, focus?.space]);
  const terminals = projections.scopedTerminals(group, view, focus, new Map(records().map(record => [record.address, record])));
  sharedValues['workspace.office-scope'] = { key: JSON.stringify([room.projectKey, view, focusKey, terminals]), roomKey: room.projectKey, space: room.id, view, focusKey, terminals };
}
publishScope();
const files = new Map(), pending = [], timers = new Map();
let sessionGate = null, sessionStarted = null, observerGate = null, observerStarted = null;
let windowActive = true, executions = 0, notifications = 0, todoText = '恢复二维码';
globalThis.window = { is_window_active: () => windowActive };
const cx = { notify() { notifications++; }, timer: { every(ms, fn) { timers.set(ms, fn); }, after() {} }, spawn(fn) { pending.push(Promise.resolve().then(() => fn(cx))); } };
async function flush() { while (pending.length) await Promise.all(pending.splice(0)); }
const env = { ...model, ...load('artifacts.js', {}), S, View: class {}, div() {}, svg() {}, A: {}, T: {}, D: {},
  agents: () => [agent, secondAgent], terminals: records, spaces: () => [], panes: () => [], machines: () => [{ name: null, layout: machineReady ? 'ready' : 'loading' }],
  focused: () => focus, shared: key => sharedValues[key], setShared: (key, value) => { sharedValues[key] = value; },
  appHome: () => '/app', readTextFile: async file => files.get(file) ?? null,
  writeTextFile: async (file, text, expected) => { if ((files.get(file) ?? null) !== expected) throw Error('stale'); files.set(file, text); },
  exec: async (command, args) => {
    executions++;
    if (command === 'mktemp') return { code: 0, stdout: '/tmp/wall-test\n' };
    if (args?.[1] === 'list') return { code: 0, stdout: JSON.stringify({ rooms: { 'local:a': publications } }) };
    if (args?.[1] === 'remove') { publications = publications.filter(card => card.id !== args[5]); return { code: 0, stdout: '' }; }
    if (args?.[0]?.endsWith('session-goal.cjs')) {
      if (sessionStarted) { const started = sessionStarted; sessionStarted = null; started(); }
      const gate = sessionGate; sessionGate = null;
      if (gate) await gate;
      const pid = args[1], task = { text: todoText, status: 'in_progress' };
      return { code: 0, stdout: JSON.stringify({ [pid]: { text: pid === '88' ? '第二个请求' : '优先恢复二维码', todo: pid === '88' ? [] : [task, { text: '验证展示', status: 'pending' }] } }) };
    }
    if (args?.[0]?.endsWith('wall-observer.cjs')) {
      if (observerStarted) { const started = observerStarted; observerStarted = null; started(); }
      if (observerGate) await observerGate;
      return { code: 0, stdout: JSON.stringify({ parsed: { urls: ['http://localhost:8081/'] }, qr: Array.from({ length: 21 }, () => Array(21).fill(true)), qrKind: 'generated', qrUrl: 'http://localhost:8081/', complete: true }) };
    }
    throw Error('unexpected command');
  }, run() {}, openOverlay() {}, fetch: async () => ({ ok: false }) };
env.VirtualListScrollHandle = { new: () => ({ scroll_to_item() {} }) };
const Office = load('main.js', env).default;
(async () => {
  const office = new Office(); office.init({}, cx); office.currentProject = room; await flush();
  let snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.ok(snapshot.some(card => card.kind === 'goal' && card.text === '优先恢复二维码' && card.source === '当前请求'));
  assert.equal(snapshot[0].kind, 'goal');
  assert.deepEqual(snapshot[0].tasks, [{ text: 't1: 恢复二维码', status: 'in_progress' }, { text: 't1: 验证展示', status: 'pending' }]);
  assert.ok(snapshot.some(card => card.kind === 'note' && card.text === '接口已确认'));
  assert.ok(snapshot.some(card => card.kind === 'file' && card.path === '/tmp/report.html'));
  assert.ok(snapshot.some(card => card.id === 't2' && card.qrKind === 'generated' && card.qr.length === 21));
  timers.get(500)(cx); await flush();
  const serviceIds = () => JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'].filter(card => /^t\d+$/.test(card.id)).map(card => card.id).sort();
  assert.deepEqual(serviceIds(), ['t2'], 'Team includes a child service across tabs and directories, excluding unrelated services');
  const initialTitle = agent.title;
  agent.title = ''; todoText = '无目标初始任务';
  office.refreshWall(cx); await flush();
  assert.equal(office.wallGoal, null);
  const beforeTodoUpdate = notifications;
  todoText = '无目标更新任务';
  office.refreshWall(cx); await flush();
  assert.ok(notifications > beforeTodoUpdate, 'TODO changes without a goal card must notify the wall renderer');
  assert.equal(office.wallTasks[0].text, 't1: 无目标更新任务');
  assert.equal(office.wallTasksScopeKey, office.currentWallScope().key);
  assert.deepEqual(serviceIds(), ['t2'], 'a TODO-only update must retain the current Team projection');
  agent.title = initialTitle; todoText = '恢复二维码';
  office.refreshWall(cx); await flush();
  sharedValues['agent-columns.view'] = 'directory'; publishScope();
  timers.get(500)(cx); await flush();
  assert.deepEqual(serviceIds(), ['t4'], 'directory uses the bound folder even when a child is in another folder');
  assert.deepEqual([...office.currentWallScope().terminals].sort(), ['t1', 't4']);
  sharedValues['agent-columns.view'] = 'default'; publishScope();
  timers.get(500)(cx); await flush();
  assert.deepEqual(serviceIds(), ['t5'], 'default includes the current tab only');
  assert.ok(office.wallTasks.some(task => task.text.startsWith('t1:')));
  sharedValues['agent-columns.view'] = 'team';
  assert.equal(office.currentWallScope().terminals.size, 0, 'a stale publisher view must not expose cached services');
  publishScope(); timers.get(500)(cx); await flush();
  const activeExecutions = executions;
  windowActive = false;
  timers.get(2000)(cx); await flush();
  timers.get(2000)(cx); await flush();
  assert.equal(executions, activeExecutions, 'inactive routine ticks must not launch collector subprocesses');
  windowActive = true;
  timers.get(500)(cx); await flush();
  assert.ok(executions > activeExecutions, 'reactivation refreshes even when the terminal focus is unchanged');
  const resumedExecutions = executions;
  timers.get(500)(cx); await flush();
  assert.equal(executions, resumedExecutions, 'active focus checks must not repeatedly collect unchanged state');
  focus = { terminal: 't3', pane: 'p3', tab: 'tab1', space: room.id }; publishScope();
  timers.get(500)(cx);
  assert.equal(office.wallGoal, null);
  await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.ok(snapshot.some(card => card.id === 'goal:t3' && card.text === '第二个请求'));
  assert.equal(snapshot.some(card => card.id === 'agent-2'), false, 'a file owned by the other Team must leave the delivery board');
  assert.equal(snapshot.some(card => card.id === 'goal:t1'), false);
  focus = { pane: 'mod-only', tab: 'tab1', space: room.id }; publishScope();
  timers.get(500)(cx); await flush();
  assert.equal(office.wallGoal, null, 'a mod-only focus must not retain another terminal goal');
  assert.deepEqual(serviceIds(), []);
  focus = { terminal: 't1', pane: 'p1', tab: 'tab1', space: room.id }; publishScope();
  timers.get(500)(cx); await flush();
  const beforeArchiveUpdate = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  const otherFiles = ['other-1', 'other-2'].map(id => ({ id, kind: 'file', name: id, path: `/tmp/${id}.md`, roomKey: room.projectKey, author: { terminal: 't3', createdMs: 7003 } }));
  const beforeArchiveNotify = notifications;
  publications.push(...otherFiles);
  office.refreshWall(cx); await flush();
  let archiveSnapshot = JSON.parse(files.get('/tmp/wall-test/services.json'));
  assert.deepEqual(archiveSnapshot['local:a'], beforeArchiveUpdate, 'an unrelated employee file update must not change the focused board');
  assert.deepEqual(archiveSnapshot._workstationFiles[room.id].map(card => card.id), ['agent-2', 'other-1', 'other-2']);
  assert.ok(notifications > beforeArchiveNotify, 'an out-of-scope archive update must repaint its visible desk');
  const unchangedArchiveNotify = notifications;
  office.refreshWall(cx); await flush();
  assert.equal(notifications, unchangedArchiveNotify, 'identical archive data must not add redraws');
  sharedValues['workspace.office-groups'].push({ ...room, id: 'duplicate-space', members: [members[2]] });
  office.refreshWall(cx); await flush();
  archiveSnapshot = JSON.parse(files.get('/tmp/wall-test/services.json'));
  assert.deepEqual(archiveSnapshot._workstationFiles['duplicate-space'].map(card => card.id), ['other-1', 'other-2']);
  assert.equal(archiveSnapshot._workstationFiles[room.id].length, 3, 'Spaces sharing a roomKey keep independent workstation snapshots');
  sharedValues['workspace.office-groups'].pop();
  publications = publications.filter(card => !otherFiles.some(file => file.id === card.id));
  const beforeArchiveRemoval = notifications;
  office.refreshWall(cx); await flush();
  assert.ok(notifications > beforeArchiveRemoval, 'removing out-of-scope files must repaint the desk');
  assert.deepEqual(JSON.parse(files.get('/tmp/wall-test/services.json'))._workstationFiles[room.id].map(card => card.id), ['agent-2']);
  sharedValues['office-wall.remove-request'] = { token: 1, roomKey: 'local:a', id: 'agent-1' };
  office.refreshWall(cx); await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.equal(snapshot.some(card => card.id === 'agent-1'), false);
  assert.equal(snapshot.some(card => card.id === 'agent-2'), true);
  sharedValues['office-wall.remove-request'] = { token: 2, roomKey: 'local:a', id: 'goal:t1' };
  office.refreshWall(cx); await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.equal(snapshot.some(card => card.id === 'goal:t1'), false);
  const foreground = service.foreground;
  service.foreground = null;
  office.refreshWall(cx); await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.equal(snapshot.find(card => card.id === 't2')?.status, 'unknown', 'missing process information must not delete the QR');
  service.foreground = { name: 'zsh', pid: 45, argv: ['-zsh'] };
  office.refreshWall(cx); await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.equal(snapshot.some(card => card.id === 't2'), false, 'returning to the shell removes the service and its QR');
  service.foreground = foreground;
  office.refreshWall(cx); await flush();
  assert.ok(office.wallCards['local:a'].t2.qr, 'restarting a service discovers its QR again');
  servicePresent = false; machineReady = false;
  office.refreshWall(cx); await flush();
  assert.equal(office.wallCards['local:a'].t2.status, 'unknown', 'an unavailable machine does not prove a service exited');
  machineReady = true;
  office.refreshWall(cx); await flush();
  snapshot = JSON.parse(files.get('/tmp/wall-test/services.json'))['local:a'];
  assert.equal(snapshot.some(card => card.id === 't2'), false, 'a closed terminal removes the service and its QR from the shared snapshot');
  servicePresent = true; service.foreground = foreground; publishScope();
  let releaseSession;
  sessionGate = new Promise(resolve => { releaseSession = resolve; });
  const sessionPending = new Promise(resolve => { sessionStarted = resolve; });
  office.refreshWall(cx); const sessionRun = flush(); await sessionPending;
  sharedValues['agent-columns.view'] = 'directory'; publishScope(); timers.get(500)(cx);
  assert.deepEqual(office.wallTasks, [], 'changing view clears the old TODOs immediately');
  releaseSession(); await sessionRun;
  assert.deepEqual(serviceIds(), ['t4'], 'an old asynchronous collection cannot overwrite the new projection');
  assert.deepEqual(office.wallTasks, [{ text: 't1: 恢复二维码', status: 'in_progress' }, { text: 't1: 验证展示', status: 'pending' }]);
  let releaseObserver;
  observerGate = new Promise(resolve => { releaseObserver = resolve; });
  const observerPending = new Promise(resolve => { observerStarted = resolve; });
  office.refreshWall(cx); const observerRun = flush(); await observerPending;
  service.foreground = { name: 'zsh', pid: 99, argv: ['-zsh'] };
  sharedValues['agent-columns.view'] = 'team'; publishScope(); timers.get(500)(cx);
  observerGate = null; releaseObserver(); await observerRun;
  assert.equal(office.wallCards['local:a'].t2, undefined, 'an observation started before shell return must not resurrect the stopped service');
  assert.deepEqual(serviceIds(), []);
  service.foreground = foreground; service.state = 'finished';
  office.refreshWall(cx); await flush();
  assert.deepEqual(serviceIds(), [], 'a finished record still in the model must remove its service');
  sharedValues['workspace.office-scope'] = { ...sharedValues['workspace.office-scope'], roomKey: 'other-room' };
  assert.equal(office.currentWallScope().terminals.size, 0, 'a snapshot for another room cannot reveal cached services');
  publishScope();
  sharedValues['workspace.office-scope'] = { ...sharedValues['workspace.office-scope'], space: 'other-space' };
  assert.equal(office.currentWallScope().terminals.size, 0, 'a duplicate roomKey in another Space must not reveal cached services');
  console.log('Collector goal, agent publication, QR and removal integration checks passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
