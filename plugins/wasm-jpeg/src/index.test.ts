import { describe, expect, test } from "vitest";
import { makeTestImage } from "@jimp/test-utils";
import { createJimp } from "@jimp/core";

import jpeg from "./index.js";

const format = jpeg();
const image = makeTestImage("▴▴▴▴▸▸▸▸", "▴▴▴▴▸▸▸▸", "▾▾▾▾◆◆◆◆", "▾▾▾▾◆◆◆◆");

describe("WASM JPEG", () => {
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

  test("encodes without options", async () => {
    const buffer = await format.encode(image);
    expect((await format.decode(buffer)).width).toBe(image.width);
  });

  describe("maxResolutionInMP", () => {
    /**
     * A JPEG whose frame header claims this size, cut off after it so the
     * codec fails quickly if it gets that far
     */
    async function claiming(width: number, height: number) {
      const data = Buffer.from(await format.encode(image));
      let offset = 2;

      // Skip to the SOF0-2 segment
      while (data[offset + 1]! < 0xc0 || data[offset + 1]! > 0xc2) {
        offset += 2 + data.readUInt16BE(offset + 2);
      }

      data.writeUInt16BE(height, offset + 5);
      data.writeUInt16BE(width, offset + 7);

      return data.subarray(0, offset + 2 + data.readUInt16BE(offset + 2));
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
        "JPEG dimensions 10100x10000 exceed the maximum resolution of 100 megapixels set by maxResolutionInMP",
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
    const Jimp = createJimp({ formats: [jpeg] });

    test("encodes without options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/jpeg"));
      expect(decoded.width).toBe(image.width);
    });

    test("encodes with empty options", async () => {
      const jimp = Jimp.fromBitmap(image);
      const decoded = await Jimp.read(await jimp.getBuffer("image/jpeg", {}));
      expect(decoded.width).toBe(image.width);
    });
  });
});
