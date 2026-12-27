// Records what the shown computer plays and packs it for the others.
import { PACKET } from "../../shared/protocol.ts";

export const PLAIN = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const LOOK = 700, QUIET = 30;
type SoundReader = ReadableStreamDefaultReader<AudioData>;

// Without a list of programs only the first track is heard, for example in a normal browser.
export class Recorder {
  private readonly context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive", sinkId: { type: "none" } } as AudioContextOptions);
  private readonly mixed = this.context.createMediaStreamDestination();
  private readonly heard = new Map<number, MediaStreamTrack | null>();
  private readonly encoder: AudioEncoder;
  private reader: SoundReader | null = null;
  private timer = 0;
  private quiet = QUIET;
  private over = false;

  constructor(send: (packet: Uint8Array) => void) {
    this.encoder = new AudioEncoder({
      output: (chunk) => {
        const packet = new Uint8Array(chunk.byteLength + 2);
        packet[0] = PACKET.audio;
        packet[1] = 1;
        chunk.copyTo(packet.subarray(2));
        send(packet);
      },
      error: () => this.stop(),
    });
    this.encoder.configure({ codec: "opus", sampleRate: 48_000, numberOfChannels: 2, bitrate: 128_000 });
    void this.context.resume();
    void this.pack();
  }

  hear(track: MediaStreamTrack) {
    this.context.createMediaStreamSource(new MediaStream([track])).connect(this.mixed);
  }

  follow(programs: () => Promise<number[]>, record: (program: number) => Promise<MediaStreamTrack>) {
    const look = async () => {
      const now = await programs().catch(() => [...this.heard.keys()]);
      for (const [program, track] of this.heard) {
        if (now.includes(program) && track?.readyState !== "ended") continue;
        track?.stop();
        this.heard.delete(program);
      }
      for (const program of now) {
        if (this.over || this.heard.has(program)) continue;
        const track = await record(program).catch(() => null);
        if (this.over) track?.stop();
        else this.heard.set(program, track);
        if (track && !this.over) this.hear(track);
      }
      if (!this.over) this.timer = window.setTimeout(() => void look(), LOOK);
    };
    void look();
  }

  private async pack() {
    const Processor = (window as unknown as { MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<AudioData> } }).MediaStreamTrackProcessor;
    this.reader = new Processor({ track: this.mixed.stream.getAudioTracks()[0]! }).readable.getReader();
    while (!this.over) {
      const { value, done } = await this.reader.read().catch(() => ({ value: undefined, done: true }));
      if (done || !value) break;
      if (!this.over && this.loud(value)) this.encoder.encode(value);
      value.close();
    }
  }

  private loud(sound: AudioData) {
    const part = new Float32Array(sound.numberOfFrames);
    sound.copyTo(part, { planeIndex: 0, format: "f32-planar" });
    this.quiet = part.some((value) => value !== 0) ? 0 : this.quiet + 1;
    return this.quiet < QUIET;
  }

  stop() {
    if (this.over) return;
    this.over = true;
    clearTimeout(this.timer);
    for (const track of this.heard.values()) track?.stop();
    void this.reader?.cancel().catch(() => {});
    if (this.encoder.state !== "closed") this.encoder.close();
    void this.context.close();
  }
}
