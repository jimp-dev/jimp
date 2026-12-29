import { describe, expect, test } from "vitest";
import png from "@jimp/js-png";
import { createJimp } from "@jimp/core";
import "@jimp/test-utils/image-snapshot";

import { methods } from "./index.js";

const jimp = createJimp({ formats: [png], plugins: [methods] });

/**
 * Scale the image up by a whole `factor` with nearest-neighbor sampling and
 * blend it over an opaque white background, so each pixel shows as a square
 */
function zoomOnWhite(image: InstanceType<typeof jimp>, factor: number) {
  const { width, height, data } = image.bitmap;
  const output = new jimp({
    width: width * factor,
    height: height * factor,
    color: 0xffffffff,
  });

  output.scan((x, y, idx) => {
    const source = image.getPixelIndex(
      Math.floor(x / factor),
      Math.floor(y / factor),
    );
    const alpha = data[source + 3]! / 255;

    for (let channel = 0; channel < 3; channel++) {
      output.bitmap.data[idx + channel] = Math.round(
        data[source + channel]! * alpha + 255 * (1 - alpha),
      );
    }
  });

  return output;
}

describe("Pixelate", () => {
  test("doesn't mix transparent black into the edges of a shape", async () => {
    // An orange disc with hard edges on fully transparent black
    const image = new jimp({ width: 64, height: 64, color: 0x00000000 });

    image.scan((x, y, idx) => {
      if ((x - 31.5) ** 2 + (y - 31.5) ** 2 < 26 ** 2) {
        image.bitmap.data.writeUInt32BE(0xff8c1aff, idx);
      }
    });

    image.pixelate(4);

    expect(
      await zoomOnWhite(image, 8).getBuffer("image/png"),
    ).toMatchImageSnapshot();
  });
});
