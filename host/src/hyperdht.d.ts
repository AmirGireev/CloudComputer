// Describes the parts of the direct connection packages that Cloud-PC uses.
declare module "hyperdht" {
  import type { Duplex } from "node:stream";
  export interface KeyPair { publicKey: Buffer; secretKey: Buffer }
  export interface Secure extends Duplex { remotePublicKey: Buffer; opened: Promise<boolean>; setKeepAlive(ms: number): void; setTimeout(ms: number): void }
  export interface Listener { listen(keyPair: KeyPair): Promise<void>; close(): Promise<void> }
  export default class DHT {
    constructor(options?: { bootstrap?: { host: string; port: number }[] });
    static keyPair(seed?: Buffer): KeyPair;
    createServer(options: { firewall: (key: Buffer) => boolean }, onConnection: (socket: Secure) => void): Listener;
    connect(key: Buffer, options: { keyPair: KeyPair }): Secure;
    mutablePut(keyPair: KeyPair, value: Buffer, options?: { seq?: number }): Promise<unknown>;
    mutableGet(key: Buffer, options?: { latest?: boolean }): Promise<{ value: Buffer; seq: number } | null>;
    destroy(options?: { force?: boolean }): Promise<void>;
  }
}

declare module "@hyperswarm/secret-stream" {
  import type { Duplex } from "node:stream";
  import type { KeyPair, Secure } from "hyperdht";
  const SecretStream: new (initiator: boolean, raw: Duplex, options: { keyPair: KeyPair }) => Secure;
  export default SecretStream;
}
