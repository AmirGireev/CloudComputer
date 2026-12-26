// Takes files that are dragged out of a screen to this computer, to an own screen or to another PC.
import { api, errorText } from "./api.ts";
import { live } from "./live.ts";

interface Dragged {
  path: string;
  name: string;
  folder: boolean;
}

interface Spot {
  pc: string;
  screen: number;
}

export interface Carried {
  x: number;
  y: number;
  text: string;
}

export const fileLink = (pc: string, path: string, folder: boolean) => `/api/pcs/${pc}/file?path=${encodeURIComponent(path)}${folder ? "&folder=1" : ""}`;

export async function saveHere(pc: string, items: Dragged[]) {
  for (const item of items) {
    const link = document.createElement("a");
    link.href = fileLink(pc, item.path, item.folder);
    link.download = "";
    document.body.append(link);
    link.click();
    link.remove();
    await new Promise((done) => setTimeout(done, 400));
  }
  live.toast(`${items.length === 1 ? items[0]!.name : `${items.length} files`} will be in your Downloads folder`);
}

export function carryFrom(pc: string, screen: () => number | null, show: (carried: Carried | null) => void) {
  let items: Dragged[] = [], turn: object | null = null, last: PointerEvent | null = null;

  const spotAt = (e: PointerEvent): Spot | null => {
    const spot = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-spot]")?.dataset.spot;
    return spot ? JSON.parse(spot) : null;
  };
  const goalOf = (e: PointerEvent) => {
    const spot = spotAt(e), there = live.state?.pcs.find((known) => known.id === spot?.pc), what = items.length === 1 ? items[0]!.name : `${items.length} files`;
    if (!spot || !there) return { kind: "save", text: `Let go to save ${what} on this computer` } as const;
    if (spot.pc !== pc) return { kind: "bring", to: spot.pc, text: `Let go to copy ${what} to ${there.name}`, done: `${what} is on the desktop of ${there.name}` } as const;
    if (spot.screen !== screen() && there.screens.some((open) => open.screen === spot.screen && open.person === live.state!.me)) return { kind: "bring", to: pc, text: `Let go to open ${what} on your screen`, done: "" } as const;
    return { kind: "none", text: "Drop it on your own screen or outside" } as const;
  };
  const draw = () => last && items.length && show({ x: last.clientX, y: last.clientY, text: goalOf(last).text });

  const ask = async () => {
    const mine = (turn = {});
    for (let tries = 0; tries < 6 && turn === mine; tries++) {
      const found = await api<Dragged[]>("GET", `pcs/${pc}/dragged?screen=${screen()}`).catch(() => []);
      if (turn !== mine) return;
      if (found.length) {
        items = found;
        return draw();
      }
      await new Promise((done) => setTimeout(done, 120));
    }
  };

  return {
    move(e: PointerEvent) {
      last = e;
      if (!turn && screen() !== null) void ask();
      draw();
    },
    back() {
      last = null;
      show(null);
    },
    release(e: PointerEvent) {
      const taken = last && items.length ? items : null, goal = taken && goalOf(e);
      items = [];
      turn = null;
      last = null;
      show(null);
      if (!taken || !goal) return false;
      if (goal.kind === "save") void saveHere(pc, taken);
      if (goal.kind === "bring") {
        api("POST", `pcs/${pc}/dragged`, { to: goal.to, paths: taken.map((item) => item.path) }).then(() => goal.done && live.toast(goal.done), (problem) => live.toast(errorText(problem), "problem"));
      }
      return true;
    },
  };
}
