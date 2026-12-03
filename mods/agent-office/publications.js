import { exec, window, shared, openOverlay } from "herdr";

export function localPublicationPath(path) {
  return typeof path === "string" && !path.includes("\0") && !/^(?:\\\\|\/\/)/.test(path) && /^(?:\/|[A-Za-z]:[\\/])/.test(path);
}

// Herdr confines module imports to each mod; keep this click route local.
export async function openPublication(card, project) {
  if (card.machine || card.origin && card.origin !== "local" || project?.machine || card.author?.terminal?.includes("/") || /^Agent · [^\s]+\//.test(card.source || "")) throw new Error("发布文件仅支持本机路径");
  if (!localPublicationPath(card.path)) throw new Error("文件路径必须是本机绝对路径");
  const roomKey = project?.projectKey || project?.roomKey;
  if (card.roomKey && card.roomKey !== roomKey) throw new Error("文件不属于当前项目");
  if (/\.(?:html?|pdf)$/i.test(card.path)) {
    const platform = window()?.platform;
    const command = platform === "windows" ? "rundll32" : platform === "macos" ? "open" : "xdg-open";
    const args = platform === "windows" ? ["url.dll,FileProtocolHandler", card.path] : [card.path];
    const result = await exec(command, args);
    if (result.code !== 0) throw new Error(result.stderr || `退出码 ${result.code}`);
    return;
  }
  const groups = shared("workspace.office-groups");
  const rooms = Array.isArray(groups) ? groups.filter(room => !room.machine && room.projectKey === roomKey) : [];
  const room = rooms.find(room => room.id === project?.id) ?? rooms[0];
  if (!room) throw new Error("本机项目已不可用，无法定位 Files 预览");
  openOverlay({ mod: "files-markdown", kind: "dialog", width: 900, height: 680,
    props: { publication: { path: card.path, roomKey, roomName: room.name, space: room.id, cwd: room.folder, on: null } } });
}
