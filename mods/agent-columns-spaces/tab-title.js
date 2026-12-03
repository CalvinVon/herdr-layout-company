/** @param {string|null|undefined} value */
export const clean = value => (value ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

/** @param {any} terminal */
export function runningCommand(terminal) {
  const foreground = terminal?.foreground;
  const argv = (foreground?.argv ?? []).filter(Boolean);
  if (/^(?:zsh|bash|sh|dash|ksh|fish|nu|pwsh|powershell|cmd)(?:\.exe)?$/i.test(foreground?.name ?? "")
    && argv.slice(1).every(arg => /^-(?:[il]+|-login|-interactive)$/.test(arg))) return "";
  return argv.join(" ") || foreground?.name || "";
}

// Automatic tab names follow the lead agent; explicit names stay unchanged.
/** @param {{id: string, name: string, named?: boolean}} tab @param {import('herdr').PaneInfo[]} all @param {Map<string,any>} [terminals] */
export function tabTitle(tab, all, terminals) {
  const mine = all.filter(p => p.tab === tab.id && p.terminal);
  const lead = mine.find(p => p.program?.agent) ?? mine.find(p => p.focused) ?? mine[0];
  const command = !lead?.program?.agent && !lead?.status ? runningCommand(terminals?.get(lead?.terminal)) : "";
  const raw = (lead?.title ?? "").trim();
  const live = clean(raw);
  const telling = live && live !== lead?.program?.name && !/^[~/]|^[A-Za-z]:\\/.test(raw)
    && !live.includes("@") && live.toLowerCase() !== lead?.program?.key;
  return (tab.name === lead?.program?.name || !tab.named) && (command || telling) ? command || live : tab.name;
}
