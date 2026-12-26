// Decodes the picture and sound of a shared screen and draws it on a canvas.
import { PACKET, type Codec } from "../../shared/protocol.ts";
import { prompt } from "./prompt.ts";

const H264 = "avc1.42E02A";

export async function bestCodec(): Promise<Codec> {
  if (new URLSearchParams(location.search).get("codec") === "jpeg" || typeof VideoDecoder === "undefined") return "jpeg";
  const support = await VideoDecoder.isConfigSupported({ codec: H264, optimizeForLatency: true }).catch(() => null);
  return support?.supported ? "h264" : "jpeg";
}

export class Player {
  frames = 0;
  private context: CanvasRenderingContext2D;
  private decoder: VideoDecoder | null = null;
  private failures = 0;
  private time = 0;
  private drawing = false;
  private latest: Blob | null = null;
  private audio: { context: AudioContext; gain: GainNode; decoder: AudioDecoder; next: number } | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly onFirst: () => void;
  private readonly onSize: (width: number, height: number) => void;
  private readonly onTrouble: (giveUp: boolean) => void;

  constructor(canvas: HTMLCanvasElement, onFirst: () => void, onTrouble: (giveUp: boolean) => void, onSize: (width: number, height: number) => void) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
    this.onFirst = onFirst;
    this.onTrouble = onTrouble;
    this.onSize = onSize;
  }

  push(packet: ArrayBuffer) {
    const kind = new Uint8Array(packet, 0, 2);
    const data = new Uint8Array(packet, 2);
    if (kind[0] === PACKET.h264) this.video(data, kind[1] === 1);
    else if (kind[0] === PACKET.jpeg) void this.picture(data);
    else if (kind[0] === PACKET.audio) this.sound(data);
  }

  private video(data: Uint8Array, key: boolean) {
    if (!this.decoder || this.decoder.state === "closed") {
      if (!key) return this.onTrouble(false);
      this.decoder = new VideoDecoder({
        output: (frame) => {
          this.draw(frame, frame.displayWidth, frame.displayHeight);
          frame.close();
        },
        error: () => {
          this.decoder = null;
          this.onTrouble(++this.failures >= 3);
        },
      });
      this.decoder.configure({ codec: H264, optimizeForLatency: true });
    }
    this.decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: (this.time += 33_333), data: key ? prompt(data) : data }));
  }

  private async picture(data: Uint8Array) {
    this.latest = new Blob([data as BlobPart], { type: "image/jpeg" });
    if (this.drawing) return;
    this.drawing = true;
    try {
      while (this.latest) {
        const blob: Blob = this.latest;
        this.latest = null;
        const bitmap = await createImageBitmap(blob);
        this.draw(bitmap, bitmap.width, bitmap.height);
        bitmap.close();
      }
    } catch {
      this.onTrouble(false);
    } finally {
      this.drawing = false;
    }
  }

  private draw(source: CanvasImageSource, width: number, height: number) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.onSize(width, height);
    }
    this.context.drawImage(source, 0, 0);
    if (this.frames++ === 0) this.onFirst();
  }

  setVolume(volume: number) {
    if (volume) this.startSound();
    else this.stopSound();
    this.audio?.gain.gain.setTargetAtTime((volume / 100) ** 2, this.audio.context.currentTime, 0.02);
  }

  private startSound() {
    if (this.audio || typeof AudioDecoder === "undefined") return;
    const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
    const gain = context.createGain();
    gain.connect(context.destination);
    const audio = { context, gain, next: 0, decoder: null as unknown as AudioDecoder };
    audio.decoder = new AudioDecoder({
      output: (sound) => {
        const buffer = context.createBuffer(sound.numberOfChannels, sound.numberOfFrames, sound.sampleRate);
        for (let channel = 0; channel < sound.numberOfChannels; channel++) sound.copyTo(buffer.getChannelData(channel), { planeIndex: channel, format: "f32-planar" });
        sound.close();
        if (audio.next < context.currentTime || audio.next > context.currentTime + 0.4) audio.next = context.currentTime + 0.06;
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        node.start(audio.next);
        audio.next += buffer.duration;
      },
      error: () => this.stopSound(),
    });
    audio.decoder.configure({ codec: "opus", sampleRate: 48_000, numberOfChannels: 2 });
    this.audio = audio;
  }

  private stopSound() {
    if (this.audio && this.audio.decoder.state !== "closed") this.audio.decoder.close();
    void this.audio?.context.close();
    this.audio = null;
  }

  private sound(data: Uint8Array) {
    if (this.audio?.decoder.state === "configured") this.audio.decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: 0, data }));
  }

  reset() {
    this.frames = 0;
    this.latest = null;
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = null;
  }

  close() {
    this.reset();
    this.stopSound();
  }
}
