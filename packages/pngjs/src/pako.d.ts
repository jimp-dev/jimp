// pako 1 ships without types, and @types/pako doesn't cover the files in lib
declare module "pako/lib/deflate.js" {
  export function deflate(
    data: Uint8Array,
    options: {
      level?: number;
      strategy?: number;
      windowBits?: number;
      memLevel?: number;
      chunkSize?: number;
    },
  ): Uint8Array;
}

declare module "pako/lib/zlib/zstream.js" {
  export default class ZStream {
    input: Uint8Array | null;
    next_in: number;
    avail_in: number;
    output: Uint8Array | null;
    next_out: number;
    avail_out: number;
    msg: string;
  }
}

declare module "pako/lib/zlib/inflate.js" {
  import type ZStream from "pako/lib/zlib/zstream.js";

  export function inflateInit2(strm: ZStream, windowBits: number): number;
  export function inflate(strm: ZStream, flush: number): number;
  export function inflateEnd(strm: ZStream): number;
}
