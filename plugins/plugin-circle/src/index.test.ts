import { expect, test, describe } from "vitest";

import { makeTestImage } from "@jimp/test-utils";
import { createJimp } from "@jimp/core";

import { methods } from "./index.js";

const Jimp = createJimp({ plugins: [methods] });

describe("Circle", () => {
  test("makes a circle based on image height and width", () => {
    const imgSrc = Jimp.fromBitmap(
      makeTestImage(
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
      ),
    );

    expect(imgSrc.circle()).toMatchSnapshot();
  });

  test("makes a circle using provided radius", () => {
    const imgSrc = Jimp.fromBitmap(
      makeTestImage(
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
      ),
    );

    expect(imgSrc.circle({ radius: 3 })).toMatchSnapshot();
  });

  test("should ", () => {
    const imgSrc = Jimp.fromBitmap(
      makeTestImage(
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
        "▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦▦",
      ),
    );

    expect(imgSrc.circle({ radius: 5, x: 5, y: 5 })).toMatchSnapshot();
  });

  test("a radius of 0 makes the whole image transparent", () => {
    const imgSrc = Jimp.fromBitmap(makeTestImage("▦▦▦▦", "▦▦▦▦", "▦▦▦▦"));
    const { data } = imgSrc.circle({ radius: 0 }).bitmap;

    expect(data.filter((_, i) => i % 4 === 3).every((a) => a === 0)).toBe(true);
  });

  test("scales the existing alpha at the antialiased edge", () => {
    const alphaAt = (image: InstanceType<typeof Jimp>, x: number, y: number) =>
      image.bitmap.data[image.getPixelIndex(x, y) + 3];

    const transparent = new Jimp({
      width: 10,
      height: 10,
      color: 0xff000000,
    }).circle({ radius: 4, x: 5, y: 5 });
    const halfTransparent = new Jimp({
      width: 10,
      height: 10,
      color: 0xff000080,
    }).circle({ radius: 4, x: 5, y: 5 });

    // (2, 2) is in the antialiased band, (5, 5) is inside the circle
    expect(alphaAt(transparent, 2, 2)).toBe(0);
    expect(alphaAt(halfTransparent, 2, 2)).toBe(59);
    expect(alphaAt(halfTransparent, 5, 5)).toBe(128);
  });

  test.each([
    { width: 8, height: 8, options: {} },
    { width: 9, height: 6, options: {} },
    { width: 10, height: 10, options: { x: 5, y: 5, radius: 3 } },
  ])(
    "is centered in a $width x $height image with options $options",
    ({ width, height, options }) => {
      const image = new Jimp({ width, height, color: 0xff0000ff });
      const { data } = image.circle(options).bitmap;
      const alpha = [...data].filter((_, i) => i % 4 === 3);

      expect(alpha).toContain(255);
      // Turning the image by 180 degrees reverses the order of its pixels
      expect(alpha).toEqual([...alpha].reverse());
    },
  );
});
