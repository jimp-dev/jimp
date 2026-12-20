// What a file's compressed metadata (zTXt, iTXt, iCCP) may inflate to.
// Node.js only: the chunks are megabytes.
import zlib from "node:zlib";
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
import { readPng } from "./read.js";
import { deflate } from "./zlib.js";
import { MAX_METADATA_LENGTH } from "./zlib-stream.js";

const encoder = new TextEncoder();

/** A zlib stream that inflates to `length` zeros */
function zeros(length: number) {
  return deflate(new Uint8Array(length), { level: 9 });
}

/**
 * A zlib stream that inflates to `length` zeros and then has an invalid
 * block, so inflating it throws only after the zeros
 */
function brokenAfter(length: number) {
  const flushed = zlib.deflateSync(new Uint8Array(length), {
    finishFlush: zlib.constants.Z_SYNC_FLUSH,
  });

  // A final block with the reserved block type
  return concat(flushed, new Uint8Array([0b111]));
}

/** A zTXt chunk with the given zlib stream */
function ztxt(keyword: string, data: Uint8Array) {
  // The keyword, a null separator and compression method 0
  return makeChunk("zTXt", concat(encoder.encode(`${keyword}\0\0`), data));
}

/** A compressed iTXt chunk with the given zlib stream */
function itxt(keyword: string, data: Uint8Array) {
  // The keyword, the compression flag and method, and empty language and
  // translated keyword
  return makeChunk(
    "iTXt",
    concat(encoder.encode(`${keyword}\0\x01\0\0\0`), data),
  );
}

/** An iCCP chunk with the given zlib stream */
function iccp(data: Uint8Array) {
  return makeChunk("iCCP", concat(encoder.encode("Profile\0\0"), data));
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

/** Reads a PNG whose metadata may inflate to `limit` bytes */
function read(png: Uint8Array, limit = 1024) {
  return readPng(png, { checkCRC: true, maxMetadataLength: limit });
}

const keywords = (file: { text: { keyword: string }[] }) =>
  file.text.map(({ keyword }) => keyword);

describe("compressed metadata", () => {
  test("text chunks inflate to at most the limit together", () => {
    const file = read(
      pngWith(...[0, 1, 2, 3].map((i) => ztxt(`Comment${i}`, zeros(512)))),
    );

    expect(keywords(file)).toEqual(["Comment0", "Comment1"]);
    expect(file.text.reduce((total, { text }) => total + text.length, 0)).toBe(
      1024,
    );
  });

  test("a chunk can end exactly where the limit does", () => {
    const file = read(
      pngWith(
        ztxt("Comment", zeros(400)),
        ztxt("Description", zeros(624)),
        ztxt("Title", zeros(1)),
      ),
    );

    expect(keywords(file)).toEqual(["Comment", "Description"]);
  });

  test("iTXt chunks count against the limit", () => {
    const file = read(
      pngWith(
        itxt("Comment", zeros(512)),
        itxt("Description", zeros(512)),
        ztxt("Title", zeros(1)),
      ),
    );

    expect(keywords(file)).toEqual(["Comment", "Description"]);
  });

  test("uncompressed text doesn't count against the limit", () => {
    const file = read(
      pngWith(
        makeChunk("tEXt", concat(encoder.encode("Comment\0"), zeros(2048))),
        ztxt("Description", zeros(1024)),
      ),
    );

    expect(keywords(file)).toEqual(["Comment", "Description"]);
  });

  test("iCCP chunks count against the same limit as text", () => {
    const profileFirst = read(
      pngWith(iccp(zeros(1024)), ztxt("Comment", zeros(1))),
    );

    expect(profileFirst.iccProfile?.data.length).toBe(1024);
    expect(profileFirst.text).toEqual([]);

    const textFirst = read(
      pngWith(ztxt("Comment", zeros(512)), iccp(zeros(513))),
    );

    expect(keywords(textFirst)).toEqual(["Comment"]);
    expect(textFirst.iccProfile).toBeUndefined();
  });

  test("a stream that breaks after inflating counts against the limit", () => {
    // Inflating it throws, but only after doing the work
    const text = read(
      pngWith(ztxt("Comment", brokenAfter(512)), ztxt("Description", zeros(1))),
    );

    expect(text.text).toEqual([]);

    const profile = read(
      pngWith(iccp(brokenAfter(512)), ztxt("Description", zeros(1))),
    );

    expect(profile.iccProfile).toBeUndefined();
    expect(profile.text).toEqual([]);
  });

  test("a small broken stream counts only what it could inflate to", () => {
    const file = read(
      pngWith(
        ztxt("Comment", brokenAfter(0)),
        ztxt("Description", zeros(32 * 1024)),
      ),
      64 * 1024,
    );

    expect(keywords(file)).toEqual(["Description"]);
  });

  test("a broken zlib header doesn't count against the limit", () => {
    const file = read(
      pngWith(
        ztxt("Comment", concat(new Uint8Array([0, 0]), zeros(1024))),
        ztxt("Description", zeros(1024)),
      ),
    );

    expect(keywords(file)).toEqual(["Description"]);
  });

  test("the limit is MAX_METADATA_LENGTH by default", () => {
    const { iccProfile, text } = decode(
      pngWith(iccp(zeros(MAX_METADATA_LENGTH)), ztxt("Comment", zeros(1))),
    );

    expect(iccProfile?.data.length).toBe(MAX_METADATA_LENGTH);
    expect(text).toEqual([]);
  });

  test("a chunk over the limit is dropped rather than truncated", () => {
    const { text } = decode(
      pngWith(
        ztxt("Comment", zeros(MAX_METADATA_LENGTH + 1)),
        ztxt("Description", zeros(16)),
      ),
    );

    expect(text).toEqual([]);
  });

  test("a file's own metadata is read as before", () => {
    const { text } = decode(pngWith(ztxt("Comment", zeros(1024))));

    expect(text).toEqual([
      { keyword: "Comment", text: "\0".repeat(1024), compressed: true },
    ]);
  });
});
