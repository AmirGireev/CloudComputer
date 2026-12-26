// Moves a whole PC to the Cloud-PC of another person through a one-time link.
import { Readable, type Writable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import type { Pcs } from "./pcs.ts";
import { same, secret } from "./store.ts";

const VALID = 2 * 60 * 60 * 1000;
const GONE = "This link no longer works. Ask for a new one.";

export class Handover {
  private offers = new Map<string, { token: string; until: number; sent: boolean }>();
  private readonly pcs: Pcs;

  constructor(pcs: Pcs) {
    this.pcs = pcs;
  }

  offer(id: string) {
    this.pcs.get(id);
    const token = secret();
    this.offers.set(id, { token, until: Date.now() + VALID, sent: false });
    return token;
  }

  check(token: string) {
    this.find(token);
  }

  private find(token: string) {
    const found = [...this.offers].find(([, offer]) => offer.until > Date.now() && same(offer.token, token));
    if (!found) throw new Error(GONE);
    return { id: found[0], offer: found[1] };
  }

  async send(token: string, target: Writable) {
    const { id, offer } = this.find(token);
    await this.pcs.save(id, target);
    offer.sent = true;
  }

  done(token: string) {
    const { id, offer } = this.find(token);
    if (!offer.sent) throw new Error(GONE);
    this.offers.delete(id);
    this.pcs.markGiven(id);
    void this.pcs.off(id);
    return {};
  }

  async take(link: string, by: string) {
    const url = URL.canParse(link.trim()) ? new URL(link.trim()) : null;
    const token = /^\/give\/([\w-]{20,60})$/.exec(url?.pathname ?? "")?.[1];
    if (!url || !token || !/^https?:$/.test(url.protocol)) throw new Error("This is not a handover link. It contains /give/ in the middle.");
    const address = `${url.origin}/api/give/${token}`;
    const answer = await fetch(address, { redirect: "error" }).catch(() => null);
    if (!answer) throw new Error("The other computer cannot be reached. Cloud-PC has to run there and be open to you.");
    if (!answer.ok || !answer.body || !answer.headers.get("content-disposition")) throw new Error(GONE);
    const result = await this.pcs.open(Readable.fromWeb(answer.body as ReadableStream), by);
    await fetch(address, { method: "POST", redirect: "error" }).catch(() => {});
    return result;
  }
}
