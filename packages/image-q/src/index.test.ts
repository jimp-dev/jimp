import * as upstream from "image-q";
import { describe, expect, test } from "vitest";

import * as fork from "./index.js";
import type {
  ColorDistanceFormula,
  ImageQuantization,
  PaletteQuantization,
} from "./index.js";

const WIDTH = 24;
const HEIGHT = 16;

/** A gradient with some noise and transparency, as RGBA bytes */
function pixels() {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  let seed = 1;

  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % WIDTH;
    const y = Math.floor(i / 4 / WIDTH);

    seed = (seed * 48271) % 0x7fffffff;
    data[i] = (x * 255) / WIDTH;
    data[i + 1] = (y * 255) / HEIGHT;
    data[i + 2] = seed & 0xff;
    data[i + 3] = x < 4 ? y * 16 : 255;
  }

  return data;
}

function quantize(
  { applyPaletteSync, buildPaletteSync, utils }: typeof fork,
  colorDistanceFormula: ColorDistanceFormula,
  paletteQuantization: PaletteQuantization,
  imageQuantization: ImageQuantization,
) {
  const points = utils.PointContainer.fromUint8Array(pixels(), WIDTH, HEIGHT);
  const palette = buildPaletteSync([points], {
    colors: 12,
    colorDistanceFormula,
    paletteQuantization,
  });

  return applyPaletteSync(points, palette, {
    colorDistanceFormula,
    imageQuantization,
  }).toUint8Array();
}

const distances: ColorDistanceFormula[] = [
  "cie94-textiles",
  "cie94-graphic-arts",
  "ciede2000",
  "color-metric",
  "euclidean",
  "euclidean-bt709-noalpha",
  "euclidean-bt709",
  "manhattan",
  "manhattan-bt709",
  "manhattan-nommyde",
  "pngquant",
];
const palettes: PaletteQuantization[] = [
  "neuquant",
  "neuquant-float",
  "rgbquant",
  "wuquant",
];
const images: ImageQuantization[] = [
  "nearest",
  "riemersma",
  "floyd-steinberg",
  "false-floyd-steinberg",
  "stucki",
  "atkinson",
  "jarvis",
  "burkes",
  "sierra",
  "two-sierra",
  "sierra-lite",
];

describe("PointContainer", () => {
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 128]);

  test.each([0, 1, 4])(
    "only reads the RGBA view at byte offset %i",
    (offset) => {
      const bytes = new Uint8Array(16).fill(0xaa);
      const view = bytes.subarray(offset, offset + rgba.length);
      view.set(rgba);

      for (const input of [
        view,
        new Uint8ClampedArray(bytes.buffer, offset, 8),
      ]) {
        const points = fork.utils.PointContainer.fromUint8Array(input, 2, 1);

        expect(points.toUint8Array()).toEqual(rgba);
      }
    },
  );

  test("rejects an incomplete RGBA pixel", () => {
    expect(() =>
      fork.utils.PointContainer.fromUint8Array(new Uint8Array(5), 1, 1),
    ).toThrow(RangeError);
  });

  test("reads a Buffer starting between 32-bit boundaries", () => {
    const view = Buffer.alloc(10, 0xaa).subarray(1, 9);
    view.set(rgba);

    const points = fork.utils.PointContainer.fromBuffer(view, 2, 1);

    expect(points.toUint8Array()).toEqual(rgba);
  });
});

describe("gives the same pixels as image-q", () => {
  const compare = (
    ...options: [ColorDistanceFormula, PaletteQuantization, ImageQuantization]
  ) =>
    expect(quantize(fork, ...options)).toEqual(
      quantize(upstream as unknown as typeof fork, ...options),
    );

  test.each(distances)("%s distance", (distance) =>
    compare(distance, "wuquant", "nearest"),
  );

  test.each(palettes)("%s palette", (palette) =>
    compare("euclidean-bt709", palette, "nearest"),
  );

  test.each(images)("%s dithering", (image) =>
    compare("euclidean-bt709", "wuquant", image),
  );
});
