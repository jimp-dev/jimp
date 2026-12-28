import { expect, test, describe } from "vitest";
import { Buffer } from "buffer";
import { createJimp } from "@jimp/core";

import { methods } from "./index.js";

const jimp = createJimp({ plugins: [methods] });

/** A 1 pixel high image from a list of RGBA pixels */
function row(...pixels: number[][]) {
  return jimp.fromBitmap({
    width: pixels.length,
    height: 1,
    data: Buffer.from(pixels.flat()),
  });
}

describe("displace", () => {
  test.each([4, { y: 4 }, { x: 2, y: 2 }, -4])(
    "uses the original pixels when the image is its own map (%j)",
    (offset) => {
      const original = jimp.fromBitmap({
        width: 3,
        height: 3,
        data: Buffer.from([
          255, 128, 10, 255, 0, 0, 20, 128, 128, 255, 30, 64, 64, 0, 40, 255,
          255, 64, 50, 128, 0, 128, 60, 0, 128, 0, 70, 255, 64, 255, 80, 128,
          255, 64, 90, 64,
        ]),
      });
      const expected = original
        .clone()
        .displace({ map: original.clone(), offset });
      const actual = original.clone();

      expect(actual.displace({ map: actual, offset })).toBe(actual);
      expect(actual.bitmap.data).toEqual(expected.bitmap.data);
    },
  );

  test.each([0, 4])(
    "preserves overlapping map views at byte offset %i",
    (byteOffset) => {
      const pixels = Buffer.from([
        255, 128, 10, 255, 0, 0, 20, 128, 128, 255, 30, 64, 64, 0, 40, 255, 255,
        64, 50, 128, 0, 128, 60, 0, 128, 0, 70, 255, 64, 255, 80, 128, 255, 64,
        90, 64,
      ]);
      const image = new jimp({ width: 3, height: 3, data: pixels });
      const map = new jimp({
        width: 2,
        height: 2,
        data: pixels.subarray(byteOffset, byteOffset + 16),
      });
      const expected = image.clone().displace({
        map: map.clone(),
        offset: { x: 2, y: 2 },
      });

      image.displace({ map, offset: { x: 2, y: 2 } });

      expect(image.bitmap.data).toEqual(expected.bitmap.data);
    },
  );

  test("does not change a separate map in the same backing buffer", () => {
    const pixels = Buffer.alloc(48);
    pixels.set([
      255, 128, 10, 255, 0, 0, 20, 128, 128, 255, 30, 64, 64, 0, 40, 255, 255,
      64, 50, 128, 0, 128, 60, 0, 128, 0, 70, 255, 64, 255, 80, 128, 255, 64,
      90, 64,
    ]);
    pixels.set([128, 128, 0, 255], 40);
    const image = new jimp({
      width: 3,
      height: 3,
      data: pixels.subarray(0, 36),
    });
    const map = new jimp({
      width: 1,
      height: 1,
      data: pixels.subarray(40, 44),
    });
    const before = Buffer.from(map.bitmap.data);
    const expected = image.clone().displace({
      map: map.clone(),
      offset: { x: 2, y: 2 },
    });

    image.displace({ map, offset: { x: 2, y: 2 } });

    expect(image.bitmap.data).toEqual(expected.bitmap.data);
    expect(map.bitmap.data).toEqual(before);
  });

  test.each([
    [255, 256, 256],
    [255, -256, -256],
    [128, 1, 1],
    [128, -1, -1],
  ])("moves red %i with offset %i by %i pixels", (red, offset, dx) => {
    const image = new jimp({ width: 515, height: 1 });
    const map = row([red, 0, 0, 255]);

    image.setPixelColor(0x12345678, 257, 0);
    image.displace({ map, offset });

    expect(image.getPixelColor(257 + dx, 0)).toBe(0x12345678);
  });

  test("moves by the full vertical offset at green 255", () => {
    const image = new jimp({ width: 1, height: 259 });
    const map = row([0, 255, 0, 255]);

    image.setPixelColor(0x12345678, 0, 257);
    image.displace({ map, offset: { y: -256 } });

    expect(image.getPixelColor(0, 1)).toBe(0x12345678);
  });

  test("moves alpha along with the color", () => {
    const image = row(
      [255, 0, 0, 255],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    );
    // red 128 rounds to a shift of 2 pixels
    const map = row(...new Array(4).fill([128, 0, 0, 255]));

    image.displace({ map, offset: 4 });

    expect([...image.bitmap.data.subarray(8, 12)]).toEqual([255, 0, 0, 255]);
  });

  test("stretches a map of a different size to fit the image", () => {
    const image = jimp.fromBitmap({
      width: 4,
      height: 4,
      data: Buffer.from(
        new Array(16).fill(0).flatMap((_, i) => [i * 16, 0, 0, 255]),
      ),
    });
    // a 2x2 map: only the top left quarter is displaced, by 1 pixel
    const map = jimp.fromBitmap({
      width: 2,
      height: 2,
      data: Buffer.from(
        [
          [128, 0, 0, 255],
          [0, 0, 0, 255],
          [0, 0, 0, 255],
          [0, 0, 0, 255],
        ].flat(),
      ),
    });
    const red = (img: typeof image) =>
      [...img.bitmap.data].filter((_, i) => i % 4 === 0);

    // prettier-ignore
    expect(red(image.clone().displace({ map, offset: 2 }))).toEqual([
      // in the top half, the pixel at x = 0 moves to x = 1
      0, 0, 32, 48,
      64, 64, 96, 112,
      // the bottom half isn't displaced
      128, 144, 160, 176,
      192, 208, 224, 240,
    ]);
  });

  test("a number only moves pixels along x, whatever the green channel", () => {
    const image = row(
      [255, 0, 0, 255],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    );
    const map = row(...new Array(4).fill([128, 255, 0, 255]));

    expect(
      image.clone().displace({ map, offset: { x: 4 } }).bitmap.data,
    ).toEqual(image.clone().displace({ map, offset: 4 }).bitmap.data);
    expect([
      ...image.displace({ map, offset: 4 }).bitmap.data.subarray(8, 12),
    ]).toEqual([255, 0, 0, 255]);
  });

  test("offset.y moves pixels down by the green channel", () => {
    const image = jimp.fromBitmap({
      width: 1,
      height: 4,
      data: Buffer.from(
        [
          [255, 0, 0, 255],
          [0, 0, 0, 0],
          [0, 0, 0, 0],
          [0, 0, 0, 0],
        ].flat(),
      ),
    });
    // green 128 rounds to a shift of 2 pixels, red is ignored
    const map = jimp.fromBitmap({
      width: 1,
      height: 1,
      data: Buffer.from([255, 128, 0, 255]),
    });

    image.displace({ map, offset: { y: 4 } });

    expect([...image.bitmap.data.subarray(8, 12)]).toEqual([255, 0, 0, 255]);
  });

  test("offset { x, y } moves pixels along both axes", () => {
    const transparent = [0, 0, 0, 0];
    const image = jimp.fromBitmap({
      width: 3,
      height: 3,
      data: Buffer.from(
        [[255, 0, 0, 255], ...new Array(8).fill(transparent)].flat(),
      ),
    });
    const map = jimp.fromBitmap({
      width: 1,
      height: 1,
      data: Buffer.from([128, 128, 0, 255]),
    });

    image.displace({ map, offset: { x: 2, y: 2 } });

    // the red pixel moves from (0, 0) to (1, 1)
    expect([...image.bitmap.data.subarray(16, 20)]).toEqual([255, 0, 0, 255]);
  });
});
