// Tells the decoder that no picture has to wait for a later one, which some encoders on graphics cards leave out.
class Reader {
  at = 0;
  readonly bits: number[];

  constructor(bits: number[]) {
    this.bits = bits;
  }

  flag() {
    if (this.at >= this.bits.length) throw new RangeError("The header ends too early.");
    return this.bits[this.at++]!;
  }

  skip(count: number) {
    for (let i = 0; i < count; i++) this.flag();
  }

  number() {
    let zeros = 0;
    while (!this.flag()) zeros++;
    let value = 1;
    for (let i = 0; i < zeros; i++) value = value * 2 + this.flag();
    return value - 1;
  }
}

function written(value: number) {
  const digits = (value + 1).toString(2);
  return [..."0".repeat(digits.length - 1), ...digits].map(Number);
}

function improved(header: Uint8Array) {
  const plain = header.filter((byte, i) => !(byte === 3 && i > 1 && !header[i - 1] && !header[i - 2]));
  const bits = [...plain].flatMap((byte) => [...byte.toString(2).padStart(8, "0")].map(Number));
  const read = new Reader(bits);
  if (plain[1] !== 66 && plain[1] !== 77) return header;
  read.at = 32;
  read.number();
  read.number();
  const order = read.number();
  if (order === 0) read.number();
  else if (order !== 2) return header;
  const kept = read.number();
  read.flag();
  read.number();
  read.number();
  if (!read.flag()) read.flag();
  read.flag();
  if (read.flag()) for (let i = 0; i < 4; i++) read.number();
  const described = read.flag();
  if (described) {
    if (read.flag()) {
      let shape = 0;
      for (let i = 0; i < 8; i++) shape = shape * 2 + read.flag();
      if (shape === 255) read.skip(32);
    }
    if (read.flag()) read.flag();
    if (read.flag()) {
      read.skip(4);
      if (read.flag()) read.skip(24);
    }
    if (read.flag()) for (let i = 0; i < 2; i++) read.number();
    if (read.flag()) read.skip(65);
    if (read.flag() || read.flag()) return header;
    read.flag();
    if (read.flag()) return header;
  }
  const rest = [1, ...written(0), ...written(0), ...written(11), ...written(11), ...written(0), ...written(kept), 1];
  const next = [...bits.slice(0, read.at - 1), ...(described ? [1] : [1, 0, 0, 0, 0, 0, 0, 0, 0, 1]), ...rest];
  while (next.length % 8) next.push(0);
  const out: number[] = [];
  for (let i = 0; i < next.length; i += 8) {
    const byte = parseInt(next.slice(i, i + 8).join(""), 2);
    if (byte <= 3 && out.length > 1 && !out.at(-1) && !out.at(-2)) out.push(3);
    out.push(byte);
  }
  return Uint8Array.from(out);
}

export function prompt(data: Uint8Array): Uint8Array {
  const starts: number[] = [];
  for (let i = 0; i + 3 < data.length && starts.length < 8; i++) if (!data[i] && !data[i + 1] && data[i + 2] === 1) starts.push((i += 3));
  const which = starts.findIndex((start) => (data[start]! & 31) === 7);
  if (which < 0 || starts[which + 1] === undefined) return data;
  const start = starts[which]!;
  let end = starts[which + 1]! - 3;
  while (!data[end - 1]) end--;
  try {
    const header = data.slice(start, end), better = improved(header);
    if (better === header) return data;
    const whole = new Uint8Array(data.length - header.length + better.length);
    whole.set(data.subarray(0, start));
    whole.set(better, start);
    whole.set(data.subarray(end), start + better.length);
    return whole;
  } catch {
    return data;
  }
}
