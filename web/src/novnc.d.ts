// Describes the keyboard helper that is used from noVNC.
declare module "novnc-input/keyboard.js" {
  export default class Keyboard {
    constructor(target: HTMLElement);
    onkeyevent: (keysym: number, code: string, down: boolean) => void;
    grab(): void;
    ungrab(): void;
  }
}
