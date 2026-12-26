import { describe, expect, test } from "vitest";

import jpeg from "./index.js";
import { readJpegSize } from "./header.js";

const format = jpeg();
const width = 37;
const height = 21;
const bitmap = { width, height, data: Buffer.alloc(width * height * 4, 0x80) };

describe("readJpegSize", () => {
  test("reads the size from progressive and baseline JPEGs", async () => {
    for (const progressive of [true, false]) {
      const data = await format.encode(bitmap, { progressive });

      expect(readJpegSize(data)).toEqual({ width, height });
    }
  });

  test("skips stray bytes between segments, like libjpeg", async () => {
    const data = await format.encode(bitmap);
    // After the SOI and the APP0 segment
    const app0End = 4 + data.readUInt16BE(4);
    const padded = Buffer.concat([
      data.subarray(0, app0End),
      Buffer.from([0x00, 0x12, 0xff, 0xff]),
      data.subarray(app0End),
    ]);

    expect(readJpegSize(padded)).toEqual({ width, height });
    expect((await format.decode(padded)).width).toBe(width);
  });

  test("returns undefined without a frame header before the scan", () => {
    // SOI, then SOS
    expect(
      readJpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02])),
    ).toBeUndefined();
    expect(readJpegSize(new Uint8Array(40))).toBeUndefined();
  });

  test("returns undefined for a truncated frame header", async () => {
    const data = await format.encode(bitmap);
    let offset = 2;

    while (data[offset + 1]! < 0xc0 || data[offset + 1]! > 0xc2) {
      offset += 2 + data.readUInt16BE(offset + 2);
    }

    expect(readJpegSize(data.subarray(0, offset + 8))).toBeUndefined();
    expect(readJpegSize(data.subarray(0, offset + 9))).toEqual({
      width,
      height,
    });
  });
});
