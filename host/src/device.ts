// Says in two words which device and browser somebody uses.
const DEVICES = [["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["Mac", /Macintosh/], ["Linux", /Linux/]] as const;
const BROWSERS = [["Instagram", /Instagram/], ["Edge", /Edg(e|A|iOS)?\//], ["Opera", /OPR\//], ["Samsung Internet", /SamsungBrowser/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]] as const;

export function deviceOf(agent = "") {
  return [DEVICES, BROWSERS].map((list) => list.find(([, known]) => known.test(agent))?.[0]).filter(Boolean).join(", ");
}
