import { readFileSync } from "node:fs";
import { expect, test, describe } from "vitest";
import "@jimp/test-utils/image-snapshot";
import { createJimp } from "@jimp/core";
import { getTestImagePath } from "@jimp/test-utils";

import png from "./index.js";

const jimp = createJimp({ formats: [png] });

describe("PNG", () => {
  test("should use png options", async () => {
    // 4 rows of the same 9 pixel gradient from red to blue
    const testImage = jimp.fromBitmap({
      width: 9,
      height: 4,
      data: [
        0xff0000ff, 0xff0080ff, 0xff00ffff, 0xff0080ff, 0xff00ffff, 0x8000ffff,
        0xff00ffff, 0x8000ffff, 0x0000ffff, 0xff0000ff, 0xff0080ff, 0xff00ffff,
        0xff0080ff, 0xff00ffff, 0x8000ffff, 0xff00ffff, 0x8000ffff, 0x0000ffff,
        0xff0000ff, 0xff0080ff, 0xff00ffff, 0xff0080ff, 0xff00ffff, 0x8000ffff,
        0xff00ffff, 0x8000ffff, 0x0000ffff, 0xff0000ff, 0xff0080ff, 0xff00ffff,
        0xff0080ff, 0xff00ffff, 0x8000ffff, 0xff00ffff, 0x8000ffff, 0x0000ffff,
      ],
    });
    const image = await testImage.getBuffer("image/png", {
      deflateStrategy: 0,
      colorType: 0,
    });
    expect(image).toMatchImageSnapshot();
  });

  test("the default maxResolutionInMP limits APNG frames together", async () => {
    // animated.png has 8 frames. Claim a 4000x4000 canvas: one frame is 16
    // megapixels, under the default limit, but all 8 together are 128. The
    // first fcTL must match the canvas or the animation is dropped, and
    // checkCRC is off because patching breaks the chunk CRCs.
    const buffer = Buffer.from(readFileSync(getTestImagePath("animated.png")));
    const firstFrame = buffer.indexOf("fcTL");

    buffer.writeUInt32BE(4000, 16);
    buffer.writeUInt32BE(4000, 20);
    buffer.writeUInt32BE(4000, firstFrame + 8);
    buffer.writeUInt32BE(4000, firstFrame + 12);

    await expect(
      jimp.readFrames(buffer, { "image/png": { checkCRC: false } }),
    ).rejects.toThrow(
      "APNG has 8 frames of 4000x4000, which together exceed the maximum resolution of 100 megapixels",
    );
  });
});
