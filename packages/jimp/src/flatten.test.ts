import { describe, expect, test } from "vitest";

import { Jimp } from "./index.js";

const alphas = [255, 204, 153, 102, 51, 0];

/** 8 by 8 blocks of one colour, so JPEG compression keeps them exact */
function blocks(color: number) {
  const image = Jimp.fromBitmap({
    width: alphas.length * 8,
    height: 8,
    data: new Uint8Array(alphas.length * 8 * 8 * 4),
  });

  image.scan((x, y) => {
    const alpha = alphas[Math.floor(x / 8)]!;
    image.setPixelColor(((color << 8) | alpha) >>> 0, x, y);
  });

  return image;
}

function blockColors(image: { getPixelColor(x: number, y: number): number }) {
  return alphas.map((_, i) => image.getPixelColor(i * 8 + 4, 4));
}

describe.each(["image/jpeg", "image/bmp", "image/x-ms-bmp"] as const)(
  "writing transparent pixels to %s",
  (mime) => {
    async function write(image: ReturnType<typeof blocks>) {
      return blockColors(await Jimp.read(await image.getBuffer(mime)));
    }

    test("fades to black with the default background", async () => {
      expect(await write(blocks(0xffffff))).toEqual([
        0xffffffff, 0xccccccff, 0x999999ff, 0x666666ff, 0x333333ff, 0x000000ff,
      ]);
    });

    test("fades to an opaque background", async () => {
      const image = blocks(0x000000);
      image.background = 0xffffffff;

      expect(await write(image)).toEqual([
        0x000000ff, 0x333333ff, 0x666666ff, 0x999999ff, 0xccccccff, 0xffffffff,
      ]);
    });

    test("draws a partly transparent background over black", async () => {
      const image = blocks(0x000000);
      image.background = 0xffffff80;

      expect(await write(image)).toEqual([
        0x000000ff, 0x1a1a1aff, 0x333333ff, 0x4d4d4dff, 0x666666ff, 0x808080ff,
      ]);
    });

    test("accepts a CSS color as the background", async () => {
      const image = blocks(0x000000);
      // The type is a number, but strings work for JavaScript users
      (image as { background: unknown }).background = "white";

      expect((await write(image)).at(-1)).toBe(0xffffffff);
    });

    test("doesn't change the image", async () => {
      const image = blocks(0xffffff);
      const before = Buffer.from(image.bitmap.data);

      await write(image);

      expect(image.bitmap.data.equals(before)).toBe(true);
    });
  },
);

test("TIFF and GIF keep their transparency", async () => {
  const image = blocks(0xffffff);
  const tiff = await Jimp.read(await image.getBuffer("image/tiff"));
  const gif = await Jimp.read(await image.getBuffer("image/gif"));

  expect(blockColors(tiff).map((color) => color & 0xff)).toEqual(alphas);
  expect(blockColors(gif).at(-1)! & 0xff).toBe(0);
});
