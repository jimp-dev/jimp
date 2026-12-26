import { expect, test, describe } from "vitest";

import { makeTestImage } from "@jimp/test-utils";
import { createJimp } from "@jimp/core";

import { methods } from "./index.js";

const Jimp = createJimp({ plugins: [methods] });

describe("Fisheye", () => {
  test("should create fisheye lens to image", () => {
    const img = Jimp.fromBitmap(
      makeTestImage(
        "0000000000",
        "0001221000",
        "0022222200",
        "0122112210",
        "0221001220",
        "0221001220",
        "0122112210",
        "0022222200",
        "0001221000",
        "0000000000",
      ),
    );

    expect(img.fisheye()).toMatchSnapshot();
  });

  test("should create fisheye lens to image with radius", async () => {
    const imgNormal = Jimp.fromBitmap(
      makeTestImage(
        "0000000000",
        "0000000000",
        "0000000000",
        "0000000000",
        "0001111000",
        "0001111000",
        "0000000000",
        "0000000000",
        "0000000000",
        "0000000000",
      ),
    );

    expect(imgNormal.fisheye({ radius: 1.8 })).toMatchSnapshot();
  });

  test.each([
    ["even", 10],
    ["odd", 9],
  ])("should be centered on images with an %s size", (_, size) => {
    const img = new Jimp({ width: size, height: size });
    const last = size - 1;

    // A symmetric image, with a different color at each distance from the edges
    img.scan((x, y, idx) => {
      img.bitmap.data[idx] = Math.min(x, last - x) * 50;
      img.bitmap.data[idx + 1] = Math.min(y, last - y) * 50;
      img.bitmap.data[idx + 3] = 255;
    });

    img.fisheye();

    img.scan((x, y) => {
      const color = img.getPixelColor(x, y);

      expect(img.getPixelColor(last - x, y)).toBe(color);
      expect(img.getPixelColor(x, last - y)).toBe(color);
    });
  });
});
