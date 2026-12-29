import { expect, test, describe } from "vitest";

import "@jimp/test-utils/image-snapshot";
import { getTestImagePath } from "@jimp/test-utils";

import { Jimp } from "./index.js";

/**
 * Build a big endian, uncompressed, single strip TIFF of 32 bit float
 * samples, gray (1 sample per pixel) or RGB (3 samples per pixel).
 */
function createFloatTiff(
  width: number,
  height: number,
  samples: number[],
  samplesPerPixel: 1 | 3,
) {
  const pixels = Buffer.alloc(samples.length * 4);

  samples.forEach((sample, i) => pixels.writeFloatBE(sample, i * 4));

  const entries = [
    [256, 4, width],
    [257, 4, height],
    [258, 3, 32],
    [259, 3, 1],
    [262, 3, samplesPerPixel === 1 ? 1 : 2],
    [273, 4, 0], // StripOffsets, filled in below
    [277, 3, samplesPerPixel],
    [278, 4, height],
    [279, 4, pixels.length],
    [339, 3, 3], // SampleFormat: float
  ];
  const pixelOffset = 8 + 2 + entries.length * 12 + 4;
  const header = Buffer.alloc(pixelOffset);

  header.write("MM", 0);
  header.writeUInt16BE(42, 2);
  header.writeUInt32BE(8, 4);
  header.writeUInt16BE(entries.length, 8);
  entries.forEach(([tag, type, value], i) => {
    const offset = 10 + i * 12;

    header.writeUInt16BE(tag!, offset);
    header.writeUInt16BE(type!, offset + 2);
    header.writeUInt32BE(1, offset + 4);

    if (type === 3) {
      header.writeUInt16BE(value!, offset + 8);
    } else {
      header.writeUInt32BE(tag === 273 ? pixelOffset : value!, offset + 8);
    }
  });

  return Buffer.concat([header, pixels]);
}

/** sRGB to linear light, which utif2 undoes for float RGB but not for gray */
function toLinear(value: number) {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

describe("TIFF", () => {
  test("decodes big endian 32 bit float gray and RGB", async () => {
    const photo = await Jimp.read(getTestImagePath("cops.jpg"));
    photo.resize({ w: 200 });

    const { width, height, data } = photo.bitmap;
    const grays: number[] = [];
    const rgb: number[] = [];

    for (let i = 0; i < width * height; i++) {
      const [r, g, b] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];

      grays.push((0.299 * r + 0.587 * g + 0.114 * b) / 255);
      rgb.push(toLinear(r), toLinear(g), toLinear(b));
    }

    const gray = await Jimp.read(createFloatTiff(width, height, grays, 1));
    const color = await Jimp.read(createFloatTiff(width, height, rgb, 3));

    // Gray on the left, RGB on the right, on a red background
    const output = new Jimp({
      width: width * 2 + 10,
      height,
      color: 0xff0000ff,
    });
    output.composite(gray, 0, 0);
    output.composite(color, width + 10, 0);

    expect(await output.getBuffer("image/png")).toMatchImageSnapshot();
  });
});
