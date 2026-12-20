import { inflateRaw } from "./zlib.js";

/** The most a file's compressed metadata (zTXt, iTXt, iCCP) may inflate to */
export const MAX_METADATA_LENGTH = 16 * 1024 * 1024;

/** Deflate can't compress better than this */
const MAX_DEFLATE_RATIO = 1032;

/** The most a zlib stream of `length` bytes can inflate to */
export function maxInflatedLength(length: number) {
  return length * MAX_DEFLATE_RATIO + 1024;
}

/** Throws if a zlib stream's header is broken or asks for a dictionary */
export function checkZlibHeader(data: Uint8Array) {
  if (data.length < 2) {
    throw new Error("Invalid compressed data: too short");
  }

  const cmf = data[0]!;
  const flg = data[1]!;

  if ((cmf & 0x0f) !== 8 || cmf >> 4 > 7 || ((cmf << 8) | flg) % 31 !== 0) {
    throw new Error("Invalid compressed data: bad zlib header");
  }

  if (flg & 0x20) {
    throw new Error("Invalid compressed data: zlib preset dictionary");
  }
}

/**
 * Inflates a zlib stream, up to `maxLength` bytes. The Adler-32 checksum at
 * the end isn't checked: like browsers, a wrong one doesn't stop the image
 * from loading. Each chunk has a CRC anyway.
 */
export function inflateZlib(data: Uint8Array, maxLength: number) {
  checkZlibHeader(data);

  const sizeHint = Math.min(maxLength, maxInflatedLength(data.length));

  try {
    return inflateRaw(data.subarray(2), maxLength, sizeHint);
  } catch (error) {
    throw new Error(
      `Invalid compressed data: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
