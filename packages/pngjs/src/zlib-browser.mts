// Browsers: use pako, a port of zlib, so every deflate level and strategy works.
// Output matches Node's byte for byte with the default strategy (Z_RLE).
import { deflate as pakoDeflate } from "pako/lib/deflate.js";

import { crc32Js } from "./crc.js";
import { inflateRawJs } from "./inflate-js.js";

export interface DeflateOptions {
  level?: number;
  strategy?: number;
  windowBits?: number;
  memLevel?: number;
  chunkSize?: number;
}

export const crc32 = crc32Js;
export const inflateRaw = inflateRawJs;

/** Compresses data to a zlib stream */
export function deflate(data: Uint8Array, options: DeflateOptions) {
  const { level, strategy, windowBits, memLevel, chunkSize } = options;

  // pako's defaults are replaced by any key that's set, even to undefined
  return pakoDeflate(
    data,
    Object.fromEntries(
      Object.entries({
        level,
        strategy,
        windowBits,
        memLevel,
        chunkSize,
      }).filter(([, value]) => value !== undefined),
    ),
  );
}
