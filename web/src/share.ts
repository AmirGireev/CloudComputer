// Shows the own computer, or one window of it, to the others on a PC.
import { useSyncExternalStore } from "react";
import { PACKET, type Codec, type Pointer, type Quality, type Steer, type ToClient } from "../../shared/protocol.ts";
import { Line, live, Watched } from "./live.ts";
import { PLAIN, Recorder } from "./sound.ts";

export interface Source {
  id: string;
  name: string;
  picture: string;
  whole: boolean;
}

export interface News {
  current: string;
  update: { version: string; state: "found" | "loading" | "failed"; progress: number } | null;
}

interface AppBridge {
  sources(): Promise<Source[]>;
  choose(id: string | number): Promise<void>;
  sounds(): Promise<number[]>;
  steer(act: Steer): void;
  showing(on: boolean): void;
  arrived(names: string[]): void;
  asks(name: string): void;
  pointers(list: Pointer[]): void;
  onMouse(moved: (mouse: { x: number; y: number; down: boolean; caught: boolean }) => void): void;
  news(): Promise<News | null>;
  update(): void;
  onNews(changed: (news: News) => void): void;
  onStop(stop: () => void): void;
}

type FrameReader = { read(): Promise<{ value?: VideoFrame; done: boolean }>; cancel(): Promise<void> };

export const bridge = (window as { cloudpc?: AppBridge }).cloudpc;
export const canShow = () => typeof navigator.mediaDevices?.getDisplayMedia === "function" && typeof VideoEncoder !== "undefined";

const LEVELS = {
  low: { width: 1280, height: 800, fps: 30, bitrate: 2_500_000, codec: "avc1.42E02A" },
  normal: { width: 1920, height: 1200, fps: 30, bitrate: 6_000_000, codec: "avc1.42E02A" },
  high: { width: 1920, height: 1200, fps: 60, bitrate: 12_000_000, codec: "avc1.42E033" },
};
const CROWDED = 700_000, REST = 10_000;
const wishes = ({ width, height, fps }: (typeof LEVELS)[Quality]) => ({ width: { max: width }, height: { max: height }, frameRate: { max: fps } });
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

class Share extends Watched {
  active: { pc: string; title: string; whole: boolean; steer: boolean; live: boolean } | null = null;
  quality: Quality = (["low", "high"] as const).find((name) => name === localStorage.getItem("quality")) ?? "normal";
  waits = !!bridge && localStorage.getItem("waits") === "yes";
  sound = localStorage.getItem("sound") !== "no";
  private source: Source | undefined;
  private waking = false;
  private rest = 0;
  private line: Line | null = null;
  private track: MediaStreamTrack | null = null;
  private encoder: VideoEncoder | null = null;
  private last: VideoFrame | null = null;
  private size = { width: 0, height: 0 };
  private codecs: Codec[] = [];
  private needsKey = true;
  private changed = false;
  private timers: number[] = [];
  private heard: MediaStreamTrack | undefined;
  private listened = false;
  private recorder: Recorder | null = null;
  private asking: Promise<unknown> = Promise.resolve();

  async start(pc: string, source?: Source) {
    const { track, heard, frames, first } = await this.capture(source, () => this.stop());
    if (!first) return [track, heard].forEach((one) => one?.stop());
    this.source = source;
    this.heard = heard;
    const whole = source ? source.whole : track.getSettings().displaySurface === "monitor";
    this.active = { pc, title: source?.name ?? (whole ? "Whole screen" : "One window"), whole, steer: !!source, live: true };
    const line = new Line();
    this.line = line;
    line.listen((message) => this.hear(line, message));
    line.onOpen = () => this.active && line.send({ t: "share", pc, title: this.active.title, ...this.size, steer: this.active.steer, sound: this.sounds(), whole });
    line.start();
    this.film(track, frames, first);
    this.timers = [window.setInterval(() => void this.still(), 125), window.setInterval(() => void this.thumb(), 4000)];
    setTimeout(() => void this.thumb(), 600);
    bridge?.showing(true);
    this.notify();
    this.settle();
  }

  private async capture(source?: Source, chosen = () => {}) {
    const stream = await this.ask(source?.id, { video: { ...wishes(LEVELS[this.quality]), ...(source && { cursor: "never" }) }, audio: !source && this.sound && PLAIN });
    chosen();
    const track = stream.getVideoTracks()[0]!, frames = framesOf(track);
    return { track, heard: stream.getAudioTracks()[0], frames, first: (await frames.read()).value };
  }

  // The app remembers only one choice, so picture and sound ask one after the other.
  private ask(choice: string | number | undefined, wish: DisplayMediaStreamOptions) {
    const asked = this.asking.then(async () => {
      if (choice !== undefined) await bridge!.choose(choice);
      return navigator.mediaDevices.getDisplayMedia(wish);
    });
    this.asking = asked.catch(() => {});
    return asked;
  }

  private async record(program: number) {
    const stream = await this.ask(program, { video: true, audio: PLAIN });
    for (const track of stream.getVideoTracks()) track.stop();
    return stream.getAudioTracks()[0]!;
  }

  private sounds() {
    return this.sound && (!!this.source || !!this.heard);
  }

  setSound(on: boolean) {
    this.sound = on;
    localStorage.setItem("sound", on ? "yes" : "no");
    if (this.active) this.resized();
    this.listen();
    this.notify();
  }

  private listen() {
    const { line } = this, on = !!line && this.listened && this.sounds();
    if (on === !!this.recorder) return;
    this.recorder?.stop();
    this.recorder = null;
    if (!on) return;
    this.recorder = new Recorder((packet) => line.waiting() < CROWDED && line.sendBytes(packet));
    if (this.heard) this.recorder.hear(this.heard);
    else this.recorder.follow(() => bridge!.sounds(), (program) => this.record(program));
  }

  private resized() {
    this.line?.send({ t: "shared", ...this.size, sound: this.sounds() });
  }

  private film(track: MediaStreamTrack, frames: FrameReader, first: VideoFrame) {
    this.track = track;
    track.addEventListener("ended", () => this.track === track && this.stop());
    this.take(first);
    void this.run(track, frames);
  }

  setWaits(on: boolean) {
    this.waits = on;
    localStorage.setItem("waits", on ? "yes" : "no");
    this.notify();
    this.settle();
  }

  private settle() {
    clearTimeout(this.rest);
    if (!this.active || !this.source) return;
    if (this.codecs.length || !this.waits) {
      if (!this.track) void this.wake();
    } else if (this.track) this.rest = window.setTimeout(() => this.pause(), REST);
  }

  private pause() {
    this.track?.stop();
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.last?.close();
    this.track = this.encoder = this.last = null;
    this.active = { ...this.active!, live: false };
    this.notify();
  }

  // The list of people arrives a moment after the first of them wants the picture.
  private tell() {
    const { state } = live;
    bridge?.arrived(state?.people.filter((person) => person.id !== state.me && person.at?.pc === this.active!.pc).map((person) => person.name) ?? []);
  }

  private async wake() {
    const { line, source } = this;
    if (this.waking) return;
    this.waking = true;
    try {
      const { track, frames, first } = await this.capture(source);
      if (this.line !== line || !first) {
        first?.close();
        track.stop();
        if (this.line === line) throw new Error("no picture");
        return;
      }
      this.needsKey = true;
      this.film(track, frames, first);
      this.active = { ...this.active!, live: true };
      this.notify();
      void this.thumb();
      if (this.codecs.length) setTimeout(() => this.track === track && this.tell(), 1000);
    } catch {
      if (this.line !== line) return;
      live.toast("Your PC is no longer shown, because the window is closed.", "problem");
      this.stop();
    } finally {
      this.waking = false;
      this.settle();
    }
  }

  async setQuality(quality: Quality) {
    this.quality = quality;
    localStorage.setItem("quality", quality);
    this.notify();
    await this.track?.applyConstraints(wishes(LEVELS[quality])).catch(() => {});
    if (!this.last) return;
    this.size = { width: 0, height: 0 };
    this.measure(this.last);
    this.encode(this.last);
  }

  private hear(line: Line, message: ToClient) {
    if (message.t === "wanted") {
      this.codecs = message.codecs;
      this.needsKey ||= message.key;
      if (this.last && message.key) this.encode(this.last);
      this.changed = true;
      this.listened = message.sound;
      this.listen();
      this.settle();
    } else if (message.t === "steer") bridge?.steer(message.act);
    else if (message.t === "cursors") {
      bridge?.pointers(message.list.flatMap(({ person, x, y }) => {
        const { name, color } = live.state?.people.find((known) => known.id === person) ?? {};
        return name && color ? [{ id: person, name, color, x: x / this.size.width, y: y / this.size.height }] : [];
      }));
    } else if (message.t === "lost" && this.line === line) {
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
    const most = LEVELS[this.quality], scale = Math.min(1, most.width / frame.displayWidth, most.height / frame.displayHeight);
    const width = even(frame.displayWidth * scale), height = even(frame.displayHeight * scale);
    if (width === this.size.width && height === this.size.height) return;
    this.size = { width, height };
    if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    this.encoder = null;
    this.needsKey = true;
    this.resized();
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
      const { codec, bitrate, fps } = LEVELS[this.quality];
      this.encoder.configure({ codec, ...this.size, bitrate, framerate: fps, latencyMode: "realtime", avc: { format: "annexb" } });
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

  mouse(at: { x: number; y: number; down: boolean; caught: boolean }) {
    if (this.track) this.line?.send({ t: "mouse", ...at });
  }

  allow(person: string, on: boolean) {
    this.line?.send({ t: "allow", person, on });
  }

  stop() {
    if (!this.active) return;
    this.active = null;
    this.listened = false;
    this.listen();
    this.heard?.stop();
    this.source = this.heard = undefined;
    clearTimeout(this.rest);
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

  snapshot = () => this.active;
}

export const share = new Share();
bridge?.onStop(() => share.stop());
bridge?.onMouse((at) => share.mouse(at));
export const useQuality = () => useSyncExternalStore(share.subscribe, () => share.quality);
export const useSound = () => useSyncExternalStore(share.subscribe, () => share.sound);
export const useWaits = () => useSyncExternalStore(share.subscribe, () => share.waits);
export const useShare = () => useSyncExternalStore(share.subscribe, share.snapshot);
