// The office: every agent is a coworker with a desk of their own. Working: typing.
// Idle: they walk to the water cooler and chat; idle long enough, they nap on the couch.
// Blocked: hand up at their desk (five minutes and the fire alarm goes). Done: cheering in
// confetti until you look. New agents come in the door; closed ones leave with a box.
// Sub-agents sit by their parent's desk as interns and graduate when they finish.
// Three finishes in five minutes and pizza arrives. A cat lives here. Lights go down after
// dark, the windows show the real weather, and the office decorates for the season.
// Hover anyone to see what they're working on; click them to go to their terminal.
import { View, div, svg, PathBuilder } from "gpui-kit";
import { Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { agents, terminals, spaces, panes, shared, setShared, focused, run, exec, appHome, readTextFile, writeTextFile, openOverlay, machines, settings } from "herdr";
import * as A from "./art.js";
import * as D from "./decor.js";
import * as T from "./themes.js";
import { ProjectSelection, projectRooms, roomState, ROOM_STATE_KEYS } from "./projects.js";
import * as S from "./wall-services.js";
import { artifactOwner, verifyArtifactOwners } from "./artifacts.js";
import { openPublication } from "./publications.js";

// Location is rounded before requesting the current conditions from Open-Meteo.
const WEATHER = true;
const WALK_SPEED = 0.16; // px per ms
const CAT_SPEED = 0.12;
const NAP_AFTER = 10 * 60 * 1000;
const ALARM_AFTER = 5 * 60 * 1000;
const SWEAT_AFTER = 30 * 60 * 1000;
const MUGS_AFTER = 60 * 60 * 1000;
const PARTY_FINISHES = 3, PARTY_WINDOW = 5 * 60 * 1000, PARTY_LENGTH = 8 * 60 * 1000;
const GRAD_BOW = 2500;
const COUCH_SEATS = 3;
const MIN_DESKS = 3;
const DAY = 86400000;
const CHAT = ["…", "☕", "lgtm", "standup?", "🍩", "ship it", "nice", "brb", "tabs > spaces", "🎉", "coffee?", "hmm"];
const PIZZA_CHAT = ["🍕", "nom", "pizza!", "🍕", "best day", "nom nom"];
const CODE = ["#7fd1b9", "#f2b866", "#9aa8ff", "#e88fb0"];
const CONFETTI = ["#e05252", "#e0b43d", "#58b368", "#3d8be0", "#9b6bdc", "#e05c8c"];
const POSTERS = [["SHIP\nIT", "#e07a5f"], ["LGTM", "#3d8be0"], ["BE KIND\nTO YOUR\nAGENTS", "#58a368"], ["push\n--force?\nno.", "#9b6bdc"]];
const STATUS = { working: "#3d8be0", blocked: "#e05252", done: "#58c26b", idle: "#9aa0aa" };
// The sidebar's space colors (mods/my-spaces), by stored name.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

function sky(hour) {
  if (hour < 5 || hour >= 21) return { top: "#141c38", bottom: "#2a3766", stars: true };
  if (hour < 7) return { top: "#9cc3e6", bottom: "#f4b98a" };
  if (hour < 17) return { top: "#7fc4f0", bottom: "#c4e6f8" };
  if (hour < 19) return { top: "#f7c98b", bottom: "#f29a6b" };
  return { top: "#3a3a6e", bottom: "#e07a5f" };
}
const lightsDown = (hour) => hour >= 20 || hour < 6;

// WMO weather codes (Open-Meteo) to what the windows show.
function weatherKind(code) {
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 51) return "rain";
  if (code === 45 || code === 48) return "fog";
  if (code >= 2) return "clouds";
  return "clear";
}

function season(d) {
  const m = d.getMonth(), day = d.getDate();
  if ((m === 11 && day === 31) || (m === 0 && day <= 2)) return "newyear";
  if (m === 11) return "winter";
  if (m === 9 || (m === 10 && day <= 7)) return "halloween";
  if (m === 1 && day === 14) return "valentine";
  return null;
}

const rotate = (list, n) => list.map((_, i) => list[(i + n) % list.length]);
const clock = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const remote = (address) => address.includes("/");
const mugOf = (a) => {
  const names = `${a.program?.key ?? ""} ${a.app ?? ""}`;
  return Object.entries(A.MUGS).find(([k]) => names.includes(k))?.[1] ?? A.PALETTE.mug;
};
// Live sub-agents under `addr`, however deep.
const descendants = (all, addr) =>
  all.filter((k) => k.parent === addr && k.state === "live").flatMap((k) => [k, ...descendants(all, k.address)]);

function loadNumber(key) {
  try { return Number(localStorage.getItem(key)) || null; } catch { return null; }
}
function saveNumber(key, n) {
  try { localStorage.setItem(key, String(n)); } catch {}
}

const wallQRPaths = new WeakMap();
function wallQR(matrix, unit, id) {
  let geometry = wallQRPaths.get(matrix);
  if (!geometry || geometry.unit !== unit) {
    const path = PathBuilder.fill();
    for (let y = 0; y < matrix.length; y++) {
      for (let x = 0; x < matrix.length;) {
        if (!matrix[y][x]) { x++; continue; }
        const start = x;
        while (x < matrix.length && matrix[y][x]) x++;
        path.add_polygon([[(start + 4) * unit, (y + 4) * unit], [(x + 4) * unit, (y + 4) * unit], [(x + 4) * unit, (y + 5) * unit], [(start + 4) * unit, (y + 5) * unit]], true);
      }
    }
    geometry = { unit, path: path.build() };
    wallQRPaths.set(matrix, geometry);
  }
  const size = (matrix.length + 8) * unit;
  return div().id(id).size(size).relative().flex_none().bg("#ffffff")
    .child(globalThis.window.paint_path(geometry.path, "#000000").absolute().left(0).top(0).w(size).h(size));
}

export default class Office extends View {
  init(_props, cx) {
    this.size = { width: 1400, height: 250 };
    this.todoScroll = VirtualListScrollHandle.new();
    this.plateWidths = {};
    Object.assign(this, roomState());
    this.projectSelection = new ProjectSelection();
    this.projectSelection.lastRequest = shared("agent-office.requested-project")?.token ?? 0;
    this.roomStates = new Map();
    this.currentProject = null;
    this.weather = null;
    this.overviewSnapshot = [];
    this.wallCards = {};
    this.wallPins = {};
    this.wallExtras = {};
    this.wallPublications = {};
    this.wallGoal = null;
    this.wallTasks = [];
    this.wallDismissed = {};
    this.wallLastRequest = shared("office-wall.remove-request")?.token;
    this.wallFileText = null;
    this.wallClosed = false;
    this.wallWindowActive = globalThis.window.is_window_active();
    this.createWallFile(cx);
    cx.timer.every(500, cx => {
      const active = globalThis.window.is_window_active();
      const resumed = active && !this.wallWindowActive;
      this.wallWindowActive = active;
      const key = this.currentWallScope().key;
      const changed = key !== this.wallFocusKey;
      const request = shared("office-wall.remove-request");
      const removal = request?.token !== undefined && request.token !== this.wallLastRequest;
      if (!changed && !resumed && !removal) return;
      if (changed) {
        this.wallFocusKey = key;
        this.wallGoal = null;
        this.wallTasks = [];
        this.wallTasksScopeKey = null;
        this.wallExtras = Object.fromEntries(Object.entries(this.wallPublications).map(([room, cards]) => [room, [...cards]]));
        cx.notify();
      }
      if (this.wallBusy || !this.wallFile) this.wallRefreshPending = true;
      else this.refreshWall(cx);
    });
    cx.timer.every(2000, cx => {
      if (globalThis.window.is_window_active()) this.refreshWall(cx);
      else this.wallWindowActive = false;
    });
    cx.timer.every(1000, () => this.publishOverview());
    this.now = new Date();
    this.incident = loadNumber("office.incident") ?? Date.now();
    saveNumber("office.incident", this.incident);
    cx.timer.every(30000, (cx) => { this.now = new Date(); cx.notify(); });
    cx.timer.every(9000, (cx) => { if (this.wanderCat()) cx.notify(); });
    if (WEATHER) {
      this.refreshWeather(cx);
      cx.timer.every(30 * 60 * 1000, (cx) => this.refreshWeather(cx));
    }
  }

  createWallFile(cx) {
    cx.spawn(async cx => {
      try {
        const result = await exec("mktemp", ["-d", "-t", "herdr-office-wall"]);
        if (result.code !== 0 || !result.stdout.trim()) throw new Error("无法创建临时目录");
        const dir = result.stdout.trim();
        if (this.wallClosed) { await exec("rm", ["-rf", dir]); return; }
        this.wallDir = dir;
        this.wallFile = `${dir}/services.json`;
        await writeTextFile(this.wallFile, "{}", null);
        this.wallFileText = "{}";
        if (globalThis.window.is_window_active() || this.wallRefreshPending) {
          this.wallRefreshPending = false;
          this.refreshWall(cx);
        }
      } catch (error) { this.wallError = String(error); cx.notify(); }
    });
  }

  async close() {
    this.wallClosed = true;
    if (this.wallDir) await exec("rm", ["-rf", this.wallDir]);
  }

  currentWallScope(project = this.currentProject) {
    const scope = shared("workspace.office-scope"), focus = focused();
    const view = shared("agent-columns.view") ?? "directory";
    const focusKey = JSON.stringify([focus?.shown, focus?.terminal, focus?.agent, focus?.pane, focus?.tab, focus?.space]);
    const valid = scope?.view === view && scope.focusKey === focusKey && !project?.machine
      && scope.roomKey === project?.projectKey && scope.space === project?.id && Array.isArray(scope.terminals);
    return { key: valid ? scope.key : JSON.stringify([null, project?.id, view, focusKey]), roomKey: valid ? scope.roomKey : null,
      space: valid ? scope.space : null, view, terminals: new Set(valid ? scope.terminals : []) };
  }

  projectCardsFor(project = this.currentProject) {
    const roomKey = project?.projectKey;
    const pins = this.wallPins[roomKey] ?? [];
    const services = [...Object.values(this.wallCards[roomKey] ?? {}), ...(this.wallExtras[roomKey] ?? [])]
      .map(card => ({ ...card, qr: card.qr ?? pins.find(pin => pin.id === card.id)?.qr }));
    return S.orderWallCards([...services, ...pins.filter(pin => !services.some(card => card.id === pin.id))]);
  }

  wallCardsFor(project = this.currentProject, cards = this.projectCardsFor(project)) {
    const roomKey = project?.projectKey, scope = this.currentWallScope(project), records = terminals();
    return cards.filter(card => {
      if (card.kind === "file") {
        const owner = artifactOwner(card, project, records, this.wallIdentities);
        return owner ? scope.terminals.has(owner) : true;
      }
      if (card.kind === "goal") return scope.terminals.has(card.id.slice("goal:".length));
      return !this.wallCards[roomKey]?.[card.id] || scope.terminals.has(card.id);
    });
  }

  refreshWall(cx) {
    if (this.wallBusy || !this.wallFile || this.wallClosed) return;
    this.wallBusy = true;
    cx.spawn(async cx => {
      try {
        const groups = shared("workspace.office-groups");
        const rooms = Array.isArray(groups) ? groups.filter(group => !group.machine && group.projectKey) : [];
        try {
          const text = await readTextFile(`${appHome()}/office-wall-pins.json`);
          this.wallPins = S.parseWallPins(text);
          this.wallPinError = null;
        } catch (error) { this.wallPinError = String(error); }
        const all = terminals();
        const agentList = agents();
        const agentAddresses = new Set(agentList.map(agent => agent.address));
        const byAddress = new Map(all.map(terminal => [terminal.address, terminal]));
        const request = shared("office-wall.remove-request");
        if (request?.token && request.token !== this.wallLastRequest) {
          this.wallLastRequest = request.token;
          const existing = this.wallCards[request.roomKey]?.[request.id];
          const publication = (this.wallPublications[request.roomKey] ?? []).find(card => card.id === request.id);
          this.wallRemoveError = null;
          if (publication) {
            try {
              const removed = await exec("node", [`${appHome()}/mods/agent-office/agent-publish.cjs`, "remove", "--room", request.roomKey, "--id", request.id]);
              if (removed.code !== 0) throw new Error("移除 Agent 发布失败");
            } catch { this.wallRemoveError = { roomKey: request.roomKey, id: request.id }; }
          } else if (this.wallGoal?.roomKey === request.roomKey && this.wallGoal.card.id === request.id) {
            this.wallDismissed[`${request.roomKey}:${request.id}`] = this.wallGoal.card.text;
            this.wallGoal = null;
          } else if (existing) {
            this.wallDismissed[`${request.roomKey}:${request.id}`] = existing.signature;
            delete this.wallCards[request.roomKey][request.id];
          }
        }
        try {
          const published = await exec("node", [`${appHome()}/mods/agent-office/agent-publish.cjs`, "list"]);
          if (published.code !== 0) throw new Error("读取 Agent 发布失败");
          const data = JSON.parse(published.stdout);
          if (!data?.rooms || typeof data.rooms !== "object" || Array.isArray(data.rooms)) throw new Error("Agent 发布数据无效");
          this.wallPublications = data.rooms;
          this.wallIdentities = await verifyArtifactOwners([...Object.values(data.rooms).flat(), ...Object.values(this.wallPins).flat()], all, async address => {
            const result = await exec("hc", ["get", address, "--json"]);
            if (result.code !== 0) throw new Error("无法核验文件作者");
            return JSON.parse(result.stdout);
          });
          this.wallPublicationError = null;
        } catch (error) { this.wallPublicationError = String(error); }
        const candidates = [];
        for (const room of rooms) for (const member of room.members ?? []) {
          const address = member.terminal;
          const terminal = byAddress.get(address);
          if (!address || address.includes("/") || agentAddresses.has(address) || !terminal) continue;
          const foreground = S.serviceForeground(terminal);
          const previous = this.wallCards[room.projectKey]?.[address];
          if (terminal.state === "finished") { if (previous) delete this.wallCards[room.projectKey][address]; continue; }
          if (!foreground) {
            if (previous) {
              if (terminal.foreground) delete this.wallCards[room.projectKey][address];
              else this.wallCards[room.projectKey][address] = { ...previous, status: "unknown" };
            }
            continue;
          }
          if (this.wallDismissed[`${room.projectKey}:${address}`] === foreground.signature) continue;
          candidates.push({ room: room.projectKey, member, terminal, foreground });
        }
        const ready = machines().find(machine => machine.name == null)?.layout === "ready";
        for (const cards of Object.values(this.wallCards)) for (const [address, card] of Object.entries(cards)) {
          if (!byAddress.has(address) || byAddress.get(address).state === "finished") {
            if (ready || byAddress.get(address)?.state === "finished") delete cards[address];
            else cards[address] = S.reconcileService(card, { complete: false });
          }
        }
        const offset = (this.wallOffset ?? 0) % Math.max(candidates.length, 1);
        const batch = candidates.slice(offset).concat(candidates.slice(0, offset)).slice(0, 4);
        this.wallOffset = offset + batch.length;
        const results = await Promise.all(batch.map(async item => {
          try {
            const history = this.wallCards[item.room]?.[item.member.terminal] ? "200" : "5000";
            const observed = await exec("node", [`${appHome()}/mods/agent-office/wall-observer.cjs`, item.member.terminal, history]);
            if (observed.code !== 0) throw new Error("终端观察失败");
            const data = JSON.parse(observed.stdout);
            return { ...item, data, parsed: data.parsed, qr: data.qr };
          } catch (error) { return { ...item, error: String(error) }; }
        }));
        if (this.wallClosed) return;
        const latest = shared("workspace.office-groups");
        const currentRecords = new Map(terminals().map(terminal => [terminal.address, terminal]));
        for (const item of results) {
          if (!Array.isArray(latest) || !latest.some(room => !room.machine && room.projectKey === item.room && room.members?.some(member => member.terminal === item.member.terminal))) continue;
          const address = item.member.terminal;
          const cards = this.wallCards[item.room] ??= {};
          const previous = cards[address];
          const current = currentRecords.get(address), foreground = S.serviceForeground(current);
          if (!current || current.state === "finished" || current.foreground && !foreground) {
            if (previous && (current || ready)) delete cards[address];
            continue;
          }
          if (foreground?.signature !== item.foreground.signature) { if (previous) cards[address] = { ...previous, status: "unknown" }; continue; }
          if (item.error) { if (previous) cards[address] = { ...previous, status: "unknown" }; continue; }
          if (!item.parsed && !item.qr) { if (previous && !item.data.complete) cards[address] = { ...previous, status: "unknown" }; continue; }
          const urls = item.parsed?.urls ?? [];
          const observation = { id: address, pane: item.member.pane, name: item.foreground.name, signature: item.foreground.signature, urls, qr: item.qr, qrKind: item.data.qrKind, qrUrl: item.data.qrUrl, complete: item.data.complete === true, status: item.data.complete === true ? "running" : "unknown" };
          if (previous && previous.signature !== observation.signature && JSON.stringify(previous.urls) === JSON.stringify(urls)) cards[address] = { ...previous, status: "unknown" };
          else if (previous?.signature === observation.signature) {
            const keepOriginal = previous.qr && (previous.qrKind ?? "terminal") === "terminal" && observation.qrKind !== "terminal";
            cards[address] = S.reconcileService(previous, { ...observation, qr: keepOriginal ? previous.qr : observation.qr ?? previous.qr, qrKind: keepOriginal ? "terminal" : observation.qrKind ?? previous.qrKind, qrUrl: keepOriginal ? undefined : observation.qrUrl ?? previous.qrUrl, urls: urls.length ? urls : previous.urls });
          }
          else cards[address] = observation;
        }
        const focus = focused(), scope = this.currentWallScope();
        let goal = S.activeSessionGoal(Array.isArray(latest) ? latest : [], agents(), focus);
        if (!goal || !scope.terminals.has(goal.card.id.slice("goal:".length))) goal = null;
        const raw = new Map(terminals().map(terminal => [terminal.address, terminal]));
        const pidByTerminal = new Map([...scope.terminals].flatMap(address => {
          const pid = raw.get(address)?.foreground?.pid;
          return pid == null ? [] : [[address, String(pid)]];
        }));
        const pids = [...new Set(pidByTerminal.values())];
        if (!pids.length) this.wallTasks = [];
        else {
          const request = await exec("node", [`${appHome()}/mods/agent-office/session-goal.cjs`, ...pids]);
          if (this.wallClosed) return;
          if (this.currentWallScope().key !== scope.key || [...pidByTerminal].some(([address, pid]) => String(terminals().find(terminal => terminal.address === address)?.foreground?.pid) !== pid)) {
            this.wallRefreshPending = true;
            return;
          }
          if (request.code === 0) {
            const state = JSON.parse(request.stdout);
            this.wallTasks = [...scope.terminals].flatMap(address => (state[pidByTerminal.get(address)]?.todo ?? []).map(task => ({
              ...task, text: `${address}: ${task.text}`,
            })));
            const goalPid = goal && pidByTerminal.get(goal.card.id.slice("goal:".length));
            const text = goalPid && state[goalPid]?.text;
            if (typeof text === "string" && text.length >= 4) goal.card = { ...goal.card, text, source: "当前请求" };
          }
        }
        this.wallTasksScopeKey = scope.key;
        if (goal) goal.card = { ...goal.card, tasks: this.wallTasks };
        this.wallGoal = goal;
        if (this.wallGoal && this.wallDismissed[`${this.wallGoal.roomKey}:${this.wallGoal.card.id}`] === this.wallGoal.card.text) this.wallGoal = null;
        this.wallExtras = Object.fromEntries(Object.entries(this.wallPublications).map(([room, cards]) => [room, [...cards]]));
        if (this.wallGoal) (this.wallExtras[this.wallGoal.roomKey] ??= []).push(this.wallGoal.card);
        const todo = this.wallTasks;
        const todoState = JSON.stringify([this.wallGoal?.card.id, todo]);
        if (todoState !== this.todoState) {
          this.todoState = todoState;
          if (todo.length) this.todoScroll.scroll_to_item(S.todoAnchor(todo), "top");
        }
        const project = this.currentProject;
        const visible = project?.projectKey ? { [project.projectKey]: this.wallCardsFor(project).map(({ signature, complete, ...card }) => card) } : {};
        const records = terminals();
        visible._workstationFiles = Object.fromEntries(rooms.map(room => [room.id,
          this.projectCardsFor(room).filter(card => artifactOwner(card, room, records, this.wallIdentities)),
        ]));
        this.wallError = results.some(item => item.error) || this.wallPublicationError ? "部分内容读取失败" : null;
        const state = JSON.stringify([visible, this.wallError, this.todoState]);
        const changed = state !== this.wallState;
        this.wallState = state;
        visible._updatedAt = Date.now();
        const text = JSON.stringify(visible);
        if (text !== this.wallFileText) {
          await writeTextFile(this.wallFile, text, this.wallFileText);
          this.wallFileText = text;
        }
        if (changed) cx.notify();
      } catch (error) { this.wallError = String(error); cx.notify(); }
      finally {
        this.wallBusy = false;
        if (this.wallRefreshPending) { this.wallRefreshPending = false; this.refreshWall(cx); }
      }
    });
  }
  publishOverview() {
    const encoded = JSON.stringify(this.overviewSnapshot);
    if (encoded !== this.publishedOverview) {
      this.publishedOverview = encoded;
      setShared("agent-office.projects", this.overviewSnapshot);
    }
  }

  openWallFile(card, cx) {
    const project = this.currentProject;
    cx.spawn(async cx => {
      try { await openPublication(card, project); }
      catch (error) { this.wallError = `打开文件失败：${String(error)}`; cx.notify(); }
    });
  }

  openArtifactBag(files, cx) {
    if (files.length === 1) { this.openWallFile(files[0], cx); return; }
    const project = this.currentProject;
    openOverlay({ mod: "office-wall", kind: "dialog", width: 760, height: 650, props: {
      roomKey: project.projectKey, roomName: project.name, space: project.id,
      services: files, serviceFile: this.wallFile, fileIds: files.map(file => file.id),
    } });
  }

  openWallGoal(card) {
    const project = this.currentProject;
    openOverlay({ mod: "office-wall", kind: "dialog", width: 760, height: 650, props: {
      roomKey: project.projectKey, roomName: project.name, space: project.id, services: [card], detailId: card.id,
    } });
  }

  useProject(project) {
    if (project.id !== this.currentProject?.id) {
      this.sceneOffset = 0;
      if (this.currentProject) this.roomStates.set(this.currentProject.id, Object.fromEntries(ROOM_STATE_KEYS.map(key => [key, this[key]])));
      Object.assign(this, this.roomStates.get(project.id) ?? roomState());
    }
    this.currentProject = project;
  }

  refreshWeather(cx) {
    cx.spawn(async (cx) => {
      try {
        if (!this.where) {
          const r = await fetch("https://ipwho.is/");
          if (!r.ok) return;
          const j = await r.json();
          if (j.success !== true || !Number.isFinite(j.latitude) || !Number.isFinite(j.longitude) || Math.abs(j.latitude) > 90 || Math.abs(j.longitude) > 180) return;
          this.where = { lat: j.latitude.toFixed(1), lon: j.longitude.toFixed(1) };
        }
        if (!this.where) return;
        const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${this.where.lat}&longitude=${this.where.lon}&current=weather_code`);
        if (!r.ok) return;
        const j = await r.json();
        const code = j.current?.weather_code;
        if (!Number.isInteger(code) || code < 0 || code > 99) return;
        this.weather = weatherKind(code);
        cx.notify();
      } catch {}
    });
  }

  // Desks are handed out once, lowest free first, so nobody swaps seats. Agents that
  // closed head for the door with a box.
  seat(list, door, cx) {
    const live = new Set(list.map((a) => a.address));
    for (const k of Object.keys(this.desk)) {
      if (live.has(k)) continue;
      const at = this.at[k];
      if (this.started && at && this.seen[k]) {
        this.leaving[k] = this.seen[k].pal;
        this.walk(`leave:${k}`, "door", door.x, door.y, WALK_SPEED, cx, at);
      }
      delete this.desk[k]; delete this.at[k]; delete this.idleSince[k]; delete this.blockedSince[k]; delete this.seen[k];
    }
    const taken = new Set(Object.values(this.desk));
    for (const a of list) {
      if (a.address in this.desk) continue;
      let i = 0;
      while (taken.has(i)) i++;
      this.desk[a.address] = i;
      taken.add(i);
    }
  }

  // Since-when for idle and blocked, finishes for the pizza, and the incident sign.
  track(list, now, cx) {
    const changed = {};
    for (const s of spaces()) for (const t of s.tabs ?? []) changed[t.id] = t.changed_at;
    for (const a of list) {
      const was = this.seen[a.address]?.status;
      if (a.status !== "idle") delete this.idleSince[a.address];
      else this.idleSince[a.address] ??= changed[a.tab] ?? now;
      if (a.status !== "blocked") delete this.blockedSince[a.address];
      else this.blockedSince[a.address] ??= was === "blocked" || !was ? (changed[a.tab] ?? now) : now;
      if (this.started && a.status === "done" && was && was !== "done") this.finishes.push(now);
      this.seen[a.address] = { status: a.status, pal: this.seen[a.address]?.pal ?? A.look(a.address) };
    }
    if (this.party && now - this.party.start >= PARTY_LENGTH) this.party = null;
    this.finishes = this.finishes.filter((t) => now - t < PARTY_WINDOW);
    if (!this.party && this.finishes.length >= PARTY_FINISHES) {
      this.party = { start: now };
      this.finishes = [];
      cx.timer.after(PARTY_LENGTH + 50, cx => cx.notify());
    }
    if (list.some((a) => a.status === "blocked") && now - this.incident > 60000) {
      this.incident = now;
      saveNumber("office.incident", now);
    }
  }

  // Starts a walk when a walker's spot changes; returns where it is (or is heading).
  // `start`: where a new walker appears (the door), instead of at its spot.
  walk(key, spot, x, y, speed, cx, start) {
    const now = Date.now();
    const fresh = !this.at[key] && Boolean(start);
    const at = this.at[key] ?? (start ? { ...start, spot: null } : null);
    if (!at) return (this.at[key] = { spot, x, y, fromX: x, until: 0, dur: 1 });
    if (at.spot === spot && at.x === x && at.y === y) return at;
    const dur = Math.max(400, Math.hypot(x - at.x, y - at.y) / speed);
    this.at[key] = { spot, x, y, fromX: at.x, until: now + dur, dur, face: at.face };
    if (spot === "door" || fresh) this.doorUntil = Math.max(this.doorUntil ?? 0, now + dur);
    cx.timer.after(dur + 30, (cx) => cx.notify());
    return this.at[key];
  }

  geometry(W, H, deskCount) {
    return T.officeGeometry(W, H, deskCount, this.currentProject);
  }

  // Picks the cat's next stop: a nap on an empty keyboard, or a sit somewhere on the floor.
  wanderCat() {
    const g = this.g;
    if (!g) return false;
    const c = this.cat;
    if (c.goal === "sleep" && this.away.includes(c.desk) && Date.now() - c.since < 60000) return false;
    if (this.away.length && Math.random() < 0.45) {
      this.cat = { goal: "sleep", desk: this.away[Math.floor(Math.random() * this.away.length)], since: Date.now() };
    } else {
      const span = g.couchX + A.COUCH.width * g.P - g.x0;
      this.cat = { goal: "sit", desk: null, x: Math.round(g.x0 + Math.random() * span), since: Date.now() };
    }
    return true;
  }

  render(cx) {
    const zoom = settings().zoom;
    const W = this.size.width / zoom, H = this.size.height / zoom;
    const groups = shared("workspace.office-groups");
    const rooms = projectRooms(Array.isArray(groups) ? groups : [], agents(), T.themeFor, this.projectSelection.targets);
    const project = this.projectSelection.choose(rooms, focused(), shared("agent-office.requested-project")) ?? { id: "loading", name: "正在载入项目办公室…", agents: [], members: [], theme: T.themeFor({ id: "loading" }) };
    this.useProject(project);
    this.overviewSnapshot = rooms.map(room => ({ id: room.id, projectKey: room.projectKey, duplicateOf: room.duplicateOf, name: room.name, folder: room.folder, machine: room.machine, theme: room.theme, active: room.active, target: room.target,
      agents: room.agents.map(agent => ({ address: agent.address, pane: agent.pane, tab: agent.tab, status: agent.status })) }));
    const list = project.agents;
    const here = list.filter(a => !remote(a.address));
    for (const agent of here) if (!this.tabOrder.includes(agent.tab)) this.tabOrder.push(agent.tab);
    const all = terminals();
    const parents = new Map(all.map(terminal => [terminal.address, terminal.parent]));
    here.sort((a, b) => this.tabOrder.indexOf(a.tab) - this.tabOrder.indexOf(b.tab) || Number(Boolean(parents.get(a.address))) - Number(Boolean(parents.get(b.address))));
    const now = Date.now();
    const deskCount = Math.max(MIN_DESKS, here.length);
    const g = (this.g = this.geometry(W, H, deskCount));
    A.setScale(g.P);
    const projectCards = this.projectCardsFor(project);
    const wallCards = this.wallCardsFor(project, projectCards);
    this.artifactFiles = new Map();
    for (const card of projectCards) {
      const owner = artifactOwner(card, project, all, this.wallIdentities);
      if (!owner) continue;
      if (!this.artifactFiles.has(owner)) this.artifactFiles.set(owner, []);
      this.artifactFiles.get(owner).push(card);
    }
    const wallBoardWidth = 412 + wallCards.filter(card => card.kind !== "goal" && card.kind !== "file").length * 190;
    const canvasWidth = Math.max(g.contentWidth, g.wallLeft + g.wallWidth + wallBoardWidth + 24);
    this.seat(here, g.door, cx);
    here.forEach((agent, index) => { this.desk[agent.address] = index; });
    this.track(list, now, cx);
    const P = g.P;
    const byDesk = {};
    for (const a of here) byDesk[this.desk[a.address]] = a;
    const tabs = {};
    for (const s of spaces()) for (const t of s.tabs ?? []) tabs[t.id] = t;

    // The pizza: the courier walks in, leaves it on the counter, and walks out.
    const party = this.party;
    const counter = { x: g.zoneX + 2 * P, y: g.floorY };
    const courierTrip = party ? Math.max(400, Math.hypot(counter.x - g.door.x, counter.y - g.door.y) / WALK_SPEED) : 0;
    const pizzaHere = party && now >= party.start + courierTrip;

    // Where everyone goes. Long idlers take the couch while there's room; the rest
    // gather around the cooler (or the pizza), alternating sides, further out each pair.
    const idle = here.filter((a) => a.status === "idle").sort((a, b) => this.idleSince[a.address] - this.idleSince[b.address]);
    const nappers = pizzaHere ? [] : idle.filter((a) => now - this.idleSince[a.address] > NAP_AFTER).slice(0, COUCH_SEATS);
    const chatters = idle.filter((a) => !nappers.includes(a));
    const place = {};
    nappers.forEach((a, k) => { place[a.address] = { spot: "couch", x: g.couchX + (k * 10 - 1) * P, y: g.floorY, face: 1 }; });
    const hub = pizzaHere ? { left: g.zoneX - 12 * P, right: g.zoneX + A.COUNTER.width * P - 4 * P }
      : { left: g.coolerX - (A.PERSON - 3) * P, right: g.coolerX + A.COOLER.width * P - 2 * P };
    chatters.forEach((a, k) => {
      const left = k % 2 === 0;
      const ring = Math.floor(k / 2) * 9 * P;
      place[a.address] = { spot: pizzaHere ? "pizza" : "cooler", x: left ? hub.left - ring : hub.right + ring, y: g.floorY, face: left ? 1 : -1 };
    });
    for (const a of here) {
      const d = g.deskPos(this.desk[a.address]);
      place[a.address] ??= { spot: "desk", x: d.x, y: d.y, face: 1 };
    }
    this.away = here.filter((a) => place[a.address].spot !== "desk").map((a) => this.desk[a.address]);
    if (this.cat.goal === "sleep" && !this.away.includes(this.cat.desk)) this.wanderCat();

    const alarmed = here.filter((a) => a.status === "blocked" && now - (this.blockedSince[a.address] ?? now) > ALARM_AFTER);
    // Only what the viewport can show is built; walk state still advances for everyone.
    const spanLeft = (this.sceneOffset ?? 0) - 240, spanRight = (this.sceneOffset ?? 0) + W + 240;
    const visible = (x, width = 80) => x + width >= spanLeft && x <= spanRight;
    const people = here.flatMap((a) => {
      const p = place[a.address];
      const start = this.started ? g.door : null;
      const at = this.walk(a.address, p.spot, p.x, p.y, WALK_SPEED, cx, start);
      return visible(at.x) ? [this.person(a, at, g, p.face, tabs[a.tab], alarmed.includes(a))] : [];
    });
    const desks = Array.from({ length: deskCount }, (_, i) => i).flatMap((i) => {
      const pos = g.deskPos(i);
      if (!visible(pos.x)) return [];
      const a = byDesk[i];
      return [this.deskAt(i, pos, g, a, a && tabs[a.tab])];
    });

    const hour = this.now.getHours();
    const dark = lightsDown(hour);
    const when = season(this.now);
    const hovered = here.find((a) => a.address === this.hovered);
    this.started = true;

    return div().id("office").size_full().flex().relative().overflow_hidden().bg(project.theme.wall)
      .on_size_change((size, cx) => { if (this.size.width !== size.width || this.size.height !== size.height) { this.size = size; cx.notify(); } })
      .child(div().id("office-scene").flex_1().min_w(0).h_full().relative().overflow_hidden()
        .on_scroll_wheel((event, cx) => {
          const delta = (Math.abs(event.delta.x) > Math.abs(event.delta.y) ? event.delta.x : event.delta.y) / zoom;
          const width = event.bounds ? event.bounds.width / zoom : W;
          this.sceneOffset = Math.max(0, Math.min(canvasWidth - width, (this.sceneOffset ?? 0) - delta));
          cx.notify();
        }).child(div().w(canvasWidth).h(H).relative().left(-Math.min(this.sceneOffset ?? 0, Math.max(0, canvasWidth - W))).children([
        ...this.room(canvasWidth, H, g, sky(hour), list, all, now, when),
        ...here.flatMap((a, i) => i > 0 && here[i - 1].tab !== a.tab ? [div().id(`tab-divider-${i}`).absolute().left(g.deskPos(i).x - 3 * P).top(g.floorY - 28 * P).w(2 * P).h(27 * P).bg(project.theme.trim)] : []),
        ...desks,
        this.prop(A.COUNTER, g.zoneX, g),
        ...(pizzaHere ? [this.prop({ width: A.COUNTER.width, rects: A.PIZZA_BOX }, g.zoneX, g)] : []),
        this.prop(A.COOLER, g.coolerX, g),
        this.prop(A.COUCH, g.couchX, g),
        this.prop(A.PLANT, g.plantR, g),
        when === "winter" ? this.prop(A.TREE, g.plantL - 3 * P, g) : this.prop(A.PLANT, g.plantL, g),
        ...(when === "halloween" ? [this.prop(A.PUMPKIN, g.plantL + 10 * P, g), this.prop(A.PUMPKIN, g.plantR - 9 * P, g),
          ...(pizzaHere ? [] : [this.prop(A.PUMPKIN, g.zoneX + 13 * P, g, 11 * P)])] : []),
        ...here.flatMap((a) => this.interns(a, descendants(all, a.address).filter(child => !here.some(agent => agent.address === child.address)), g)),
        ...this.graduates(g, now, cx),
        ...people,
        ...this.leavers(g, now),
        ...(party ? [this.courier(party, counter, courierTrip, g, now, cx)] : []),
        this.kitty(g, cx),
        ...(dark ? this.night(canvasWidth, H, g, byDesk, deskCount, when) : []),
        ...(alarmed.length ? D.alarm(canvasWidth, H, g.deskPos(this.desk[alarmed[0].address]).x + 27 * P) : []),
        ...(hovered && this.at[hovered.address] ? [this.thought(hovered, this.at[hovered.address], g)] : []),
        ...(list.length ? [] : [this.sign(canvasWidth, g)]),
      ])));
  }

  room(W, H, g, s, list, all, now, when) {
    const weather = this.weather ?? (when === "winter" ? "snow" : null);
    const turns = new Map(all.map(t => [t.address, t.turn ?? 0]));
    const star = [...list].sort((a, b) => (turns.get(b.address) ?? 0) - (turns.get(a.address) ?? 0))[0];
    const remotes = list.filter(a => remote(a.address)).map(a => ({ address: a.address, pane: a.pane, pal: A.look(a.address), machine: a.address.split("/")[0], name: a.space_name, status: a.status, title: a.title || a.tab_name || a.space_name }));
    const count = status => list.filter(a => a.status === status).length;
    const napping = list.filter(a => this.at[a.address]?.spot === "couch").length;
    const interns = list.reduce((n, a) => n + descendants(all, a.address).length, 0);
    const h = g.wallHeight;
    const stripHeight = h + g.wallStagger;
    const fixtureScale = g.fixtureScale;
    const fixtures = [
      [120, D.windowPane(0, 0, 120, h, s, weather, true)],
      [96, D.incidentSign(0, 0, h, Math.floor((now - this.incident) / DAY), count("blocked") > 0)],
      [84, D.portrait(0, 0, h, !this.currentProject?.members?.length ? { cat: true, name: "Office Cat" } : star && (turns.get(star.address) ?? 0) > 0 ? { pal: A.look(star.address), name: star.space_name, remote: remote(star.address) } : null)],
      [70, D.poster(0, 0, h, POSTERS[0])],
      [30 * fixtureScale, T.roomFixture(this.currentProject, fixtureScale)],
      [150, D.whiteboard(0, 0, [["#3d8be0", `WORKING  ${count("working")}`, true, "office-count-working"], ["#58a368", `DONE     ${count("done")}`, true, "office-count-done"], ["#e05252", `BLOCKED  ${count("blocked")}`, true, "office-count-blocked"], ["#8a8f99", `ON BREAK ${count("idle") - napping}`, true, "office-count-idle"], ["#6b5fb5", `NAPPING  ${napping}`, napping > 0, "office-count-napping"], ["#c0643f", `INTERNS  ${interns}`, interns > 0, "office-count-interns"], ["#d94a3a", "PIZZA!!", Boolean(this.party), "office-party"], ["#426c79", `WEATHER  ${this.weather ?? "unavailable"}`, true, "office-weather"]], h)],
      remotes.length ? [158, D.videoWall(0, 0, h, remotes)] : [120, D.windowPane(0, 0, 120, h, s, weather, false)],
    ];
    const roomKey = this.currentProject?.projectKey;
    const wallCards = this.wallCardsFor();
    const serviceTiles = wallCards.filter(card => card.kind !== "goal" && card.kind !== "file");
    const fileCards = wallCards.filter(card => card.kind === "file");
    const goal = wallCards.find(card => card.kind === "goal");
    const boardWidth = 412 + serviceTiles.length * 190;
    const boardHeight = Math.min(h + 10, g.wallBottom - 40);
    const tasks = this.wallTasksScopeKey === this.currentWallScope().key ? this.wallTasks : [];
    return [
      ...T.roomBackdrop(W, H, g, this.currentProject, s, weather),
      div().id("wall-fixtures").absolute().left(g.wallLeft + boardWidth + 12).top(40).w(fixtures.reduce((sum, [w]) => sum + w, 0) + 12 * (fixtures.length - 1)).h(stripHeight).flex().gap(12).children(g.wallOrder.map((index, position) => {
        const [w, el] = fixtures[index];
        return div().relative().flex_none().w(w).h(h).mt(position % 2 * g.wallStagger).child(el);
      })),
      div().id("office-service-wall").absolute().left(g.wallLeft).top(40).w(boardWidth).h(boardHeight).p(5).bg("#7a5c3e")
        .child(div().size_full().p(5).bg("#fbf8f1").flex().gap(6).text_color("#3b3b44")
          .child(div().w(176).flex_none().min_h(0).flex().flex_col().gap(3)
            .child(div().font_bold().text_size(11).child(`信息墙 · ${wallCards.length}`))
            .when(Boolean(this.wallError || this.wallPinError), el => el.child(div().text_size(9).text_color("#b04136").child("部分信息读取失败")))
            .child(div().id("office-todo-board").flex_1().min_h(0).p(3).bg("#6d4c36")
              .on_click((_event, cx) => cx.stop_propagation())
              .on_scroll_wheel((_event, cx) => cx.stop_propagation())
              .child(div().size_full().p(4).bg("#263f3b").relative()
                .when(!tasks.length, el => el.child(div().text_size(8).text_color("#aabeb0").child("暂无 TODO")))
                .when(Boolean(tasks.length), el => el.child(v_virtual_list("office-todo-scroll", tasks.length,
                  // shortcut: conservative row-height estimate, use measured scrolling when the host exposes it.
                  tasks.map(task => 8 + String(task.text).split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(Array.from(line).length / 21)), 0) * 11),
                  index => String(index), range => tasks.slice(range.start, range.end).map((task, offset) =>
                    div().id(`office-todo-${range.start + offset}`).w_full().flex().gap(5).p(3).bg("#35534b")
                      .child(div().size(7).mt(2).flex_none().rounded_full().border_1().border_color("#d5dfd4").when(task.status === "done", el => el.bg("#d5dfd4")))
                      .child(div().flex_1().min_w(0).text_size(8).whitespace_normal().text_color(task.status === "done" ? "#a9b7a8" : "#f2ebd5")
                        .child(task.text))))
                  .size_full().pr(8).track_scroll(this.todoScroll)))
                .when(Boolean(tasks.length), el => el.child(Scrollbar.vertical("office-todo-scroll").mode("always").absolute().inset_0())))))
          .child(div().id("office-delivery-board").w(208).h_full().flex_none().min_h(0).p(5).bg("#263f3b").flex().flex_col().overflow_hidden()
            .on_click((_event, cx) => cx.stop_propagation())
            .child(div().h(12).flex_none().flex().items_center().justify_between().line_height("12px").text_size(8.5).text_color("#c5d5bc")
              .child(div().child("当前会话目标"))
              .child(div().text_size(8).text_color("#aabeb0").child(`交付 ${fileCards.length}`)))
            .when(Boolean(goal), el => el.child(div().id("office-wall-goal-link").w_full().min_w(0).h(16).flex_none().flex().items_center().cursor_pointer().text_size(9).line_height("12px").text_color("#f5d77d")
              .tooltip(goal.text).accessibility_label("查看当前会话目标详情")
              .hover(s => s.bg("#35534b"))
              .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
              .on_click((_event, cx) => { cx.stop_propagation(); this.openWallGoal(goal); })
              .child(div().flex_1().min_w(0).truncate().child(`↗ ${String(goal.text || goal.name).replace(/\s+/g, " ").trim()}`))))
            .when(!goal, el => el.child(div().h(16).flex_none().flex().items_center().text_size(9).line_height("12px").text_color("#aabeb0").child("暂无目标")))
            .child(div().h(1).my(3).flex_none().bg("#426058"))
            .child(div().id("office-wall-files-viewport").flex_1().min_h(0).relative().overflow_hidden()
              .on_scroll_wheel((_event, cx) => cx.stop_propagation())
              .child(div().id("office-wall-files").size_full().overflow_y_scroll().flex().flex_col().gap(2).pr(10)
                .when(!fileCards.length, el => el.child(div().text_size(9).line_height("12px").text_color("#aabeb0").child("暂无文件")))
                .children(fileCards.map((card, index) => div().id(`office-wall-file-${index}`).w_full().min_w(0).h(15).flex_none().flex().items_center().px(2).rounded(2).cursor_pointer().text_size(9).line_height("12px").text_color("#f5d77d")
                  .tooltip(`${card.name}\n${card.path}${card.source ? "\n" + card.source : ""}`).accessibility_label(`打开文件：${card.name}`)
                  .hover(s => s.bg("#35534b"))
                  .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
                  .on_click((_event, cx) => { cx.stop_propagation(); this.openWallFile(card, cx); })
                  .child(div().flex_1().min_w(0).truncate().child(`↗ ${card.name}`)))))
              .child(Scrollbar.vertical("office-wall-files").mode("always").absolute().inset_0())))
          .children(serviceTiles.map((card, index) => {
            const matrix = Array.isArray(card?.qr) && card.qr.length >= 21 && card.qr.length <= 177 && card.qr.every(row => Array.isArray(row) && row.length === card.qr.length) ? card.qr : null;
            const unit = matrix ? Math.floor((boardHeight - 20) / (matrix.length + 8)) : 0;
            const links = card.kind === "note" ? [card.text] : (Array.isArray(card.urls) ? (card.qrKind === "generated" && card.qrUrl ? [card.qrUrl, ...card.urls.filter(url => url !== card.qrUrl)] : card.urls) : card.url ? [card.url] : []).slice(0, 2);
            return div().id(`office-wall-card-${index}`).w(184).h_full().p(3).flex_none().flex().gap(4).bg("#f0ebe1")
              .when(Boolean(matrix && unit > 0), el => el.child(wallQR(matrix, unit, index === 0 ? "office-wall-qr" : `office-wall-qr-${index}`)))
              .child(div().flex_1().min_w(0).overflow_hidden().flex().flex_col().gap(2)
                .child(div().w_full().flex().gap(4)
                  .child(div().flex_1().min_w(0).text_size(9).font_semibold().truncate().child(card.name || "服务")))
                .child(div().text_size(9).text_color("#6b6054").child(card.kind === "note" ? "重要信息" : ({ running: "运行中", stopped: "已停止", unknown: "状态未知" })[card.status] ?? "固定"))
                .child(div().text_size(9).text_color("#426c79").truncate().child(links[0] ?? ""))
                .when(Boolean(card.source), el => el.child(div().text_size(8).text_color("#6b6054").truncate().child(card.source)))
                .when(Boolean(matrix), el => el.child(div().text_size(8).text_color("#6b6054").child(card.qrKind === "generated" ? "链接二维码" : "终端原码")))
                .children(links.map(url => div().text_size(9).text_color("#426c79").truncate().child(url))));
          })))
        .when(Boolean(roomKey && !this.currentProject?.machine), el => el.cursor_pointer().on_click(() => {
          const services = wallCards.map(({ signature, complete, ...card }) => card);
          openOverlay({ mod: "office-wall", kind: "dialog", width: 760, height: 650, props: { roomKey, roomName: this.currentProject.name, space: this.currentProject.id, services, serviceFile: this.wallFile } });
        })),
      D.clock(18, 10, clock(this.now)),
      D.door(g.doorX, g.wallBottom, g.P, now < this.doorUntil),
      ...((when === "winter" || when === "newyear") ? D.stringLights(W, 2) : []),
      ...(when === "newyear" ? [D.banner(W, g.wallBottom - 30, "HAPPY NEW YEAR", "#9b6bdc").id("office-season-banner")] : []),
      ...(when === "valentine" ? [D.banner(W, g.wallBottom - 30, "♥  HAPPY VALENTINE'S  ♥", "#e05c8c").id("office-season-banner")] : []),
    ];
  }

  sign(W, g) {
    return div().absolute().left(W / 2 - 140).top(g.wallBottom - 34).w(280).py(4).rounded(4).bg("#00000033")
      .text_size(11).text_color("#fffaf0").flex().justify_center().child("Nobody's in yet. Start an agent and they'll show up.");
  }

  prop(art, x, g, lift = 0) {
    return div().absolute().left(x).top(g.floorY - A.BOX * g.P - lift).w(art.width * g.P).h(A.BOX * g.P).children(A.rects(art.rects, A.PALETTE));
  }
  focusEmployee(agent, event) {
    run("pane.focus", { pane: agent.pane });
    if (event.click_count === 2 && panes().some(pane => pane.pane === agent.pane && !pane.zoomed)) run("pane.zoom", { pane: agent.pane });
  }


  deskAt(i, pos, g, a, tab) {
    const P = g.P;
    const st = a?.status;
    const away = Boolean(a) && this.at[a.address]?.spot !== "desk";
    const roomTheme = T.themeFor(this.currentProject);
    const tabColors = ["#b9855a", "#78988c", "#8194b5", "#ae8580", "#a29369", "#8d82a6"];
    const pal = { ...A.PALETTE, deskTop: a ? tabColors[this.tabOrder.indexOf(a.tab) % tabColors.length] : roomTheme.deskTop, deskEdge: roomTheme.deskEdge, mug: a ? mugOf(a) : A.PALETTE.mug };
    const done = st === "done" && !away;
    const overtime = st === "working" && tab?.working_since && Date.now() - tab.working_since > MUGS_AFTER;
    const plate = a ? this.plate(a) : null;
    return div().id(`desk-${i}`).absolute().left(pos.x).top(pos.y - A.BOX * P).w(A.SLOT * P).h(A.BOX * P + 28)
      .when(Boolean(a), (el) => el.cursor_pointer().on_click(event => this.focusEmployee(a, event)))
      .children([
        ...A.rects(A.DESK.chair, pal), ...A.rects(A.DESK.desk, pal),
        ...(overtime ? A.rects(A.MUG_PILE, pal) : []),
        this.screen(away ? "idle" : st, away, P, Boolean(a?.focused)),
        ...(a ? this.documentBox(a, P) : []),
        A.layer(A.DESK.bell, pal, A.SLOT).when(done, (el) => el.loop("left", { from: -1.5, to: 1.5, period: 160 })),
        ...(done ? [this.ding(P), ...this.confetti(P, a.address)] : []),
        ...(plate ? [plate.absolute().left(6 * P).top(A.BOX * P + 6)] : []),
      ]);
  }

  screen(st, screensaver, P, active = false) {
    const [sx, sy, sw, sh] = A.DESK.screen;
    const bg = { blocked: "#4a1a1e", done: "#143a24", working: "#13263f" }[st] ?? (active ? "#17395c" : "#0b1220");
    return div().absolute().left(sx * P).top((A.BOX + sy) * P).w(sw * P).h(sh * P).bg(bg).overflow_hidden()
      .when(st === "working" || (active && st === "idle"), (el) => el.children(CODE.map((c, k) =>
        div().absolute().left(P * (k % 2 === 0 ? 1 : 2)).top(P * (1 + 2 * k) - 1).h(P - 1).w(P * (8 - (k % 2))).bg(c)
          .when(st === "working", line => line.loop("width", { from: P, to: P * (8 - (k % 2)), period: 700 + k * 260, easing: "linear" })))))
      .when(st === "blocked", (el) => el.flex().items_center().justify_center().text_size(14).font_bold().text_color("#ff6b6b")
        .child("!").loop("opacity", { from: 0.4, to: 1, period: 700 }))
      .when(st === "done", (el) => el.flex().items_center().justify_center().text_size(13).font_bold().text_color("#6be38b").child("✓"))
      .when(screensaver && !active, (el) => el.child(div().absolute().top(P * 3).h(P).w(P).bg("#3d8be0")
        .loop("left", { from: P, to: P * 8, period: 5000 })));
  }

  documentBox(agent, P) {
    const files = this.artifactFiles?.get(agent.address) ?? [];
    if (!files.length) return [];
    const colors = { md: "#78a5d1", markdown: "#78a5d1", html: "#d19a69", htm: "#d19a69", pdf: "#c7828e" };
    const papers = files.slice(0, 5).map((file, index) => {
      const basename = file.path.split(/[\\/]/).pop();
      const extension = basename.includes(".") ? basename.split(".").pop().toLowerCase() : "";
      return div().id(`artifact-paper-${agent.address}-${file.id}`).absolute().left((1 + index % 2) * P).top((4 - index) * P)
        .w(12 * P).h(P).bg("#fffef5")
        .child(div().absolute().right(0).top(0).w(P).h(P).bg("#b5beb9"))
        .child(div().absolute().left(0).bottom(0).w(11 * P).h(P / 4).bg("#b5beb9"))
        .child(div().id(`artifact-type-${agent.address}-${file.id}`).absolute().right(P).top(0).w(2 * P).h(P * 0.75).bg(colors[extension] ?? "#a3b294"));
    });
    const draw = rects => rects.map(([left, top, width, height, color]) =>
      div().absolute().left(left * P).top((10 + top) * P).w(width * P).h(height * P).bg(color));
    return [div().id(`artifact-bag-${agent.address}`).absolute().left(10 * P).top((A.BOX - 10) * P).w(14 * P).h(10 * P)
      .cursor_pointer()
      .tooltip(`${files.length} 份文件\n${files.map(file => `${file.name || file.path.split(/[\\/]/).pop()}\n${file.path}`).join("\n")}`)
      .accessibility_label(`${files.length} 份文件，点击打开文件箱`)
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => { cx.stop_propagation(); this.openArtifactBag(files, cx); })
      .children([...draw(A.ARTIFACT_BOX.back), ...papers, ...draw(A.ARTIFACT_BOX.front)])
      .child(div().id(`artifact-count-${agent.address}`).absolute().left(3 * P).top(6 * P).w(8 * P).h(4 * P)
        .bg("#f4e9ce").text_color("#4a3514").text_size(Math.max(7, Math.min(10, 3 * P))).font_bold().flex().items_center().justify_center().child(String(files.length)))];
  }

  ding(P) {
    return div().absolute().left(15 * P).top((A.BOX - 21) * P).text_size(10).font_bold().text_color("#b8860b")
      .child("ding!").loop("opacity", { from: 0, to: 1, period: 640 });
  }

  // Paper falling over the desk, for as long as the news is unread.
  confetti(P, seed) {
    let h = 0;
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return Array.from({ length: 16 }, (_, k) => {
      const r = ((h >>> (k % 24)) ^ Math.imul(k + 1, 2654435761)) >>> 0;
      const x = (4 + (r % 34)) * P;
      return div().absolute().left(x).w(P).h(k % 3 === 0 ? P * 2 : P).bg(CONFETTI[k % CONFETTI.length])
        .loop("top", { from: (A.BOX - 30) * P - (k % 5) * 8, to: (A.BOX - 1) * P, period: 1100 + ((r >>> 3) % 900), easing: "linear" })
        .loop("left", { from: x - 4, to: x + 4, period: 500 + ((r >>> 5) % 400) });
    });
  }

  spaceTile(id) {
    const icon = (shared("space.icons") ?? {})[id];
    const c = (shared("space.colors") ?? {})[id] ?? "ansi6";
    const fill = c.startsWith("#") ? c : MARK[c] ?? "#22a99a";
    return div().size(12).flex_none().rounded(3).bg(fill).flex().items_center().justify_center().text_size(8).text_color("#ffffff")
      .when(Boolean(icon?.svg), (el) => el.child(svg(icon.svg).size(8)))
      .when(Boolean(icon?.text), (el) => el.child(icon.text));
  }

  plate(a) {
    const focused = a.focused;
    const title = (a.title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim() || a.program?.name || "Terminal";
    const available = (A.SLOT - 8) * A.P - 36 - (remote(a.address) ? 13 : 0);
    const width = (this.plateWidths[a.address] ?? 0) / settings().zoom;
    const overflow = Math.max(0, width - available);
    return div().w((A.SLOT - 8) * A.P).h(16).px(5).gap(4).rounded(4).flex().items_center()
      .bg(focused ? "#fff6dd" : "#00000040").text_size(10).text_color(focused ? "#3b2a1a" : "#fffaf0")
      .tooltip(`${title}\n${this.currentProject.machine ? this.currentProject.machine + ":" : ""}${this.currentProject.folder ?? ""}${a.worktree ? "\nworktree · " + a.worktree.path : ""}`)
      .child(div().size(6).flex_none().rounded_full().bg(STATUS[a.status] ?? STATUS.idle))
      .child(this.spaceTile(a.space))
      .when(remote(a.address), (el) => el.child(div().flex_none().text_size(9).text_color("#fffaf0").child("🎧")))
      .child(div().flex_1().min_w(0).h(14).relative().overflow_hidden()
        .child(div().id(`plate-measure-${a.address}`).absolute().left(0).top(0).whitespace_nowrap().opacity(0)
          .on_size_change((size, cx) => { if (this.plateWidths[a.address] !== size.width) { this.plateWidths[a.address] = size.width; cx.notify(); } })
          .child(title))
        .child(div().id(`plate-title-${a.address}`).absolute().left(0).top(0).whitespace_nowrap()
          .when(width > 0, el => el.w(width))
          .when(overflow > 0, el => el.loop("left", { from: 0, to: -overflow, period: Math.max(8000, overflow * 200) }))
          .child(title)));
  }

  // Sub-agents: small people on stools in front of their parent's desk, laptops out.
  interns(a, kids, g) {
    if (!kids.length) return [];
    const P = g.P;
    const p = Math.max(2, Math.round(P * 0.7));
    const pos = g.deskPos(this.desk[a.address]);
    const x0 = pos.x + 20 * P;
    const shown = kids.slice(0, 3);
    const els = shown.map((k, i) => {
      const pal = A.look(k.address);
      const x = x0 + i * 8 * P;
      this.kids[k.address] = { x, y: pos.y, p, pal };
      const busy = k.status === "working";
      const stuck = k.status === "blocked" || k.status === "error";
      return div().id(`intern-${k.address}`).absolute().left(x).top(pos.y - A.BOX * p).w(A.PERSON * p).h(A.BOX * p)
        .cursor_pointer().on_click(() => run("terminal.peek", { terminal: k.address }))
        .children([
          this.part(A.SIT.stool, pal, -1, p), this.part(A.SIT.body, pal, -1, p),
          ...(busy ? [this.part(A.SIT.laptop, pal, -1, p), this.part(A.SIT.lapArm, pal, -1, p).loop("top", { from: 0, to: -1.5, period: 260 + i * 40 })]
            : [this.part(A.SIT.rest, pal, -1, p)]),
          ...(stuck ? [this.bubble((A.BOX - 24) * p - 18, "#e05252", p).child("!").loop("opacity", { from: 0.5, to: 1, period: 700 })] : []),
        ]);
    });
    if (kids.length > shown.length)
      els.push(div().absolute().left(x0 + 3 * 8 * P).top(pos.y - 14 * P).px(4).rounded(4).bg("#00000055")
        .text_size(10).text_color("#fffaf0").child(`+${kids.length - shown.length}`));
    return els;
  }

  // Interns that finished: a bow where they sat, then out the door.
  graduates(g, now, cx) {
    const live = new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
    for (const [k, info] of Object.entries(this.kids)) {
      if (live.has(k)) continue;
      delete this.kids[k];
      if (!this.started) continue;
      this.grads[k] = { ...info, start: now };
      cx.timer.after(GRAD_BOW + 20, (cx) => cx.notify());
    }
    return Object.entries(this.grads).flatMap(([k, gr]) => {
      const box = (el, x, y) => div().id(`grad-${k}`).absolute().left(x).top(y - A.BOX * gr.p).w(A.PERSON * gr.p).h(A.BOX * gr.p).child(el);
      if (now < gr.start + GRAD_BOW) {
        const body = this.pose(gr.pal, -1, [A.STAND.backLeg, A.STAND.frontLeg, A.STAND.arm], gr.p)
          .child(this.part(A.STAND.body, gr.pal, -1, gr.p).left(-gr.p).loop("top", { from: 0, to: 2 * gr.p, period: 900 }));
        return [box(body, gr.x, gr.y).child(this.bubble((A.BOX - 20) * gr.p - 18, "#3b3b44", gr.p).child("🎓 thx!"))];
      }
      const at = this.walk(`grad:${k}`, "door", g.door.x, g.door.y, WALK_SPEED, cx, { x: gr.x, y: gr.y });
      if (now >= at.until && at.until > 0) { delete this.grads[k]; delete this.at[`grad:${k}`]; return []; }
      return [box(this.walker(gr.pal, -1, [], gr.p), at.x, at.y)
        .transition("left", { duration: at.dur, easing: "ease-in-out" }).transition("top", { duration: at.dur, easing: "ease-in-out" })];
    });
  }

  // Closed agents carrying their box out.
  leavers(g, now) {
    return Object.entries(this.leaving).flatMap(([k, pal]) => {
      const at = this.at[`leave:${k}`];
      if (!at || now >= at.until) { delete this.leaving[k]; delete this.at[`leave:${k}`]; return []; }
      return [div().id(`leave-${k}`).absolute().left(at.x).top(at.y - A.BOX * g.P).w(A.PERSON * g.P).h(A.BOX * g.P)
        .transition("left", { duration: at.dur, easing: "ease-in-out" }).transition("top", { duration: at.dur, easing: "ease-in-out" })
        .child(this.walker(pal, Math.sign(at.x - at.fromX) || -1, [A.STAND.box], g.P, false))];
    });
  }

  courier(party, counter, trip, g, now, cx) {
    const stay = 2500;
    const leaving = now >= party.start + trip + stay;
    if (now >= party.start + 2 * trip + stay + 100) return div();
    if (!leaving) cx.timer.after(party.start + trip + stay - now + 20, (cx) => cx.notify());
    const goal = leaving ? g.door : counter;
    const at = this.walk("courier", leaving ? "door" : "counter", goal.x, goal.y, WALK_SPEED, cx, g.door);
    const walking = now < at.until;
    const face = walking ? Math.sign(at.x - at.fromX) || 1 : 1;
    const body = walking ? this.walker(A.COURIER, face, leaving ? [] : [A.STAND.pizza], g.P, leaving)
      : this.pose(A.COURIER, 1, [A.STAND.backLeg, A.STAND.frontLeg, A.STAND.body, A.STAND.armUp]);
    return div().id("courier").absolute().left(at.x).top(at.y - A.BOX * g.P).w(A.PERSON * g.P).h(A.BOX * g.P)
      .transition("left", { duration: at.dur, easing: "ease-in-out" }).transition("top", { duration: at.dur, easing: "ease-in-out" })
      .child(body).when(!walking, (el) => el.child(this.bubble((A.BOX - 20) * g.P - 20, "#d94a3a").child("pizza! 🍕")));
  }

  person(a, at, g, placeFace, tab, alarmed) {
    const P = g.P;
    const napping = at.spot === "couch";
    const base = this.seen[a.address]?.pal ?? A.look(a.address);
    const pal = napping ? { ...base, eye: "#00000000" } : base;
    const away = remote(a.address);
    const walking = Date.now() < at.until;
    const face = walking ? Math.sign(at.x - at.fromX) || 1 : placeFace;
    at.face = face;
    const st = a.status;
    const hs = away ? [A.HEADSET.stand] : [];
    let body, headTop;
    if (walking) [body, headTop] = [this.walker(pal, face, hs), 20];
    else if (at.spot === "cooler" || at.spot === "pizza") {
      body = this.pose(pal, face, [A.STAND.backLeg, A.STAND.frontLeg, A.STAND.body, ...hs, A.STAND.cup])
        .loop("top", { from: 0, to: -1, period: 2600 + (pal.salt % 900) });
      headTop = 20;
    } else if (napping) {
      body = this.pose(pal, 1, [A.SIT.body, ...(away ? [A.HEADSET.sit] : []), A.SIT.rest]).loop("top", { from: 0, to: 1.5, period: 3400 + (pal.salt % 700) });
      headTop = 24;
    } else if (st === "working") {
      const sweaty = tab?.working_since && Date.now() - tab.working_since > SWEAT_AFTER;
      body = div().absolute().size_full().children([
        this.part(A.SIT.body, pal, 1),
        ...(away ? [this.part(A.HEADSET.sit, pal, 1)] : []),
        this.part(A.SIT.arm, pal, 1).loop("top", { from: 0, to: -2, period: 240 + (pal.salt % 120) }),
        ...(sweaty ? [0, 1].map((k) => div().absolute().left((k ? 1 : 9) * P).w(P).h(P * 1.5).rounded(P).bg("#7fc4f0")
          .loop("top", { from: (A.BOX - 23 + k) * P, to: (A.BOX - 18 + k) * P, period: 900 + k * 300, easing: "ease-in" })) : []),
      ]);
      headTop = 24;
    } else if (alarmed) {
      body = this.pose(pal, 1, [A.STAND.backLeg, A.STAND.frontLeg, A.STAND.body, ...hs])
        .child(this.part(A.STAND.armUp, pal, 1).loop("top", { from: 0, to: -P, period: 260 }))
        .child(this.part(A.STAND.armUpBack, pal, 1).loop("top", { from: -P, to: 0, period: 260 }))
        .loop("top", { from: 0, to: -4, period: 420 });
      headTop = 21;
    } else {
      // blocked: one hand up, bouncing; done: both hands up, hopping
      const cheer = st === "done";
      body = this.pose(pal, 1, [A.STAND.backLeg, A.STAND.frontLeg, A.STAND.body, ...hs, A.STAND.armUp, cheer ? A.STAND.armUpBack : A.STAND.arm])
        .loop("top", { from: 0, to: cheer ? -6 : -3, period: cheer ? 560 : 900 });
      headTop = 21;
    }

    const top = (A.BOX - headTop) * P - 20;
    let bubble = null;
    if (walking) bubble = null;
    else if (at.spot === "pizza") bubble = this.bubble(top, "#d94a3a").frames(rotate(PIZZA_CHAT, pal.salt % PIZZA_CHAT.length), 1800 + (pal.salt % 900));
    else if (at.spot === "cooler") bubble = this.bubble(top, "#3b3b44").frames(rotate(CHAT, pal.salt % CHAT.length), 2200 + (pal.salt % 1500));
    else if (napping) bubble = this.bubble(top, "#6b5fb5").frames(["z", "zZ", "zZz", "zZ"], 900);
    else if (alarmed) bubble = this.bubble(top, "#e05252").child("HELP!!").loop("opacity", { from: 0.5, to: 1, period: 400 });
    else if (st === "blocked") bubble = this.bubble(top, "#e05252").child("!").loop("opacity", { from: 0.5, to: 1, period: 700 });
    else if (st === "done") bubble = this.bubble(top, "#2f9a50").child("✓");
    at.headTop = headTop;

    return div().id(`person-${a.address}`).absolute().left(at.x).top(at.y - A.BOX * P).w(A.PERSON * P).h(A.BOX * P)
      .transition("left", { duration: at.dur, easing: "ease-in-out" })
      .transition("top", { duration: at.dur, easing: "ease-in-out" })
      .cursor_pointer().on_click(event => this.focusEmployee(a, event))
      .on_hover((h, cx) => {
        if (h) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .children([body, ...(bubble ? [bubble] : [])]);
  }

  // What they're working on, in a thought cloud over their head.
  thought(a, at, g) {
    const P = g.P;
    const text = (a.title || a.tab_name || a.program?.name || "thinking…").replace(/\s+/g, " ").trim();
    const x = at.x + 8 * P;
    const y = at.y - A.BOX * P + (A.BOX - (at.headTop ?? 22)) * P;
    return div().absolute().left(Math.max(4, x - 20)).top(Math.max(2, y - 54))
      .child(div().max_w(260).px(8).py(4).rounded(10).bg("#ffffff").border_1().border_color("#3b3b44")
        .text_size(10).text_color("#3b3b44").child(div().truncate().child(`💭 ${text}`)))
      .child(div().absolute().left(16).top(26).size(7).rounded_full().bg("#ffffff").border_1().border_color("#3b3b44"))
      .child(div().absolute().left(22).top(35).size(4).rounded_full().bg("#ffffff").border_1().border_color("#3b3b44"));
  }

  part(list, pal, face, p = A.P) {
    return A.layer(face < 0 ? A.mirror(list, A.PERSON) : list, pal, A.PERSON, p);
  }

  pose(pal, face, parts, p = A.P) {
    return div().absolute().size_full().children(parts.map((l) => this.part(l, pal, face, p)));
  }

  // Walking: legs swinging, a bob. `extra` parts ride along (a headset, a box); `swing`
  // false keeps the arms on whatever they're carrying.
  walker(pal, face, extra = [], p = A.P, swing = true) {
    const carry = extra.some((l) => l === A.STAND.box || l === A.STAND.pizza);
    return div().absolute().size_full().loop("top", { from: 0, to: -2, period: 320 }).children([
      this.part(A.STAND.backLeg, pal, face, p).loop("left", { from: -p, to: p, period: 520, easing: "linear" }),
      this.part(A.STAND.body, pal, face, p),
      ...extra.map((l) => this.part(l, pal, face, p)),
      this.part(A.STAND.frontLeg, pal, face, p).loop("left", { from: p, to: -p, period: 520, easing: "linear" }),
      ...(carry ? [] : [this.part(A.STAND.arm, pal, face, p).when(swing, (el) => el.loop("left", { from: -2, to: 2, period: 520 }))]),
    ]);
  }

  kitty(g, cx) {
    const P = g.P;
    const c = this.cat;
    const onDesk = c.goal === "sleep";
    const pos = onDesk ? g.deskPos(c.desk) : null;
    const x = onDesk ? pos.x + 8 * P : (c.x ?? g.couchX - 12 * P);
    const y = onDesk ? pos.y - 12 * P : g.floorY;
    const at = this.walk("cat", `${c.goal}-${c.desk}-${c.since}`, x, y, CAT_SPEED, cx);
    const walking = Date.now() < at.until;
    if (walking) at.face = Math.sign(at.x - at.fromX) || 1;
    const face = at.face ?? 1;
    const part = (list) => A.layer(face < 0 ? A.mirror(list, A.CAT) : list, A.PALETTE, A.CAT);
    let body;
    if (walking) body = div().absolute().size_full().children([
      part(A.KITTY.legsA).loop("left", { from: -1, to: 1.5, period: 360, easing: "linear" }),
      part(A.KITTY.legsB).loop("left", { from: 1.5, to: -1, period: 360, easing: "linear" }),
      part(A.KITTY.body).loop("top", { from: 0, to: -1, period: 360 }),
    ]);
    else if (onDesk) body = div().absolute().size_full().children([
      part(A.KITTY.sleep).loop("top", { from: 0, to: 0.8, period: 2400 }),
      div().absolute().left(9 * P).top((A.BOX - 10) * P).text_size(9).font_bold().text_color("#6b5fb5").frames(["z", "zz", "zzz", ""], 800),
    ]);
    else body = part(A.KITTY.sit);
    return div().id("cat").absolute().left(at.x).top(at.y - A.BOX * P).w(A.CAT * P).h(A.BOX * P)
      .transition("left", { duration: at.dur, easing: "ease-in-out" })
      .transition("top", { duration: at.dur, easing: "ease-in-out" })
      .child(body);
  }

  // After dark, occupied and focused desks stay lit even when an idle coworker is away.
  night(W, H, g, byDesk, deskCount, when) {
    const P = g.P;
    const [bx, by, bw, bh] = A.DESK.bulb;
    const [sx, sy] = A.DESK.screen;
    const els = [div().absolute().left(0).top(0).w(W).h(H).bg("#0b1030").opacity(0.5)];
    if (when === "winter" || when === "newyear") els.push(...D.stringLights(W, 2));
    for (let i = 0; i < deskCount; i++) {
      const a = byDesk[i];
      if (!a || (!a.focused && this.at[a.address]?.spot !== "desk")) continue;
      const pos = g.deskPos(i);
      const top = pos.y - A.BOX * P;
      els.push(div().absolute().left(pos.x + (bx - 5) * P).top(top + (A.BOX + by) * P).size(14 * P).rounded_full().bg("#ffd27a").opacity(0.18));
      els.push(div().id(`desk-lamp-${i}`).absolute().left(pos.x + bx * P).top(top + (A.BOX + by) * P).w(bw * P).h(bh * P).bg("#fff2b0"));
      if (a.focused || a.status !== "idle") {
        els.push(div().absolute().left(pos.x + (sx - 3) * P).top(top + (A.BOX + sy - 3) * P).w(16 * P).h(14 * P).rounded(6 * P)
          .bg({ working: "#7fb6ff", blocked: "#ff6b6b", done: "#6be38b" }[a.status] ?? "#7fb6ff").opacity(0.16));
        els.push(div().absolute().left(pos.x).top(top).w(A.SLOT * P).h(A.BOX * P).child(this.screen(a.status, false, P, a.focused)));
      }
    }
    return els;
  }

  bubble(top, color, p = A.P) {
    return div().absolute().left((A.PERSON * p) / 2 - 4).top(top).px(5).h(16).flex().items_center().rounded(6)
      .bg("#fffdf7").border_1().border_color("#3b3b44").text_size(10).font_bold().text_color(color).whitespace_nowrap();
  }
}
