import { expect, test, describe } from "vitest";
import utif from "utif2";
import { createJimp, ReadFramesOptions } from "@jimp/core";
import { Bitmap } from "@jimp/types";
import { getTestImagePath } from "@jimp/test-utils";

import tiff, { DecodeTiffOptions } from "./index.js";

const jimp = createJimp({ formats: [tiff] });

/** See packages/test-utils/scripts/generate-multi-frame-images.mjs */
const fixture = getTestImagePath("multipage.tiff");

async function decodeFixture(
  options?: ReadFramesOptions & { "image/tiff"?: DecodeTiffOptions }
) {
  const { frames, loop } = await jimp.readFrames(fixture, options);

  return {
    frames: frames.map(({ image, delay }) => ({ bitmap: image.bitmap, delay })),
    loop,
  };
}

/** A bitmap where every byte is different, so pages can't be mixed up */
function createBitmap(width: number, height: number, seed: number): Bitmap {
  const data = Buffer.alloc(width * height * 4);

  for (let i = 0; i < data.length; i++) {
    data[i] = (i * 31 + seed * 17) & 0xff;
  }

  return { data, width, height };
}

/**
 * Set the ExtraSamples of every page of a little endian TIFF, like
 * encodeFrames writes, whose ExtraSamples values are stored inline
 */
function setExtraSamples(data: Buffer, extraSamples: number) {
  const tiff = Buffer.from(data);
  let ifd = tiff.readUInt32LE(4);

  while (ifd !== 0) {
    const count = tiff.readUInt16LE(ifd);

    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;

      if (tiff.readUInt16LE(entry) === 338) {
        tiff.writeUInt16LE(extraSamples, entry + 8);
      }
    }

    ifd = tiff.readUInt32LE(ifd + 2 + count * 12);
  }

  return tiff;
}

describe("TIFF frames", () => {
  test("decodes every page, keeping their sizes", async () => {
    const { frames, loop } = await decodeFixture();

    expect(loop).toBeUndefined();
    expect(
      frames.map(({ bitmap, delay }) => ({
        width: bitmap.width,
        height: bitmap.height,
        data: bitmap.data.toString("hex"),
        delay,
      }))
    ).toEqual([
      // RGBA: red, green, blue and half transparent white
      {
        width: 2,
        height: 2,
        data: "ff0000ff00ff00ff0000ffffffffff80",
        delay: undefined,
      },
      // RGB
      {
        width: 3,
        height: 1,
        data: "0a141eff28323cff46505aff",
        delay: undefined,
      },
      // Greyscale
      { width: 1, height: 2, data: "000000ffc8c8c8ff", delay: undefined },
    ]);
  });

  test("decode returns the first page", async () => {
    const { frames } = await decodeFixture();

    expect((await jimp.read(fixture)).bitmap).toEqual(frames[0]!.bitmap);
  });

  test("maxFrames decodes only the first pages", async () => {
    const { frames } = await decodeFixture({ maxFrames: 2 });

    expect(frames.map(({ bitmap }) => bitmap.width)).toEqual([2, 3]);
  });

  test("un-premultiplies the colors of every page with associated alpha", async () => {
    // Premultiplied colors, which encodeFrames writes as they are
    const pages: Bitmap[] = [
      {
        width: 2,
        height: 1,
        data: Buffer.from([100, 50, 120, 128, 30, 60, 90, 40]),
      },
      {
        width: 1,
        height: 2,
        data: Buffer.from([255, 0, 0, 255, 10, 20, 30, 0]),
      },
      { width: 1, height: 1, data: Buffer.from([1, 0, 1, 2]) },
    ];
    const encoded = setExtraSamples(
      tiff().encodeFrames(pages.map((bitmap) => ({ bitmap }))),
      1
    );

    expect(utif.decode(encoded).map((ifd) => ifd.t338)).toEqual([
      [1],
      [1],
      [1],
    ]);

    const { frames } = await tiff().decodeFrames(encoded);

    expect(frames.map(({ bitmap }) => bitmap.data.toString("hex"))).toEqual([
      "c764ef80bfffff28",
      "ff0000ff00000000",
      "80008002",
    ]);
  });

  test("maxResolutionInMP limits all pages together", async () => {
    // The pages are 4, 3 and 2 pixels
    const maxResolutionInMP = 8 / 1_000_000;

    const options = { "image/tiff": { maxResolutionInMP } };

    await expect(decodeFixture(options)).rejects.toThrow(
      "TIFF pages together exceed the maximum resolution of 0.000008 megapixels"
    );
    expect(
      (await decodeFixture({ ...options, maxFrames: 2 })).frames
    ).toHaveLength(2);
  });
});

describe("TIFF encodeFrames", () => {
  test("round trips pages of different sizes exactly", async () => {
    const pages = [
      createBitmap(3, 2, 1),
      createBitmap(1, 1, 2),
      createBitmap(5, 4, 3),
    ];
    const encoded = tiff().encodeFrames(pages.map((bitmap) => ({ bitmap })));
    const { frames } = await tiff().decodeFrames(encoded);

    expect(frames.map(({ bitmap }) => bitmap)).toEqual(pages);
  });

  // The colors are straight, so they must not be un-premultiplied when
  // they're read back
  test("round trips the colors of partly transparent pixels exactly", async () => {
    const pages: Bitmap[] = [
      {
        width: 2,
        height: 1,
        data: Buffer.from([0x33, 0x66, 0x99, 0x80, 0xc8, 0x64, 0x20, 0x01]),
      },
      {
        width: 1,
        height: 2,
        data: Buffer.from([0x12, 0x34, 0x56, 0x00, 0xff, 0xfe, 0xfd, 0x80]),
      },
    ];
    const encoded = tiff().encodeFrames(pages.map((bitmap) => ({ bitmap })));
    const { frames } = await tiff().decodeFrames(encoded);

    expect(frames.map(({ bitmap }) => bitmap)).toEqual(pages);
  });

  test("writes standard page tags", () => {
    const encoded = tiff().encodeFrames([
      { bitmap: createBitmap(2, 1, 1) },
      { bitmap: createBitmap(1, 2, 2) },
    ]);
    const ifds = utif.decode(encoded);

    expect(ifds).toHaveLength(2);
    expect(ifds.map((ifd) => [ifd.t254, ifd.t297, ifd.t338])).toEqual([
      [[2], [0, 2], [2]],
      [[2], [1, 2], [2]],
    ]);
  });

  test("writes more pages than utif2's encoder can", async () => {
    const pages = Array.from({ length: 150 }, (_, i) => ({
      bitmap: createBitmap(1, 1, i),
    }));
    const { frames } = await tiff().decodeFrames(tiff().encodeFrames(pages));

    expect(frames.map(({ bitmap }) => bitmap)).toEqual(
      pages.map(({ bitmap }) => bitmap)
    );
  });

  test("throws for no pages", () => {
    expect(() => tiff().encodeFrames([])).toThrow(
      "Can't encode a TIFF without pages"
    );
  });

  test("throws for an empty page", () => {
    expect(() =>
      tiff().encodeFrames([
        { bitmap: { data: Buffer.alloc(0), width: 0, height: 3 } },
      ])
    ).toThrow("Invalid TIFF dimensions 0x3");
  });
});
