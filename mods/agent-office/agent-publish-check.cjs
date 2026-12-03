const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const script = path.join(__dirname, 'agent-publish.cjs');
assert.ok(fs.existsSync(script), 'Agent publication command must exist');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-publish-check-'));
try {
  const env = { ...process.env, HERDR_APP_HOME: home, HC_TERMINAL_ID: '' };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const target = path.join(home, 'report.html');
  fs.writeFileSync(target, '<h1>Report</h1>');
  const note = run('pin', '--room', 'room-a', '--title', '结论', '--text', '接口已确认');
  assert.equal(note.status, 0, note.stderr);
  const file = run('pin', '--room', 'room-a', '--title', '报告', '--file', target);
  assert.equal(file.status, 0, file.stderr);
  const listed = run('list');
  assert.equal(listed.status, 0, listed.stderr);
  const rows = JSON.parse(listed.stdout).rooms['room-a'];
  assert.equal(rows.length, 2);
  assert.ok(rows.some(card => card.kind === 'note' && card.text === '接口已确认'));
  const artifact = rows.find(card => card.kind === 'file');
  assert.equal(artifact.path, fs.realpathSync(target));
  assert.equal(run('remove', '--room', 'room-b', '--id', artifact.id).status !== 0, true);
  assert.equal(run('remove', '--room', 'room-a', '--id', artifact.id).status, 0);
  assert.equal(fs.readFileSync(target, 'utf8'), '<h1>Report</h1>');
  assert.equal(JSON.parse(run('list').stdout).rooms['room-a'].length, 1);
  assert.notEqual(run('pin', '--room', 'room-a', '--title', '坏数据', '--file', path.join(home, 'missing')).status, 0);
  env.HC_TERMINAL_ID = 't-local';
  const membership = { projectKey: 'room-b', machine: null, members: [{ terminal: 't-local' }] };
  fs.writeFileSync(path.join(home, 'shared.json'), JSON.stringify({ 'workspace.office-groups': [membership] }));
  const automatic = run('pin', '--title', '自动归属', '--text', '可见内容');
  assert.equal(automatic.status, 0, automatic.stderr);
  assert.equal(JSON.parse(automatic.stdout).roomKey, 'room-b');
  fs.writeFileSync(path.join(home, 'shared.json'), JSON.stringify({ 'workspace.office-groups': [membership, { ...membership, projectKey: 'room-c' }] }));
  assert.notEqual(run('pin', '--title', '不明确', '--text', '不能乱归属').status, 0);
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const fixture = path.join(home, 'terminals.json');
  const identities = {
    child: { address: 'child', state: 'live', parent: 'parent', created_ms: 101, pid: 1001, status: 'working', foreground: { name: 'omp', pid: 2001 } },
    parent: { address: 'parent', state: 'live', parent: null, created_ms: 99, pid: 1000, status: 'blocked', foreground: { name: 'omp', pid: 2000 } },
  };
  fs.writeFileSync(fixture, JSON.stringify(identities));
  fs.writeFileSync(path.join(bin, 'hc'), `#!${process.execPath}\nconst fs = require('node:fs'); const rows = JSON.parse(fs.readFileSync(process.env.HC_FIXTURE, 'utf8')); const row = process.argv[2] === 'get' && rows[process.argv[3]]; if (!row) process.exit(1); process.stdout.write(JSON.stringify(row));\n`, { mode: 0o700 });
  env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  env.HC_FIXTURE = fixture;
  env.HC_TERMINAL_ID = 'child';
  const parentRoom = { id: 'space-a', projectKey: 'room-a', machine: null, members: [{ terminal: 'parent', pane: 'parent-pane' }] };
  fs.writeFileSync(path.join(home, 'shared.json'), JSON.stringify({ 'workspace.office-groups': [parentRoom] }));
  const childPin = run('pin', '--title', '子任务报告', '--file', target);
  assert.equal(childPin.status, 0, childPin.stderr);
  const childFile = JSON.parse(childPin.stdout);
  assert.deepEqual(childFile.author, { terminal: 'child', createdMs: 101 });
  assert.deepEqual(childFile.workstation, { terminal: 'parent', createdMs: 99, space: 'space-a' });
  const override = JSON.parse(run('pin', '--room', 'other-room', '--title', '显式项目', '--file', target).stdout);
  assert.equal(override.workstation, undefined);
  identities.child.created_ms = undefined;
  fs.writeFileSync(fixture, JSON.stringify(identities));
  assert.notEqual(run('pin', '--title', '未知身份', '--file', target).status, 0);
  env.HC_TERMINAL_ID = 'parent';
  for (const status of ['idle', 'done', 'blocked', 'working']) {
    identities.parent.status = status;
    fs.writeFileSync(fixture, JSON.stringify(identities));
    const published = run('pin', '--title', '真实作者报告', '--file', target);
    assert.equal(published.status, 0, published.stderr);
    const record = JSON.parse(published.stdout);
    assert.deepEqual(record.author, { terminal: 'parent', createdMs: 99 });
    assert.deepEqual(record.workstation, { terminal: 'parent', createdMs: 99, space: 'space-a' });
  }
  identities.parent.state = 'finished';
  fs.writeFileSync(fixture, JSON.stringify(identities));
  assert.notEqual(run('pin', '--title', '已退出作者', '--file', target).status, 0);
  console.log('Agent publication, room isolation and source preservation checks passed.');
} finally { fs.rmSync(home, { recursive: true, force: true }); }
