// Lets a mouse drag cross from one Cloud-PC window to the one on the second monitor.
interface Spot {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

type Message = { from: boolean; spot: Spot | null } | { from: boolean; ask: true };

export function pairWindows(pc: string, second: boolean, canvas: HTMLCanvasElement, size: () => { width: number; height: number }) {
  const channel = new BroadcastChannel(`cloudpc-${pc}`);
  let other: Spot | null = null, told = "";
  let shift: { x: number; y: number } | null = null;

  const own = (): Spot => {
    const box = canvas.getBoundingClientRect(), side = (outerWidth - innerWidth) / 2;
    const { x, y } = shift ?? { x: side, y: outerHeight - innerHeight - side };
    const left = screenX + x + box.left, top = screenY + y + box.top;
    return { left, top, right: left + box.width, bottom: top + box.height, ...size() };
  };
  const tell = () => {
    const spot = own(), text = JSON.stringify(spot);
    if (text === told) return;
    told = text;
    channel.postMessage({ from: second, spot } satisfies Message);
  };
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.from === second) return;
    if ("spot" in data) return void (other = data.spot);
    told = "";
    tell();
  };
  channel.postMessage({ from: second, ask: true } satisfies Message);
  const timer = setInterval(tell, 400);
  tell();

  return {
    cross(e: MouseEvent) {
      shift = { x: e.screenX - e.clientX - screenX, y: e.screenY - e.clientY - screenY };
      const box = canvas.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX < box.right && e.clientY >= box.top && e.clientY < box.bottom;
      if (inside || !other || e.screenX < other.left || e.screenX >= other.right || e.screenY < other.top || e.screenY >= other.bottom) return null;
      return {
        second: !second,
        x: Math.round(((e.screenX - other.left) / (other.right - other.left)) * (other.width - 1)),
        y: Math.round(((e.screenY - other.top) / (other.bottom - other.top)) * (other.height - 1)),
      };
    },
    close() {
      clearInterval(timer);
      channel.postMessage({ from: second, spot: null } satisfies Message);
      channel.close();
    },
  };
}
