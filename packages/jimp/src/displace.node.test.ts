import { expect, test, describe } from "vitest";

import "@jimp/test-utils/image-snapshot";

import { Jimp, ResizeStrategy } from "./index.js";

describe("displace", () => {
  test("moves a pattern by the full offset at red 255", async () => {
    // A checkerboard of 1 pixel squares, so a shift of one pixel too few
    // flips the pattern and leaves a visible seam
    const image = new Jimp({ width: 320, height: 48 });
    image.scan((x, y, idx) => {
      const value = (x + y) % 2 ? 0x20 : 0xe0;
      image.bitmap.data[idx] = value;
      image.bitmap.data[idx + 1] = value;
      image.bitmap.data[idx + 2] = value;
      image.bitmap.data[idx + 3] = 255;
    });

    // The middle band is fully displaced. 256 is an even number of
    // squares, so the moved pixels should line up with the rest
    const map = new Jimp({ width: 320, height: 48, color: 0x000000ff });
    map.scan(0, 16, 320, 16, (_x, _y, idx) => {
      map.bitmap.data[idx] = 255;
    });

    image.displace({ map, offset: 256 });

    // Zoom in around x = 256, where the moved pixels start
    image
      .crop({ x: 232, y: 0, w: 48, h: 48 })
      .resize({ w: 384, mode: ResizeStrategy.NEAREST_NEIGHBOR });

    expect(await image.getBuffer("image/png")).toMatchImageSnapshot();
  });
});
