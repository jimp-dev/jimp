import { expect, test, describe } from "vitest";
import png from "@jimp/js-png";
import { createJimp } from "@jimp/core";
import "@jimp/test-utils/image-snapshot";

import { methods } from "./index.js";

const jimp = createJimp({ formats: [png], plugins: [methods] });

const WIDTH = 256;
const BAND = 16;

/** A 256x1 image whose pixel at x is (x, x, x, 255), or (0, 0, 0, x) for alpha */
function ramp(alpha = false) {
  const image = new jimp({ width: WIDTH, height: 1, color: 0x000000ff });

  for (let x = 0; x < WIDTH; x++) {
    const idx = x * 4;

    if (alpha) {
      image.bitmap.data[idx + 3] = x;
    } else {
      image.bitmap.data[idx] = x;
      image.bitmap.data[idx + 1] = x;
      image.bitmap.data[idx + 2] = x;
    }
  }

  return image;
}

function sepiaExact(r: number, g: number, b: number) {
  return [
    Math.round(Math.min(255, r * 0.393 + g * 0.769 + b * 0.189)),
    Math.round(Math.min(255, r * 0.349 + g * 0.686 + b * 0.168)),
    Math.round(Math.min(255, r * 0.272 + g * 0.534 + b * 0.131)),
  ];
}

describe("Rounding", () => {
  /**
   * How to read the image. It has four bands, each 16px tall, and x is the
   * input value (0 to 255, left to right):
   *
   * 1. `brightness(0.29)` on a gray ramp
   * 2. `opacity(0.7)` on an alpha ramp
   * 3. `sepia()` on a gray ramp
   *
   *    Each of these is an error map against the exactly rounded result:
   *    white means the channel is right, black means it is 1 too low
   *    (truncated), red means it is 1 too high. Correct output is a solid
   *    white band, except for alpha 1 in band 2: a factor below 1 always
   *    lowers the value, so it becomes 0 instead of 1.
   *
   * 4. `fade(0.1)` applied 50 times to an alpha ramp. The remaining alpha is
   *    multiplied by 10 and drawn as gray, so alpha 0 is black and alpha 5 is
   *    gray 50. Correct output is a solid black band. Rounding alone would
   *    stop at alpha 5.
   */
  test("brightness, opacity, sepia and repeated fade", async () => {
    const output = new jimp({
      width: WIDTH,
      height: BAND * 4,
      color: 0x000000ff,
    });

    const brightness = ramp().brightness(0.29).bitmap.data;
    const opacity = ramp(true).opacity(0.7).bitmap.data;
    const sepia = ramp().sepia().bitmap.data;
    const faded = ramp(true);

    for (let i = 0; i < 50; i++) {
      faded.fade(0.1);
    }

    const errorColor = (actual: number[], expected: number[]) => {
      const errors = actual.map((v, i) => v - expected[i]!);

      if (errors.some((e) => e > 0)) {
        return [255, 0, 0];
      }

      if (errors.some((e) => e < 0)) {
        return [0, 0, 0];
      }

      return [255, 255, 255];
    };

    for (let x = 0; x < WIDTH; x++) {
      const idx = x * 4;
      const sepiaExpected = sepiaExact(x, x, x);
      const rows = [
        errorColor(
          [brightness[idx]!, brightness[idx + 1]!, brightness[idx + 2]!],
          [Math.round(x * 0.29), Math.round(x * 0.29), Math.round(x * 0.29)],
        ),
        errorColor([opacity[idx + 3]!], [Math.round(x * 0.7)]),
        errorColor(
          [sepia[idx]!, sepia[idx + 1]!, sepia[idx + 2]!],
          sepiaExpected,
        ),
        Array(3).fill(Math.min(255, faded.bitmap.data[idx + 3]! * 10)),
      ];

      rows.forEach((color, band) => {
        for (let y = band * BAND; y < (band + 1) * BAND; y++) {
          const o = (y * WIDTH + x) * 4;

          output.bitmap.data[o] = color[0]!;
          output.bitmap.data[o + 1] = color[1]!;
          output.bitmap.data[o + 2] = color[2]!;
          output.bitmap.data[o + 3] = 255;
        }
      });
    }

    expect(await output.getBuffer("image/png")).toMatchImageSnapshot();
  });
});
