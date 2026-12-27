// Shows Cloud-PC in its own window and keeps it running from the symbol next to the clock.
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, Notification, screen, session, shell, Tray, utilityProcess, type DesktopCapturerSource, type UtilityProcess } from "electron";
import { freeName } from "../shared/names.ts";
import { drawPointers, hidePointers } from "./overlay.ts";
import { soundsOf } from "./sounds.ts";
import { aim, ownMouse, steer } from "./steer.ts";
import { installUpdate, loadUpdate, update, watchUpdates } from "./update.ts";

type FromHost = { t: "ready"; link: string } | { t: "failed"; text: string } | { t: "status"; running: number; shared: boolean; autostart: boolean } | { t: "done" };

const ALLOWED = ["clipboard-read", "clipboard-sanitized-write", "fullscreen", "keyboardLock", "pointerLock", "display-capture"];
const own = (url: string) => /^http:\/\/localhost:\d+\//.test(url);
const root = app.isPackaged ? process.resourcesPath : join(import.meta.dirname, "../..");
const picture = (name: string) => join(import.meta.dirname, name);

let host: UtilityProcess | null = null;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let offered: DesktopCapturerSource[] = [], chosen: DesktopCapturerSource | number | null = null;
let sounds: number[] = [], shownWindow: number | undefined;
let link = "", running = 0, shared = false, showing = false, quitting = false, updating = false, told = false;

app.setName("Cloud-PC");
app.setPath("userData", process.env.CLOUDPC_APP_DATA ?? join(app.getPath("appData"), "Cloud-PC"));
app.setAppUserModelId("io.github.amirgireev.cloudpc");
Menu.setApplicationMenu(null);

function startHost() {
  const data = process.env.CLOUDPC_DATA ?? (app.isPackaged ? join(app.getPath("userData"), "data") : join(root, "data"));
  host = utilityProcess.fork(join(import.meta.dirname, "host.js"), [], { env: { ...process.env, CLOUDPC_ROOT: root, CLOUDPC_DATA: data }, serviceName: "Cloud-PC host" });
  host.on("message", (message: FromHost) => {
    if (message.t === "ready") {
      link = message.link;
      if (!process.argv.includes("--hidden")) openWindow();
    } else if (message.t === "status") {
      ({ running, shared } = message);
      if (app.isPackaged && app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin !== message.autostart) app.setLoginItemSettings({ openAtLogin: message.autostart, args: ["--hidden"] });
      drawTray();
    } else if (message.t === "failed") fail(message.text);
    else if (updating) {
      installUpdate();
      setTimeout(() => app.exit(), 15_000);
    } else app.exit();
  });
  host.on("exit", () => {
    if (quitting) app.exit();
    else fail("Cloud-PC stopped unexpectedly. Start it again.");
  });
}

function fail(text: string) {
  quitting = true;
  dialog.showErrorBox("Cloud-PC", text);
  app.exit(1);
}

function openWindow() {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    return win.focus();
  }
  if (!link) return;
  win = new BrowserWindow({ width: 1360, height: 860, minWidth: 420, minHeight: 480, show: false, title: "Cloud-PC", icon: picture("icon.png"), backgroundColor: "#3a1f5c", webPreferences: { preload: picture("../preload.cjs"), backgroundThrottling: false } });
  win.once("ready-to-show", () => win?.show());
  win.webContents.setWindowOpenHandler(({ url, features }) => {
    if (own(url) && new URL(url).pathname.startsWith("/screen/")) {
      const here = screen.getDisplayMatching(win!.getBounds()), [left, top] = ["left", "top"].map((name) => new RegExp(`${name}=(-?\\d+)`).exec(features)?.[1]);
      const dropped = left && top ? screen.getDisplayNearestPoint({ x: Number(left) + 640, y: Number(top) + 60 }) : screen.getAllDisplays().find((display) => display.id !== here.id);
      const other = dropped?.id === here.id ? undefined : dropped;
      const { x, y, width, height } = (other ?? here).workArea, share = other ? 1 : 0.8;
      const size = { width: Math.round(width * share), height: Math.round(height * share) };
      return { action: "allow", overrideBrowserWindowOptions: { x: x + width - size.width, y: y + height - size.height, ...size, minWidth: 420, minHeight: 320, title: "Cloud-PC", icon: picture("icon.png"), backgroundColor: "#51356f" } };
    }
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => {
    if (!own(event.url)) event.preventDefault();
  });
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    if (!running && !shared) return void quit();
    win?.hide();
    if (!told) new Notification({ title: "Cloud-PC keeps running", body: "Quit it with the symbol next to the clock.", icon: picture("icon.png") }).show();
    told = true;
  });
  win.on("closed", () => (win = null));
  void win.loadURL(link);
}

function answerPage() {
  const trusted = (event: { senderFrame: { url: string } | null }) => !!event.senderFrame && own(event.senderFrame.url);
  ipcMain.handle("sources", async (event) => {
    if (!trusted(event)) return [];
    const mine = BrowserWindow.getAllWindows().map((window) => window.getMediaSourceId().split(":")[1]);
    offered = (await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 400, height: 250 } })).filter((source) => source.id.startsWith("screen") || (source.name && !mine.includes(source.id.split(":")[1])));
    const screens = offered.filter((source) => source.id.startsWith("screen"));
    return offered.map((source) => {
      const whole = screens.includes(source);
      return { id: source.id, name: whole ? (screens.length > 1 ? `Whole screen ${screens.indexOf(source) + 1}` : "Whole screen") : source.name, picture: source.thumbnail.toDataURL(), whole };
    });
  });
  ipcMain.handle("choose", (event, id: string | number) => {
    if (trusted(event)) chosen = (typeof id === "number" ? sounds.find((program) => program === id) : offered.find((source) => source.id === id)) ?? null;
  });
  ipcMain.handle("sounds", (event) => (sounds = trusted(event) && showing ? soundsOf(shownWindow) : []));
  ipcMain.on("steer", (event, act) => trusted(event) && showing && steer(act));
  ipcMain.on("pointers", (event, list) => trusted(event) && showing && drawPointers(list));
  ipcMain.on("arrived", (event, names: string[]) => {
    if (!trusted(event) || !showing) return;
    const note = new Notification({ title: `${names.map(String).join(", ") || "Somebody"} can see your PC now`, body: "Click to open Cloud-PC.", icon: picture("icon.png") });
    note.on("click", openWindow);
    note.show();
  });
  ipcMain.on("asks", (event, name: string) => {
    if (!trusted(event) || !showing || win?.isFocused()) return;
    const note = new Notification({ title: `${String(name)} wants to control your PC`, body: "Click to open Cloud-PC and answer.", icon: picture("icon.png") });
    note.on("click", openWindow);
    note.show();
  });
  let watching: NodeJS.Timeout | undefined;
  ipcMain.on("showing", (event, on: boolean) => {
    if (!trusted(event)) return;
    showing = on;
    clearInterval(watching);
    if (on) {
      let last = "";
      watching = setInterval(() => {
        const mouse = ownMouse(), text = JSON.stringify(mouse);
        if (mouse && text !== last && !event.sender.isDestroyed()) event.sender.send("mouse", mouse);
        last = text;
      }, 16);
    } else {
      aim({});
      hidePointers();
    }
    drawTray();
  });
  ipcMain.handle("news", (event) => (trusted(event) ? { current: app.getVersion(), update: update() } : null));
  ipcMain.on("update", (event) => trusted(event) && void renew());
  session.defaultSession.setDisplayMediaRequestHandler((request, answer) => {
    const source = chosen;
    chosen = null;
    if (!source || !request.frame || !own(request.frame.url)) {
      try {
        answer({});
      } catch {}
      return;
    }
    // Windows records a single program, which the types of Electron do not know yet.
    if (typeof source === "number") return answer({ video: request.frame, audio: `applicationLoopback:${source}` as "loopback" });
    shownWindow = source.id.startsWith("screen") ? undefined : Number(source.id.split(":")[1]);
    aim(shownWindow ? { window: shownWindow } : { display: source.display_id });
    answer({ video: source });
  });
}

function saveDownloads() {
  session.defaultSession.on("will-download", (_event, item) => {
    const name = item.getFilename(), folder = app.getPath("downloads");
    if (name.endsWith(".cloudpc")) return;
    const path = join(folder, existsSync(join(folder, name)) ? freeName(name, new Set(readdirSync(folder))) : name);
    item.setSavePath(path);
    item.once("done", (_done, state) => {
      const note = new Notification({ title: state === "completed" ? basename(path) : `${name} was not saved`, body: state === "completed" ? "Saved in Downloads. Click to show it." : "The download stopped. Try it again.", icon: picture("icon.png") });
      if (state === "completed") note.on("click", () => shell.showItemInFolder(path));
      note.show();
    });
  });
}

function drawTray() {
  const state = running ? `${running} ${running === 1 ? "PC is" : "PCs are"} on` : "No PC is on";
  tray?.setToolTip(`Cloud-PC: ${state}`);
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Cloud-PC", click: openWindow },
    { label: state, enabled: false },
    ...(showing ? [{ label: "Stop showing my PC", click: () => win?.webContents.send("stop") }] : []),
    ...(update() ? [{ label: `Update to ${update()!.version}`, enabled: update()!.state !== "loading", click: () => void renew() }] : []),
    { type: "separator" },
    { label: running ? "Turn off all PCs and quit" : "Quit", click: () => void quit() },
  ]));
}

async function agreed(message: string, detail: string, yes: string, no: string) {
  return (await dialog.showMessageBox({ type: "question", title: "Cloud-PC", message, detail, buttons: [yes, no], defaultId: 1, cancelId: 1 })).response === 0;
}

async function renew() {
  const known = update();
  if (!known || known.state === "loading" || quitting) return;
  if ((running || shared || showing) && !(await agreed(`Update to ${known.version} now?`, "All PCs turn off and nobody can reach you until Cloud-PC opens again. Files stay saved.", "Update now", "Later"))) return;
  if (await loadUpdate()) leave(true);
}

async function quit() {
  if (quitting) return;
  if (running && !(await agreed(`Turn off ${running === 1 ? "the PC" : `${running} PCs`} and quit?`, "Files stay saved. Open windows close for everyone.", "Turn off and quit", "Keep running"))) return;
  leave();
}

function leave(renewing = false) {
  if (quitting) return;
  quitting = true;
  updating = renewing;
  win?.hide();
  tray?.setToolTip("Cloud-PC is turning off");
  host?.postMessage("quit");
  setTimeout(() => app.exit(), 6 * 60_000);
}

if (!app.requestSingleInstanceLock()) app.exit();
else {
  app.on("second-instance", openWindow);
  app.on("window-all-closed", () => {});
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_, permission, answer) => answer(ALLOWED.includes(permission)));
    answerPage();
    saveDownloads();
    tray = new Tray(picture("tray.png"));
    tray.on("click", openWindow);
    drawTray();
    startHost();
    if (app.isPackaged) {
      watchUpdates((news) => {
        win?.webContents.send("news", { current: app.getVersion(), update: news });
        drawTray();
      });
    }
  });
}
