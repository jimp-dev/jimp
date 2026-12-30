import { expect, test, describe } from "vitest";

import "@jimp/test-utils/image-snapshot";
import { getTestImagePath } from "@jimp/test-utils";

import { Jimp } from "./index.js";

describe("TIFF", () => {
  test("decodes a tiled CMYK TIFF with JPEG compression", async () => {
    // cops.jpg resized to 200x133 and saved with libvips as CMYK, JPEG
    // compressed 64x64 tiles with shared JPEGTables, so the last column and
    // row of tiles are cut off
    const image = await Jimp.read(getTestImagePath("cmyk-jpeg-tiles.tiff"));

    expect(image.width).toBe(200);
    expect(image.height).toBe(133);
    expect(await image.getBuffer("image/png")).toMatchImageSnapshot();
  });
});
