// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView, TextViewState, Input, InputState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, shared, setShared, notify, props, nextCommand } from "herdr";

function location() {
  const publication = props()?.publication;
  if (publication) return { cwd: publication.cwd, on: publication.on, space: publication.space };
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;

function sourcePosition(line, column = 1) {
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) throw new Error("文件行号和列号必须为正整数");
  return { line, column };
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.publication = props()?.publication;
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.text = null; this.find = null; this.document = null;
    this.search = InputState.new({ placeholder: "查找文件内容" });
    this.search.on("change", (_event, cx) => { this.findDocument(); cx.notify(); });
    this.search.on("submit", (event, cx) => { this.stepFind(event.shift ? -1 : 1); cx.notify(); });
    cx.spawn(async cx => { for (;;) { if (await nextCommand() === "find") this.openFind(cx); } });
    this.refresh(cx);
    cx.timer.every(10000, cx => this.refresh(cx));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    const context = this.context;
    cx.spawn(async cx => {
      try { while (this.context === context) { await watchFolder(root); if (this.current(context)) this.refresh(cx); } }
      catch { if (this.context === context) this.watched = null; }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    if (next !== this.context?.key) {
      if (this.context) this.saved.set(this.context.key, { folders: this.folders, file: this.file });
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.watched = null; this.error = null; this.limited = false;
      this.loading = false;
      const file = saved?.file ?? this.publication?.path;
      if (file) this.show(file, cx);
    }
    if (!cwd || this.loading) return;
    const context = this.context;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {};
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd, on }).catch(() => null);
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${top.stdout.trim()}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        if (!this.current(context)) return;
        this.marks = marks; this.error = null; this.watch(cwd, cx);
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally { if (this.context === context) this.loading = false; cx.notify(); }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx, position = null) {
    const opening = this.opening = {};
    if (position && path === this.file && this.code && !this.truncated && cx) {
      const code = this.code, context = this.context;
      this.preview = false;
      cx.spawn(async next => {
        if (this.opening !== opening || this.code !== code || !this.current(context)) return;
        code.reveal_line(position.line, position.column);
        next.notify();
      });
      return;
    }
    this.code?.release(); this.code = null; this.file = path; this.fileError = null; this.markdown = null; this.preview = !position; this.text = null; this.find = null; this.truncated = false;
    this.document?.release(); this.document = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(/^(?:[a-z]:[\\/]|[\\/])/i.test(path) ? path : `${root}/${path}`, { on });
        if (this.opening !== opening || this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop().toLowerCase() : "txt";
        this.truncated = !position && text.length > 400000;
        const value = this.truncated ? text.slice(0, 400000) + "\n… (file truncated)" : text;
        this.text = value;
        if (ext === "md") {
          this.markdown = value;
          const document = this.document = TextViewState.markdown(value);
          document.on("search", (status, cx) => {
            if (this.document !== document || !this.find || !this.preview || status.query !== this.query()) return;
            this.find = status;
            cx.notify();
          });
        }
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value,
          font_family: settings().font_family, font_size: 12,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
        if (position) this.code.reveal_line(position.line, position.column);
      } catch { if (this.opening === opening && this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  query() {
    return this.find ? this.search.value().trim() : "";
  }

  findDocument(index = 0) {
    if (!this.find) return;
    const document = this.preview && this.document ? this.document : this.code;
    if (document) this.find = document.search(this.query(), index);
  }

  openFind(cx) {
    if (!this.file || typeof this.text !== "string") return;
    if (!this.find) { this.find = { index: 0 }; this.findDocument(); }
    this.search.focus();
    cx.notify();
  }

  stepFind(delta) {
    if (!this.find) return;
    this.findDocument(this.find.index + delta);
  }

  closeFind() {
    this.find = null;
    this.code?.search("");
    this.document?.search("");
  }

  openExternal(cx) {
    const path = this.file && /^(?:[a-z]:[\\/]|[\\/])/i.test(this.file) ? this.file : this.file ? `${this.root}/${this.file}` : this.root;
    const platform = window()?.platform;
    const command = platform === "windows" ? "rundll32" : platform === "macos" ? "open" : "xdg-open";
    const args = platform === "windows" ? ["url.dll,FileProtocolHandler", path] : [path];
    cx.spawn(async () => {
      try {
        const result = await exec(command, args);
        if (result.code !== 0) throw new Error(result.stderr || `Exit ${result.code}`);
      } catch (error) { notify({ title: "Cannot open externally", body: String(error), level: "error" }); }
    });
  }

  openLink(url, cx) {
    if (/^https?:\/\//i.test(url)) {
      cx.open_url(url);
      return;
    }
    if (url.startsWith("#")) return;
    let path = url.split(/[?#]/, 1)[0];
    if (/^file:\/\//i.test(path)) {
      path = path.replace(/^file:\/\/(?:localhost)?/i, "");
      if (!path.startsWith("/")) return;
      if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
    }
    const suffix = /:(\d+)(?::(\d+))?$/.exec(path);
    let position = null;
    if (suffix) {
      try { position = sourcePosition(Number(suffix[1]), suffix[2] ? Number(suffix[2]) : 1); }
      catch (error) { notify({ title: "无法定位代码", body: error.message, level: "error" }); return; }
      path = path.slice(0, suffix.index);
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return;
    try { path = decodeURIComponent(path); } catch { return; }
    if (!path) return;
    if (!/^(?:[a-z]:[\\/]|[\\/])/i.test(path)) {
      const slash = Math.max(this.file.lastIndexOf("/"), this.file.lastIndexOf("\\"));
      path = (slash < 0 ? "" : this.file.slice(0, slash + 1)) + path;
    }
    this.show(path, cx, position);
    cx.notify();
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .child(entry.dir ? svg(`mods/files-markdown/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-markdown/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    const mode = shared("project-tabs.panel-mode") || "inline", active = !this.publication && Boolean(props()?.floating) === (mode === "floating");
    const restore = shared("files-markdown.restore");
    if (active && restore?.mode === mode) {
      setShared("files-markdown.restore", null);
      if (restore.context === this.context?.key) { this.show(restore.file, cx); this.preview = restore.preview; }
    }
    const requested = shared("files-markdown.open");
    const requestedPath = typeof requested === "string" ? requested : requested?.path;
    if (typeof requestedPath === "string" && active) {
      setShared("files-markdown.open", null);
      if (typeof requested === "object") {
        try { this.show(requestedPath, cx, sourcePosition(requested.line, requested.column ?? 1)); }
        catch (error) { notify({ title: "无法定位代码", body: error.message, level: "error" }); }
      } else if (requestedPath.startsWith("file:///")) this.openLink(requestedPath, cx);
      else this.show(requestedPath, cx);
    }
    if (active) {
      const current = { context: this.context?.key, file: this.file ?? null, preview: this.preview ?? true }, previous = shared("files-markdown.current");
      if (previous?.context !== current.context || previous?.file !== current.file || previous?.preview !== current.preview) setShared("files-markdown.current", current);
    }
    const t = theme();
    const query = this.query();
    const count = !query ? "输入以查找" : this.find.pending ? "正在定位…" : this.find.count ? `${this.find.index + 1} / ${this.find.count}` : "无匹配";
    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
        .when(typeof this.text === "string", el => el.child(div().id("files-find-toggle").cursor_pointer().px(7).py(3).rounded(5).text_size(12).text_color(this.find ? t.accent : t.muted).tooltip("查找（⌘F）").hover(s => s.bg(t.hover)).on_click((_e, cx) => this.openFind(cx)).child("查找")))
        .when(this.markdown !== null && this.markdown !== undefined, el => el.child(div().id("files-markdown-toggle").cursor_pointer().px(7).py(3).rounded(5).text_size(12).text_color(t.muted).hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.preview = !this.preview; this.code.search(""); this.document.search(""); this.findDocument(); cx.notify(); }).child(this.preview ? "源码" : "预览")))
        .when(Boolean(this.root) && !this.on, el => el.child(div().id("files-open-external").cursor_pointer().px(7).py(3).rounded(5).text_size(12).text_color(t.muted).tooltip("Open in default application").accessibility_label("Open in default application").hover(s => s.bg(t.hover)).on_click((_e, cx) => this.openExternal(cx)).child("↗"))))
      .when(Boolean(this.find), el => el.child(v_flex().id("files-find").flex_none().gap(5).px(10).py(7).border_b(1).border_color(t.border)
        .child(h_flex().gap(6).items_center()
          .child(Input.new(this.search).flex_1().min_w(0).h(26).px(8).rounded(6).border_1().border_color(t.border).bg(t.background).text_color(t.foreground).text_size(12))
          .child(div().id("files-find-count").flex_none().text_size(11).text_color(this.find.count || this.find.pending || !query ? t.muted : t.blocked).child(count))
          .child(div().id("files-find-prev").size(22).flex().items_center().justify_center().rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.stepFind(-1); cx.notify(); }).child("↑"))
          .child(div().id("files-find-next").size(22).flex().items_center().justify_center().rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.stepFind(1); cx.notify(); }).child("↓"))
          .child(div().id("files-find-close").size(22).flex().items_center().justify_center().rounded(4).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.closeFind(); cx.notify(); }).child("×")))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code ? (this.preview && this.document ? v_flex().id("files-markdown-preview").flex_1().min_h(0).overflow_hidden().p(12).child(TextView.new(this.document).id("files-markdown-text").size_full().scrollable(true).selectable().on_link_click((url, cx) => this.openLink(url, cx))) : Editor.new(this.code).flex_1().min_h(0)) : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
