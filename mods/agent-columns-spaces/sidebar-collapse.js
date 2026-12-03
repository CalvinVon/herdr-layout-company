import { layout, run, shared, setShared, spaces, panes } from "herdr";

/** @param {any} tree @param {string} id @returns {any} */
const find = (tree, id) => tree?.id === id ? tree : (tree?.children ?? []).map((/** @type {any} */ child) => find(child, id)).find(Boolean);
/** @param {string} id */
const collapsedKey = id => `sidebar-block-collapsed.${shared("layout")}.${id}`;
/** @param {string} id */
export const blockCollapsed = id => shared(collapsedKey(id)) === true;

/** @param {string} id */
export function toggleBlock(id) {
  const block = find(layout(), id);
  if (!block) return;
  const blocks = [block, find(layout(), id === "agents" ? "spaces" : "agents")].filter(Boolean);
  const sizeKey = id => `sidebar-block-size.${shared("layout")}.${id}`;
  // A dragged divider can leave both blocks fixed; preserve both before giving the remainder to one.
  if (blocks.every(item => !blockCollapsed(item.id))) {
    for (const item of blocks) setShared(sizeKey(item.id), { size: item.size });
  }
  setShared(collapsedKey(id), !blockCollapsed(id));
  for (const item of blocks) {
    const size = blockCollapsed(item.id)
      ? { px: item.id === "agents" ? 40 : 38 }
      : blocks.some(other => blockCollapsed(other.id))
        ? { weight: 1 }
        : shared(sizeKey(item.id))?.size ?? item.size;
    run("layout.resize", { id: item.id, ...size });
  }
}

export function restoreZoom(tab, pane, terminal) {
  const activeTab = spaces().find(space => space.active)?.tabs.find(item => item.active)?.id;
  const zoomed = panes().find(item => item.tab === activeTab && item.zoomed);
  if (zoomed && (tab !== zoomed.tab || (pane && pane !== zoomed.pane) || (terminal && terminal !== zoomed.terminal))) run("pane.zoom", { pane: zoomed.pane });
}

export function maximizePane(pane) {
  if (pane && panes().some(item => item.pane === pane && !item.zoomed)) run("pane.zoom", { pane });
}

