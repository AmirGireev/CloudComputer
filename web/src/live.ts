// Keeps the live connection to the host and shares its state with the page.
import { useSyncExternalStore } from "react";
import type { ToClient, ToServer } from "../../shared/protocol.ts";

type State = Extract<ToClient, { t: "state" }>;
type Listener = (message: ToClient) => void;

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "problem";
  action?: { label: string; run: () => void };
}

class Live {
  state: State | null = null;
  connected = false;
  thumbs = new Map<string, string>();
  toasts: Toast[] = [];
  onPacket: (packet: ArrayBuffer) => void = () => {};
  onOpen: () => void = () => {};
  private socket: WebSocket | null = null;
  private wait = 300;
  private wanted = false;
  private listeners = new Set<Listener>();
  private watchers = new Set<() => void>();
  private version = 0;
  private nextToast = 1;

  start() {
    this.wanted = true;
    if (!this.socket) this.open();
  }

  private open() {
    const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => {
      this.wait = 300;
      this.connected = true;
      this.send({ t: "thumbs", on: true });
      this.onOpen();
      this.notify();
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return this.onPacket(event.data);
      const message: ToClient = JSON.parse(event.data);
      if (message.t === "state") this.state = message;
      if (message.t === "thumb") this.thumbs.set(`${message.pc}/${message.screen}`, `data:image/jpeg;base64,${message.jpg}`);
      if (message.t === "problem") this.toast(message.text, "problem");
      for (const listener of this.listeners) listener(message);
      if (message.t === "state" || message.t === "thumb") this.notify();
    };
    socket.onclose = (event) => {
      this.socket = null;
      this.connected = false;
      this.notify();
      if (event.code === 4001) return location.assign("/");
      if (this.wanted) setTimeout(() => this.open(), (this.wait = Math.min(this.wait * 1.7, 5000)));
    };
  }

  send(message: ToServer) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  listen(listener: Listener) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"]) {
    if (this.toasts.some((t) => t.text === text)) return;
    const toast = { id: this.nextToast++, text, tone, action };
    this.toasts = [...this.toasts.slice(-2), toast];
    this.notify();
    setTimeout(() => this.dismiss(toast.id), tone === "problem" ? 9000 : 5000);
  }

  dismiss(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
    this.notify();
  }

  private notify() {
    this.version++;
    for (const watcher of this.watchers) watcher();
  }

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };

  snapshot = () => this.version;
}

export const live = new Live();

export function useLive() {
  useSyncExternalStore(live.subscribe, live.snapshot);
  return live;
}
