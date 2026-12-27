// Finds the programs whose sound others may hear, without calls, so that nobody hears an echo of their own voice.
import koffi from "koffi";
import { pickSounds, type Program } from "./pick.ts";

const kernel = koffi.load("kernel32.dll"), ole = koffi.load("ole32.dll"), user = koffi.load("user32.dll");
const call = {
  list: kernel.func("__stdcall", "CreateToolhelp32Snapshot", "intptr", ["uint", "uint"]),
  first: kernel.func("__stdcall", "Process32FirstW", "int", ["intptr", "void *"]),
  next: kernel.func("__stdcall", "Process32NextW", "int", ["intptr", "void *"]),
  close: kernel.func("__stdcall", "CloseHandle", "int", ["intptr"]),
  begin: ole.func("__stdcall", "CoInitializeEx", "int", ["void *", "uint"]),
  create: ole.func("__stdcall", "CoCreateInstance", "int", ["void *", "void *", "uint", "void *", "void *"]),
  owner: user.func("__stdcall", "GetWindowThreadProcessId", "uint", ["intptr", "void *"]),
};

const proto = (...rest: string[]) => koffi.proto("__stdcall", null, "int", ["intptr", ...rest]);
const plain = proto(), number = proto("void *"), at = proto("int", "void *"), ask = proto("void *", "void *"), make = proto("void *", "uint", "void *", "void *"), devices = proto("int", "uint", "void *");
const id = (text: string) => {
  const [a, b, c, d, e] = text.split("-") as [string, string, string, string, string];
  return Buffer.concat([Buffer.from(a, "hex").reverse(), Buffer.from(b, "hex").reverse(), Buffer.from(c, "hex").reverse(), Buffer.from(d + e, "hex")]);
};
const DEVICES = id("bcde0395-e52f-467c-8e3d-c4579291692e"), DEVICES_FACE = id("a95664d2-9614-4f35-a746-de8db63617e6");
const MANAGER = id("77aa99a0-1bd6-484f-8bc7-2c654c9a9b6f"), SESSION = id("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d");
const OUTPUTS = 0, ACTIVE = 1, EVERYWHERE = 23, EXPIRED = 2;

// Calls one function of a Windows object by its place in the table of the object.
function run(object: number, place: number, type: ReturnType<typeof proto>, ...args: unknown[]): number {
  const table = koffi.decode(object, "intptr") as number;
  return koffi.call(koffi.decode(table + place * 8, "void *"), type, object, ...args) as number;
}

function given(fill: (out: Buffer) => number) {
  const out = Buffer.alloc(8);
  return fill(out) >= 0 ? Number(out.readBigInt64LE()) : 0;
}

function each(list: number, count: number, get: number, use: (item: number) => void) {
  const size = Buffer.alloc(4);
  run(list, count, number, size);
  for (let index = 0; index < size.readUInt32LE(); index++) {
    const item = given((out) => run(list, get, at, index, out));
    if (!item) continue;
    use(item);
    run(item, 2, plain);
  }
}

let ready = false;

function sounding() {
  if (!ready) call.begin(null, 2);
  ready = true;
  const found = new Set<number>();
  const all = given((out) => call.create(DEVICES, null, EVERYWHERE, DEVICES_FACE, out));
  if (!all) return found;
  const outputs = given((out) => run(all, 3, devices, OUTPUTS, ACTIVE, out));
  if (outputs) {
    each(outputs, 3, 4, (output) => {
      const manager = given((out) => run(output, 3, make, MANAGER, EVERYWHERE, null, out));
      if (!manager) return;
      const sessions = given((out) => run(manager, 5, number, out));
      if (sessions) {
        each(sessions, 3, 4, (session) => {
          const more = given((out) => run(session, 0, ask, SESSION, out)), value = Buffer.alloc(4);
          if (!more) return;
          if (run(more, 3, number, value) >= 0 && value.readUInt32LE() !== EXPIRED && run(more, 14, number, value) >= 0) found.add(value.readUInt32LE());
          run(more, 2, plain);
        });
        run(sessions, 2, plain);
      }
      run(manager, 2, plain);
    });
    run(outputs, 2, plain);
  }
  run(all, 2, plain);
  found.delete(0);
  return found;
}

function programs() {
  const known = new Map<number, Program>(), entry = Buffer.alloc(568), list = call.list(2, 0) as number;
  entry.writeUInt32LE(568, 0);
  for (let more = call.first(list, entry); more; more = call.next(list, entry)) {
    known.set(entry.readUInt32LE(8), { parent: entry.readUInt32LE(32), name: entry.toString("utf16le", 44).split("\0", 1)[0]!.toLowerCase() });
  }
  call.close(list);
  return known;
}

export function soundsOf(window?: number) {
  const known = programs();
  if (!window) return pickSounds(known, sounding(), process.pid);
  const owner = Buffer.alloc(4);
  call.owner(window, owner);
  return pickSounds(known, new Set([owner.readUInt32LE()]), process.pid);
}
