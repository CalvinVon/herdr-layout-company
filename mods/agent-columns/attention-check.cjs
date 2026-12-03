const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/^import .*;\n/gm, '').replace('export default class ', 'class ');
function element() {
  const node = { attrs: {}, items: [] };
  const view = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === 'when') { if (args[0]) args[1](view); }
      else if (key === 'child') target.items.push(args[0]);
      else if (key === 'children') target.items.push(...args[0]);
      else target.attrs[key] = args;
      return view;
    };
  } });
  return view;
}
const agent = { address: 't1', tab: 'tab', tab_name: 'Review', status: 'blocked', program: { key: 'omp' } };
let folded = false, settled = false;
let colors;
const calls = [];
const api = {
  View: class {}, div: element, svg: element, image: element, h_flex: element, v_flex: element,
  Input: { new: element }, theme: () => colors, props: () => ({}),
  terminals: () => [{ address: 't1' }], reportedAgents: () => [agent], panes: () => [],
  spaces: () => [{ tabs: [{ id: 'tab', settled }] }], focused: () => ({}),
  shared: key => key === 'agent-columns.sections-folded' ? { blocked: folded } : undefined,
  blockCollapsed: () => false, setAgentOrder() {}, restoreZoom() {}, maximizePane() {},
  run: (...args) => calls.push(args), setShared() {},
};
const Board = new Function(...Object.keys(api), `${source}\nreturn Board;`)(...Object.values(api));
const nodes = node => node && typeof node === 'object' ? [node, ...node.items.flatMap(nodes)] : [];
const find = (root, id) => nodes(root).find(node => node.attrs.id?.[0] === id);
const board = new Board(); board.observed = {};
for (const theme of ['macos-light', 'atom-one-dark']) {
  colors = JSON.parse(fs.readFileSync(path.join(__dirname, '../../themes', `${theme}.json`), 'utf8')).colors;
  for (const status of ['blocked', 'working', 'done', 'idle']) {
    agent.status = status;
    const root = board.render();
    const effects = nodes(root).filter(node => node.attrs.loop);
    assert.equal(effects.length, status === 'blocked' ? 2 : 0, 'only Needs you highlights its section and card');
    for (const effect of effects) {
      assert.equal(effect.attrs.loop[0], 'opacity');
      assert.equal(effect.attrs.loop[1].period, 2000);
      assert.ok(effect.attrs.loop[1].from < effect.attrs.loop[1].to);
      assert.equal(effect.items.length, 0, 'text and agent icons never pulse');
    }
    find(root, 'agent-t1').attrs.on_click[0]({ click_count: 1 });
    assert.deepEqual(calls.pop(), ['agent.focus', { terminal: 't1' }]);
  }
  agent.status = 'blocked'; folded = true;
  let root = board.render();
  assert.ok(find(root, 'section-attention-blocked'), 'a folded Needs you group still attracts attention');
  assert.equal(find(root, 'agent-attention-t1'), undefined);
  folded = false; settled = true;
  root = board.render();
  assert.equal(find(root, 'section-attention-blocked'), undefined, 'an empty group does not flash');
  settled = false;
}
console.log('Needs you checks passed: light/dark, blocked-only background pulse, state recovery, folded/empty groups and focus action.');
