import { describe, expect, test } from "vitest";
import { makeTestImage } from "@jimp/test-utils";
import { createJimp } from "@jimp/core";

import png from "./index.js";

const format = png();
const image = makeTestImage("▴▴▴▴▸▸▸▸", "▴▴▴▴▸▸▸▸", "▾▾▾▾◆◆◆◆", "▾▾▾▾◆◆◆◆");

describe("WASM PNG", () => {
  test("rejects options it doesn't support", async () => {
    await expect(
      // @ts-expect-error the codec doesn't use the colour space
      format.encode(image, { colorSpace: "srgb" }),
    ).rejects.toThrow();
  });

  test("round-trips an image", async () => {
    // Run two of each at once so both race to initialize the codec
    const [buffer] = await Promise.all([
      format.encode(image),
      format.encode(image),
    ]);
    const [decoded] = await Promise.all([
      format.decode(buffer),
      format.decode(buffer),
    ]);

    expect(decoded.width).toBe(image.width);
    expect(decoded.height).toBe(image.height);
    expect(decoded.data.length).toBe(image.width * image.height * 4);
  });

  test("optimizes the encoded image", async () => {
    const buffer = await format.encode(image, { optimize: {} });
    expect((await format.decode(buffer)).width).toBe(image.width);
  });

  test("maxResolutionInMP rejects larger images before decoding", async () => {
    const buffer = await format.encode(image);
    const limit = (image.width * image.height - 1) / 1_000_000;

    await expect(
      format.decode(buffer, { maxResolutionInMP: limit }),
    ).rejects.toThrow(
      `PNG dimensions ${image.width}x${image.height} exceed the maximum resolution of ${limit} megapixels`,
    );

    const decoded = await format.decode(buffer, {
      maxResolutionInMP: (image.width * image.height) / 1_000_000,
    });
    expect(decoded.width).toBe(image.width);
  });

  describe("maxResolutionInMP", () => {
    /**
     * A PNG whose header claims this size. Its CRC no longer matches, so the
     * codec fails quickly if it gets that far.
     */
    async function claiming(width: number, height: number) {
      const data = Buffer.from(await format.encode(image));

      data.writeUInt32BE(width, 16);
      data.writeUInt32BE(height, 20);

      return data;
    }

    /**
     * The header passes the size check, whether or not the codec then decodes
     * the patched file
     */
    async function expectPastSizeCheck(decoding: Promise<unknown>) {
      const error = await decoding.then(
        () => undefined,
        (error: Error) => error,
      );

      expect(error?.message ?? "").not.toMatch(/maximum resolution/);
    }

    test("rejects images over 100 megapixels by default", async () => {
      await expect(format.decode(await claiming(10100, 10000))).rejects.toThrow(
        "PNG dimensions 10100x10000 exceed the maximum resolution of 100 megapixels set by maxResolutionInMP",
      );
    });

    test("allows images of exactly 100 megapixels by default", async () => {
      await expectPastSizeCheck(format.decode(await claiming(10000, 10000)));
    });

    test("a higher limit or Infinity allows larger images", async () => {
      const data = await claiming(10100, 10000);

      await expectPastSizeCheck(
        format.decode(data, { maxResolutionInMP: 101 }),
      );
      await expectPastSizeCheck(
        format.decode(data, { maxResolutionInMP: Infinity }),
      );
    });
  });

  describe("getBuffer", () => {
    const Jimp = createJimp({ formats: [png] });

    test("encodes without options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/png"));
      expect(decoded.width).toBe(image.width);
    });

    test("encodes with empty options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/png", {}));
      expect(decoded.width).toBe(image.width);
    });
  });
});
