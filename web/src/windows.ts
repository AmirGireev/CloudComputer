// Lets a mouse drag cross from one own screen to another one that is shown in its own window.
interface Spot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  float: boolean;
}

type Message = { from: number; spot: Spot | null } | { from: number; ask: true };

const holds = (spot: { left: number; top: number; right: number; bottom: number }, x: number, y: number) => x >= spot.left && x < spot.right && y >= spot.top && y < spot.bottom;

export function pairWindows(pc: string, part: number, float: boolean, canvas: HTMLCanvasElement, size: () => { width: number; height: number }) {
  const channel = new BroadcastChannel(`cloudpc-${pc}`), others = new Map<number, Spot>();
  let told = "";
  let shift: { x: number; y: number } | null = null;

  const own = (): Spot => {
    const box = canvas.getBoundingClientRect(), side = (outerWidth - innerWidth) / 2;
    const { x, y } = shift ?? { x: side, y: outerHeight - innerHeight - side };
    const left = screenX + x + box.left, top = screenY + y + box.top;
    return { left, top, right: left + box.width, bottom: top + box.height, ...size(), float };
  };
  const tell = () => {
    const spot = own(), text = JSON.stringify(spot);
    if (text === told) return;
    told = text;
    channel.postMessage({ from: part, spot } satisfies Message);
  };
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.from === part) return;
    if ("spot" in data) return void (data.spot ? others.set(data.from, data.spot) : others.delete(data.from));
    told = "";
    tell();
  };
  channel.postMessage({ from: part, ask: true } satisfies Message);
  const timer = setInterval(tell, 400);
  tell();

  return {
    cross(e: MouseEvent) {
      shift = { x: e.screenX - e.clientX - screenX, y: e.screenY - e.clientY - screenY };
      const inside = holds(canvas.getBoundingClientRect(), e.clientX, e.clientY);
      const [there, spot] = [...others].find(([, other]) => holds(other, e.screenX, e.screenY) && (other.float || !inside)) ?? [];
      if (there === undefined || !spot || (inside && float)) return null;
      return {
        part: there,
        x: Math.round(((e.screenX - spot.left) / (spot.right - spot.left)) * (spot.width - 1)),
        y: Math.round(((e.screenY - spot.top) / (spot.bottom - spot.top)) * (spot.height - 1)),
      };
    },
    close() {
      clearInterval(timer);
      channel.postMessage({ from: part, spot: null } satisfies Message);
      channel.close();
    },
  };
}
