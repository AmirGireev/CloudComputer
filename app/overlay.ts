// Draws the pointers of the others over the own Windows screen, invisible in the shown picture.
import { BrowserWindow, screen } from "electron";
import type { Pointer } from "../shared/protocol.ts";
import { place } from "./steer.ts";

const PAGE = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; overflow: hidden; font: 600 13px "Segoe UI", sans-serif; }
div { position: absolute; left: 0; top: 0; transition: transform 45ms linear; filter: drop-shadow(0 1px 1px #0006); }
span { position: absolute; left: 16px; top: 18px; padding: 1px 6px; border-radius: 4px; color: #fff; white-space: nowrap; }
</style><script>
const known = new Map();
function draw(list) {
  for (const [id, box] of known) if (!list.some((p) => p.id === id)) box.remove(), known.delete(id);
  for (const { id, name, color, x, y } of list) {
    let box = known.get(id);
    if (!box) {
      box = document.createElement("div");
      box.innerHTML = '<svg width="20" height="22"><path d="M1.5 1.5v16l4.4-3.9 2.8 6.4 3.3-1.4-2.8-6.3h6z" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span></span>';
      box.querySelector("path").setAttribute("fill", color);
      box.querySelector("span").style.background = color;
      box.querySelector("span").textContent = name;
      known.set(id, box);
      document.body.append(box);
    }
    box.style.transform = "translate(" + x + "px," + y + "px)";
  }
}
</script>`;

let glass: BrowserWindow | null = null, ready: Promise<unknown> = Promise.resolve();

export function drawPointers(list: Pointer[]) {
  const area = place();
  if (!area || (!glass && !list.length)) return;
  const { bounds } = screen.getDisplayMatching(area);
  if (!glass) {
    glass = new BrowserWindow({ ...bounds, show: false, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, hasShadow: false, webPreferences: { backgroundThrottling: false } });
    glass.setAlwaysOnTop(true, "screen-saver");
    glass.setIgnoreMouseEvents(true);
    glass.setContentProtection(true);
    ready = glass.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`).then(() => glass?.showInactive());
  }
  const window = glass, there = list.map((p) => ({ ...p, x: area.x - bounds.x + p.x * area.width, y: area.y - bounds.y + p.y * area.height }));
  void ready.then(() => {
    if (window.isDestroyed()) return;
    window.setBounds(bounds);
    return window.webContents.executeJavaScript(`draw(${JSON.stringify(there)})`);
  }).catch(() => {});
}

export function hidePointers() {
  glass?.destroy();
  glass = null;
}
