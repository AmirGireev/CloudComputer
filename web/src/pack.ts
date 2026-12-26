// Packs files into one tar stream, so a folder travels as one upload instead of one per file.
export interface Item {
  path: string;
  file?: File;
}

const BLOCK = 512, PIECE = 48_000_000;
const encoder = new TextEncoder();

function header(name: Uint8Array, kind: string, size: number) {
  const block = new Uint8Array(BLOCK);
  const put = (at: number, text: string) => block.set(encoder.encode(text), at);
  const octal = (value: number, length: number) => `${value.toString(8).padStart(length - 1, "0")}\0`;
  block.set(name.subarray(0, 100));
  put(100, octal(kind === "5" ? 0o755 : 0o644, 8));
  put(108, octal(1000, 8));
  put(116, octal(1000, 8));
  put(124, octal(size, 12));
  put(136, octal(0, 12));
  put(148, " ".repeat(8));
  put(156, kind);
  put(257, "ustar  \0");
  put(148, `${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `);
  return block;
}

const fill = (size: number) => new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK);

export function pack(items: Item[]) {
  const parts: BlobPart[] = [];
  const add = (path: string, file?: File) => {
    const name = encoder.encode(file ? path : `${path}/`), size = file?.size ?? 0;
    if (name.length > 100) parts.push(header(encoder.encode("././@LongLink"), "L", name.length + 1), name, new Uint8Array(1), fill(name.length + 1));
    parts.push(header(name, file ? "0" : "5", size));
    if (file) parts.push(file, fill(size));
  };
  for (const { path, file } of items) add(`files/${path}`, file);
  add("complete");
  parts.push(new Uint8Array(BLOCK * 2));
  return new Blob(parts);
}

function sendPiece(url: string, piece: Blob, onSent: (bytes: number) => void, stop: AbortSignal) {
  return new Promise<void>((done, fail) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.upload.onprogress = (e) => onSent(e.loaded);
    request.onload = () => {
      const problem = JSON.parse(request.responseText || "{}")?.error ?? (request.status < 300 ? "" : "The upload failed.");
      problem ? fail(new Error(problem)) : done();
    };
    request.onerror = () => fail(new Error("The upload was interrupted."));
    request.onabort = () => fail(stop.reason);
    stop.addEventListener("abort", () => request.abort());
    request.send(piece);
  });
}

export async function send(pc: string, folder: string, items: Item[], onProgress: (part: number) => void, stop: AbortSignal) {
  const packed = pack(items), url = `/api/pcs/${pc}/incoming/${crypto.getRandomValues(new Uint32Array(3)).join("-")}`;
  try {
    for (let at = 0; at < packed.size; at += PIECE) {
      stop.throwIfAborted();
      const place = new URLSearchParams({ folder, at: String(at), total: String(packed.size) });
      await sendPiece(`${url}?${place}`, packed.slice(at, at + PIECE), (bytes) => onProgress((at + bytes) / packed.size), stop);
    }
  } catch (problem) {
    if (stop.aborted) void fetch(url, { method: "DELETE" }).catch(() => {});
    throw problem;
  }
}
