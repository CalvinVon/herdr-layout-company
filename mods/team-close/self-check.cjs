const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/^import .*;\n/gm, '').replace('export default class TeamClose', 'class TeamClose');
function element() {
  const node = { attrs: {}, items: [] };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === 'child') target.items.push(args[0]);
      else if (key === 'children') target.items.push(...args[0]);
      else target.attrs[key] = args;
      return proxy;
    };
  } });
  return proxy;
}
const text = node => typeof node === 'string' ? node : (node?.items ?? []).map(text).join(' ');
const find = (node, id) => node?.attrs?.id?.[0] === id ? node : (node?.items ?? []).map(child => find(child, id)).find(Boolean);
let properties = { overlay: 'dialog', terminal: 'remote/t1', title: '项目经理', members: 3 };
const actions = [], closed = [];
const cx = { focus_handle: () => ({ focus() {} }), stop_propagation() {}, notify() {} };
const api = { View: class {}, div: element, h_flex: element, v_flex: element, props: () => properties,
  theme: () => ({ popover: '#fff', foreground: '#111', dim: '#666', muted: '#555', blocked: '#965a00', accent: '#155eef', border: '#ddd', solid: '#155eef', raised: '#fff', solid_foreground: '#fff' }),
  run: (name, args) => actions.push({ name, args }), closeOverlay: id => closed.push(id) };
const Dialog = new Function(...Object.keys(api), `${source}\nreturn TeamClose;`)(...Object.values(api));
function dialog() { const view = new Dialog(); view.init(null, cx); return view; }
function key(view, key, shift = false) { view.render().attrs.on_key_down[0]({ key, modifiers: { shift } }, cx); }
let view = dialog();
assert.match(text(view.render()), /3 个下属会话/);
key(view, 'enter');
assert.equal(actions.length, 0, 'Enter initially cancels without ending a session');
key(dialog(), 'escape');
assert.equal(actions.length, 0, 'Escape cancels without ending any terminal');
view = dialog(); key(view, 'tab'); key(view, 'enter');
assert.deepEqual(actions.pop(), { name: 'terminal.kill', args: { terminal: 'remote/t1', confirmed: true, keep_children: true } });
view = dialog(); key(view, 'left'); key(view, 'enter');
assert.deepEqual(actions.pop(), { name: 'terminal.kill', args: { terminal: 'remote/t1', confirmed: true, keep_children: false } });
view = dialog(); key(view, 'tab', true); key(view, 'right'); key(view, 'enter');
assert.equal(actions.length, 0, 'reverse navigation wraps to Cancel');
for (const choice of [0, 1, 2]) {
  find(dialog().render(), `team-close-${choice}`).attrs.on_click[0]({}, cx);
  if (choice === 0) assert.equal(actions.length, 0);
  else assert.deepEqual(actions.pop(), { name: 'terminal.kill', args: { terminal: 'remote/t1', confirmed: true, keep_children: choice === 1 } });
}
properties = { ...properties, command: { name: 'tab.close', args: { id: 'remote/tab1' } } };
view = dialog();
assert.match(text(view.render()), /此标签页的 TL 和独立会话/);
find(view.render(), 'team-close-1').attrs.on_click[0]({}, cx);
assert.deepEqual(actions.pop(), { name: 'tab.close', args: { id: 'remote/tab1', confirmed: true, keep_children: true } });
assert.ok(closed.every(id => id === 'dialog'), 'actions close only their own overlay');
console.log('Team close dialog checks passed: cancel, keyboard, single TL, whole Team, remote address and tab scope.');
