// Shows the own computer, or one window of it, to the others on a PC.
import { useSyncExternalStore } from "react";
import { PACKET, type Codec, type Pointer, type Steer, type ToClient } from "../../shared/protocol.ts";
import { Line, live } from "./live.ts";

export interface Source {
  id: string;
  name: string;
  picture: string;
  whole: boolean;
}

interface AppBridge {
  sources(): Promise<Source[]>;
  choose(id: string): Promise<void>;
  steer(act: Steer): void;
  showing(on: boolean): void;
  pointers(list: Pointer[]): void;
  onMouse(moved: (mouse: { x: number; y: number; down: boolean }) => void): void;
  onStop(stop: () => void): void;
}

type FrameReader = { read(): Promise<{ value?: VideoFrame; done: boolean }>; cancel(): Promise<void> };

export const bridge = (window as { cloudpc?: AppBridge }).cloudpc;
export const canShow = () => typeof navigator.mediaDevices?.getDisplayMedia === "function" && typeof VideoEncoder !== "undefined";

const MOST = { width: 1920, height: 1200 }, CROWDED = 700_000;
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

function framesOf(track: MediaStreamTrack): FrameReader {
  const Processor = (window as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> } }).MediaStreamTrackProcessor;
  if (Processor) return new Processor({ track, maxBufferSize: 1 }).readable.getReader() as FrameReader;
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = new MediaStream([track]);
  void video.play();
  return {
    read: () => new Promise((done) => {
      track.addEventListener("ended", () => done({ done: true }), { once: true });
      video.requestVideoFrameCallback(() => done({ value: new VideoFrame(video), done: false }));
    }),
    cancel: async () => void (video.srcObject = null),
  };
}

class Share {
  active: { pc: string; title: string; whole: boolean; steer: boolean } | null = null;
  private line: Line | null = null;
  private track: MediaStreamTrack | null = null;
  private encoder: VideoEncoder | null = null;
  private last: VideoFrame | null = null;
  private size = { width: 0, height: 0 };
  private codecs: Codec[] = [];
  private needsKey = true;
  private changed = false;
  private timers: number[] = [];
  private watchers = new Set<() => void>();

  async start(pc: string, source?: Source) {
    if (source) await bridge!.choose(source.id);
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: MOST.width }, height: { max: MOST.height }, frameRate: { max: 30 }, ...(source && { cursor: "never" }) }, audio: false });
    this.stop();
    const track = stream.getVideoTracks()[0]!, frames = framesOf(track);
    const first = await frames.read();
    if (!first.value) return;
    this.track = track;
    const whole = source ? source.whole : track.getSettings().displaySurface === "monitor";
    this.active = { pc, title: source?.name ?? (whole ? "Whole screen" : "One window"), whole, steer: !!source };
    track.addEventListener("ended", () => this.track === track && this.stop());
    const line = new Line();
    this.line = line;
    this.measure(first.value);
    line.listen((message) => this.hear(line, message));
    line.onOpen = () => this.active && line.send({ t: "share", pc, title: this.active.title, ...this.size, steer: this.active.steer });
    line.start();
    this.take(first.value);
    this.timers = [window.setInterval(() => void this.still(), 125), window.setInterval(() => void this.thumb(), 4000)];
    setTimeout(() => void this.thumb(), 600);
    bridge?.showing(true);
    this.notify();
    void this.run(track, frames);
  }

  private hear(line: Line, message: ToClient) {
    if (message.t === "wanted") {
      this.codecs = message.codecs;
      this.needsKey ||= message.key;
      if (this.last && message.key) this.encode(this.last);
      this.changed = true;
    } else if (message.t === "steer") bridge?.steer(message.act);
    else if (message.t === "cursors") {
      bridge?.pointers(message.list.flatMap(({ person, x, y }) => {
        const { name, color } = live.state?.people.find((known) => known.id === person) ?? {};
        return name && color ? [{ id: person, name, color, x: x / this.size.width, y: y / this.size.height }] : [];
      }));
    }
    else if (message.t === "lost" && this.line === line) {
      live.toast(message.reason);
      this.stop();
    }
  }

  private async run(track: MediaStreamTrack, frames: FrameReader) {
    while (this.track === track) {
      const { value, done } = await frames.read().catch(() => ({ value: undefined, done: true }));
      if (this.track !== track || done) {
        value?.close();
        break;
      }
      if (value) this.take(value);
    }
    void frames.cancel().catch(() => {});
  }

  private measure(frame: VideoFrame) {
    const scale = Math.min(1, MOST.width / frame.displayWidth, MOST.height / frame.displayHeight);
    const width = even(frame.displayWidth * scale), height = even(frame.displayHeight * scale);
    if (width === this.size.width && height === this.size.height) return;
    this.size = { width, height };
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.encoder = null;
    this.needsKey = true;
    this.line?.send({ t: "shared", width, height });
  }

  private take(frame: VideoFrame) {
    this.measure(frame);
    this.last?.close();
    this.last = frame;
    this.changed = true;
    this.encode(frame);
  }

  private encode(frame: VideoFrame) {
    if (!this.codecs.includes("h264") || !this.line) return;
    if (!this.encoder) {
      const line = this.line;
      this.encoder = new VideoEncoder({
        output: (chunk) => {
          const packet = new Uint8Array(chunk.byteLength + 2);
          packet[0] = PACKET.h264;
          packet[1] = chunk.type === "key" ? 1 : 0;
          chunk.copyTo(packet.subarray(2));
          line.sendBytes(packet);
        },
        error: () => (this.encoder = null),
      });
      this.encoder.configure({ codec: "avc1.42E02A", ...this.size, bitrate: 6_000_000, framerate: 30, latencyMode: "realtime", avc: { format: "annexb" } });
      this.needsKey = true;
    }
    if (this.encoder.encodeQueueSize > 2 || this.line.waiting() > CROWDED) return;
    const now = new VideoFrame(frame, { timestamp: Math.round(performance.now() * 1000) });
    this.encoder.encode(now, { keyFrame: this.needsKey });
    this.needsKey = false;
    now.close();
  }

  private async picture(width: number, quality: number) {
    const canvas = new OffscreenCanvas(width, Math.round((width * this.size.height) / this.size.width));
    canvas.getContext("2d")!.drawImage(this.last!, 0, 0, canvas.width, canvas.height);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality })).arrayBuffer());
  }

  private async still() {
    if (!this.last || !this.changed || !this.codecs.includes("jpeg") || !this.line || this.line.waiting() > CROWDED) return;
    this.changed = false;
    this.line.sendBytes(new Uint8Array([PACKET.jpeg, 1, ...await this.picture(this.size.width, 0.7)]));
  }

  private async thumb() {
    if (this.last && this.line) this.line.sendBytes(new Uint8Array([PACKET.thumb, ...await this.picture(480, 0.6)]));
  }

  mouse(at: { x: number; y: number; down: boolean }) {
    this.line?.send({ t: "mouse", ...at });
  }

  allow(person: string, on: boolean) {
    this.line?.send({ t: "allow", person, on });
  }

  stop() {
    if (!this.active) return;
    this.active = null;
    this.timers.forEach(clearInterval);
    this.track?.stop();
    this.line?.stop();
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.last?.close();
    this.track = this.line = this.encoder = this.last = null;
    this.size = { width: 0, height: 0 };
    this.codecs = [];
    bridge?.steer({ gone: true });
    bridge?.showing(false);
    this.notify();
  }

  private notify() {
    for (const watcher of this.watchers) watcher();
  }

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };

  snapshot = () => this.active;
}

export const share = new Share();
bridge?.onStop(() => share.stop());
bridge?.onMouse((at) => share.mouse(at));
export const useShare = () => useSyncExternalStore(share.subscribe, share.snapshot);
