// Picks the picture that stands for a PC while its screen cannot be seen.
const NAMES = ["aurora", "balloons", "city", "dunes", "forest", "ridges", "shore", "village", "whale"];

export const coverOf = (pc: string) => `url("/walls/${NAMES[[...pc].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 99991, 7) % NAMES.length]}.jpg")`;
