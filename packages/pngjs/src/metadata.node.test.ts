// What a file's compressed metadata (zTXt, iTXt, iCCP) may inflate to.
// Node.js only: the chunks are megabytes.
import { describe, expect, test } from "vitest";

import {
  buildPng,
  concat,
  idat,
  iend,
  ihdr,
  makeChunk,
} from "../test/helpers.js";
import { decode } from "./index.js";
import { deflate } from "./zlib.js";
import { MAX_METADATA_LENGTH } from "./zlib-stream.js";

const encoder = new TextEncoder();

/** A zTXt chunk whose text inflates to `length` bytes */
function ztxt(keyword: string, length: number) {
  return makeChunk(
    "zTXt",
    // The keyword, a null separator and compression method 0
    concat(
      encoder.encode(`${keyword}\0\0`),
      deflate(new Uint8Array(length), { level: 9 }),
    ),
  );
}

/** A 1x1 grayscale PNG carrying the given metadata chunks */
function pngWith(...chunks: Uint8Array[]) {
  return buildPng(
    ihdr(1, 1, 8, 0),
    ...chunks,
    idat(new Uint8Array([0, 0])),
    iend(),
  );
}

describe("compressed metadata", () => {
  test("text chunks inflate to at most the limit together", () => {
    const half = MAX_METADATA_LENGTH / 2;
    const { text } = decode(
      pngWith(...[0, 1, 2, 3].map((i) => ztxt(`Comment${i}`, half))),
    );

    expect(text.map(({ keyword }) => keyword)).toEqual([
      "Comment0",
      "Comment1",
    ]);
    expect(text.reduce((total, { text }) => total + text.length, 0)).toBe(
      MAX_METADATA_LENGTH,
    );
  });

  test("a chunk over the limit is dropped rather than truncated", () => {
    const { text } = decode(
      pngWith(
        ztxt("Comment", MAX_METADATA_LENGTH + 1),
        ztxt("Description", 16),
      ),
    );

    expect(text).toEqual([]);
  });

  test("a file's own metadata is read as before", () => {
    const { text } = decode(pngWith(ztxt("Comment", 1024)));

    expect(text).toEqual([
      { keyword: "Comment", text: "\0".repeat(1024), compressed: true },
    ]);
  });
});
