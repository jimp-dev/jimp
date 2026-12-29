import { expect, test, describe } from "vitest";

import "@jimp/test-utils/image-snapshot";
import { getTestImagePath } from "@jimp/test-utils";

import { Jimp } from "./index.js";

/**
 * Build a little endian, uncompressed, single strip grayscale TIFF from 8 bit
 * grays, packing each one into `bitsPerSample` bits with the first pixel in
 * the highest bits and every row starting at a new byte.
 */
function createGrayTiff(
  width: number,
  height: number,
  grays: Uint8Array,
  bitsPerSample: number,
  whiteIsZero: boolean,
) {
  const max = 2 ** bitsPerSample - 1;
  const bytesPerRow = Math.ceil((width * bitsPerSample) / 8);
  const pixels = Buffer.alloc(bytesPerRow * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = Math.round((grays[y * width + x]! * max) / 255);

      if (whiteIsZero) {
        value = max - value;
      }

      const bit = x * bitsPerSample;
      pixels[y * bytesPerRow + (bit >> 3)]! |=
        value << (8 - bitsPerSample - (bit & 7));
    }
  }

  const entries = [
    [256, 4, width],
    [257, 4, height],
    [258, 3, bitsPerSample],
    [259, 3, 1],
    [262, 3, whiteIsZero ? 0 : 1],
    [273, 4, 0], // StripOffsets, filled in below
    [277, 3, 1],
    [278, 4, height],
    [279, 4, pixels.length],
  ];
  const pixelOffset = 8 + 2 + entries.length * 12 + 4;
  const header = Buffer.alloc(pixelOffset);

  header.write("II", 0);
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(8, 4);
  header.writeUInt16LE(entries.length, 8);
  entries.forEach(([tag, type, value], i) => {
    const offset = 10 + i * 12;

    header.writeUInt16LE(tag!, offset);
    header.writeUInt16LE(type!, offset + 2);
    header.writeUInt32LE(1, offset + 4);

    if (type === 3) {
      header.writeUInt16LE(value!, offset + 8);
    } else {
      header.writeUInt32LE(tag === 273 ? pixelOffset : value!, offset + 8);
    }
  });

  return Buffer.concat([header, pixels]);
}

describe("TIFF", () => {
  test("decodes 4 bit BlackIsZero and 2 bit WhiteIsZero grayscale", async () => {
    // An odd width leaves unused bits at the end of every row
    const photo = await Jimp.read(getTestImagePath("cops.jpg"));
    photo.resize({ w: 319 }).greyscale();

    const { width, height, data } = photo.bitmap;
    const grays = new Uint8Array(width * height);

    for (let i = 0; i < grays.length; i++) {
      grays[i] = data[i * 4]!;
    }

    const fourBit = await Jimp.read(
      createGrayTiff(width, height, grays, 4, false),
    );
    const twoBit = await Jimp.read(
      createGrayTiff(width, height, grays, 2, true),
    );

    // Pixels that don't decode stay transparent and show the red background
    const output = new Jimp({
      width: width * 2 + 10,
      height,
      color: 0xff0000ff,
    });
    output.composite(fourBit, 0, 0);
    output.composite(twoBit, width + 10, 0);

    expect(await output.getBuffer("image/png")).toMatchImageSnapshot();
  });
});
