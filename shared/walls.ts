// Picks the background that a PC gets for good, on its screens and on its card.
const NAMES = ["aurora", "balloons", "city", "dunes", "forest", "ridges", "shore", "village", "whale"];

export const wallOf = (pc: string) => NAMES[[...pc].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99991, 7) % NAMES.length]!;
export const isWall = (name: unknown): name is string => NAMES.includes(name as string);
