// Looks for a newer version on GitHub, downloads it when asked and starts its installer.
import updater from "electron-updater";

export interface Update {
  version: string;
  state: "found" | "loading" | "failed";
  progress: number;
}

const EVERY = 4 * 3_600_000;
const { autoUpdater } = updater;
let known: Update | null = null;
let changed = (_: Update | null) => {};

function set(next: Update) {
  known = next;
  changed(known);
}

const look = () => (known?.state === "loading" ? null : autoUpdater.checkForUpdates().catch(() => null));

export const update = () => known;

export function watchUpdates(tell: typeof changed) {
  changed = tell;
  Object.assign(autoUpdater, { autoDownload: false, autoInstallOnAppQuit: false, logger: null });
  autoUpdater.on("error", () => {});
  autoUpdater.on("update-available", ({ version }) => set({ version, state: "found", progress: 0 }));
  autoUpdater.on("download-progress", ({ percent }) => known && set({ ...known, progress: Math.round(percent) }));
  void look();
  setInterval(look, EVERY);
}

export async function loadUpdate() {
  if (!known || known.state === "loading") return false;
  set({ ...known, state: "loading", progress: 0 });
  try {
    await autoUpdater.downloadUpdate();
    return true;
  } catch {
    set({ ...known, state: "failed", progress: 0 });
    return false;
  }
}

export const installUpdate = () => autoUpdater.quitAndInstall();
