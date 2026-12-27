// Decides whether a game holds the mouse, so that moving it turns the view instead of the pointer.
const LONG = 200, SHORT = 100;

export interface Look {
  hidden: boolean;
  caged: boolean;
  moved: boolean;
}

// Players of videos and text fields hide the pointer too, but they show it again as soon as it moves.
export function catcher() {
  let caught = false, since = 0, stirred = 0, seen = 0;
  return ({ hidden, caged, moved }: Look, now = Date.now()) => {
    if (!hidden) {
      since = stirred = 0;
      seen ||= now;
      if (now - seen >= SHORT) caught = false;
      return caught;
    }
    seen = 0;
    since ||= now;
    if (moved) stirred ||= now;
    if (now - since >= LONG && (caged || (stirred && now - stirred >= LONG))) caught = true;
    return caught;
  };
}
