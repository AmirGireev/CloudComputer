// Keeps the live connections to the host and shares the state with the page.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Pc, ToClient, ToServer } from "../../shared/protocol.ts";

export type State = Extract<ToClient, { t: "state" }>;
type Listener = (message: ToClient) => void;

interface Toast {
  id: number;
  text: string;
  tone: "info" | "problem";
  action?: { label: string; run: () => void };
}

export class Watched {
  private watchers = new Set<() => void>();

  protected notify() {
    for (const watcher of this.watchers) watcher();
  }

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };
}

export class Line extends Watched {
  connected = false;
  onPacket: (packet: ArrayBuffer) => void = () => {};
  onOpen: () => void = () => {};
  private socket: WebSocket | null = null;
  private wait = 300;
  private wanted = false;
  private listeners = new Set<Listener>();

  start() {
    this.wanted = true;
    if (!this.socket) this.open();
  }

  stop() {
    this.wanted = false;
    this.socket?.close();
  }

  private open() {
    const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => {
      if (!this.wanted) return socket.close();
      this.wait = 300;
      this.connected = true;
      this.opened();
      this.onOpen();
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return this.onPacket(event.data);
      const message: ToClient = JSON.parse(event.data);
      this.received(message);
      for (const listener of this.listeners) listener(message);
    };
    socket.onclose = (event) => {
      this.socket = null;
      this.connected = false;
      this.closed();
      if (event.code === 4001) return location.assign("/");
      if (this.wanted) setTimeout(() => this.open(), (this.wait = Math.min(this.wait * 1.7, 5000)));
    };
  }

  protected opened() {}
  protected closed() {}
  protected received(message: ToClient) {
    if (message.t === "problem") live.toast(message.text, "problem");
  }

  send(message: ToServer) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  sendBytes(bytes: Uint8Array) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(bytes as Uint8Array<ArrayBuffer>);
  }

  waiting() {
    return this.socket?.bufferedAmount ?? 0;
  }

  listen(listener: Listener) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}

class Live extends Line {
  state: State | null = null;
  thumbs = new Map<string, string>();
  toasts: Toast[] = [];
  private version = 0;
  private nextToast = 1;

  protected opened() {
    this.send({ t: "thumbs", on: true });
    this.notify();
  }

  protected closed() {
    this.notify();
  }

  protected received(message: ToClient) {
    super.received(message);
    if (message.t === "state") this.state = message;
    else if (message.t === "thumb") this.thumbs.set(`${message.pc}/${message.screen}/${message.part}`, `data:image/jpeg;base64,${message.jpg}`);
    else return;
    this.notify();
  }

  toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"]) {
    if (this.toasts.some((t) => t.text === text)) return;
    const toast = { id: this.nextToast++, text, tone, action };
    this.toasts = [...this.toasts.slice(-2), toast];
    this.notify();
    setTimeout(() => this.dismiss(toast.id), action ? 20_000 : tone === "problem" ? 9000 : 5000);
  }

  dismiss(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
    this.notify();
  }

  protected notify() {
    this.version++;
    super.notify();
  }

  snapshot = () => this.version;
}

export const live = new Live();

// Goes back in by itself once a PC that was turned off or not shown can be seen again.
export function useReturn(pc: Pc | undefined, lost: string, back: () => void) {
  const ready = pc?.status === "on" && (pc.may.screens > 0 || pc.screens.length > 0), before = useRef(ready);
  useEffect(() => {
    if (ready && !before.current && lost) back();
    before.current = ready;
  }, [ready]);
}

export function useLive() {
  useSyncExternalStore(live.subscribe, live.snapshot);
  return live;
}
