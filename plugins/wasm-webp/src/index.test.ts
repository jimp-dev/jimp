import { describe, expect, test } from "vitest";
import { makeTestImage } from "@jimp/test-utils";
import { createJimp } from "@jimp/core";

import webp from "./index.js";

const format = webp();
const image = makeTestImage("▴▴▴▴▸▸▸▸", "▴▴▴▴▸▸▸▸", "▾▾▾▾◆◆◆◆", "▾▾▾▾◆◆◆◆");

describe("WASM WebP", () => {
  test("rejects options it doesn't support", async () => {
    await expect(
      // @ts-expect-error the codec doesn't use the colour space
      format.encode(image, { colorSpace: "srgb" }),
    ).rejects.toThrow();
    await expect(
      // @ts-expect-error libwebp ignores threadLevel
      format.encode(image, { threadLevel: 1 }),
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

  test("maxResolutionInMP rejects larger images before decoding", async () => {
    const buffer = await format.encode(image);
    const limit = (image.width * image.height - 1) / 1_000_000;

    await expect(
      format.decode(buffer, { maxResolutionInMP: limit }),
    ).rejects.toThrow(
      `WebP dimensions ${image.width}x${image.height} exceed the maximum resolution of ${limit} megapixels`,
    );

    const decoded = await format.decode(buffer, {
      maxResolutionInMP: (image.width * image.height) / 1_000_000,
    });
    expect(decoded.width).toBe(image.width);
  });

  describe("maxResolutionInMP", () => {
    /**
     * An extended WebP (with alpha) whose canvas claims this size. It no
     * longer matches the frame, so the codec fails quickly if it gets that
     * far.
     */
    async function claiming(width: number, height: number) {
      const data = Buffer.from(
        await format.encode({
          ...image,
          data: Buffer.alloc(image.data.length, 0x80),
        }),
      );

      expect(data.toString("latin1", 12, 16)).toBe("VP8X");
      data.writeUIntLE(width - 1, 24, 3);
      data.writeUIntLE(height - 1, 27, 3);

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
        "WebP dimensions 10100x10000 exceed the maximum resolution of 100 megapixels set by maxResolutionInMP",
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
    const Jimp = createJimp({ formats: [webp] });

    test("encodes without options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/webp"));
      expect(decoded.width).toBe(image.width);
    });

    test("encodes with empty options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/webp", {}));
      expect(decoded.width).toBe(image.width);
    });
  });
});
