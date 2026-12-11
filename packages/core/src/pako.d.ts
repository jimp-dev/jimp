// pako 1 ships without types, and @types/pako doesn't cover the files in lib
declare module "pako/lib/deflate.js" {
  export function deflate(data: Uint8Array): Uint8Array;
}

declare module "pako/lib/inflate.js" {
  export class Inflate {
    /** zlib's error code, or 0 */
    err: number;
    msg: string;
    ended: boolean;
    onData(chunk: Uint8Array): void;
    push(data: Uint8Array, isLast: boolean): boolean;
  }
}
