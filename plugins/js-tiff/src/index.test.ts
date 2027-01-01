import { expect, test, describe } from "vitest";
import { createJimp } from "@jimp/core";
import { getTestImagePath } from "@jimp/test-utils";
import utif from "utif2";

import tiff from "./index.js";

const jimp = createJimp({ formats: [tiff] });

type Entry = [tag: number, type: number, count: number, value: number];

const SHORT = 3;
const LONG = 4;
const RATIONAL = 5;
const UNDEFINED = 7;

/**
 * Build a TIFF with one IFD at offset 8, little endian unless `bigEndian` is
 * set. Entry values are written inline, and `pixels` is placed straight after
 * the IFD.
 */
function createTiff(
  getEntries: (pixelOffset: number) => Entry[],
  {
    pixels = [],
    nextIfd = 0,
    bigEndian = false,
  }: { pixels?: number[]; nextIfd?: number; bigEndian?: boolean } = {}
) {
  const count = getEntries(0).length;
  const pixelOffset = 8 + 2 + count * 12 + 4;
  const entries = getEntries(pixelOffset);
  const buffer = Buffer.alloc(pixelOffset + pixels.length);
  const view = new DataView(buffer.buffer, buffer.byteOffset);
  const littleEndian = !bigEndian;

  buffer.write(bigEndian ? "MM" : "II", 0);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, count, littleEndian);
  entries.forEach(([tag, type, valueCount, value], i) => {
    const offset = 10 + i * 12;
    view.setUint16(offset, tag, littleEndian);
    view.setUint16(offset + 2, type, littleEndian);
    view.setUint32(offset + 4, valueCount, littleEndian);

    // A single SHORT sits in the first 2 bytes of the value field
    if (type === SHORT && valueCount === 1) {
      view.setUint16(offset + 8, value, littleEndian);
    } else {
      view.setUint32(offset + 8, value, littleEndian);
    }
  });
  view.setUint32(pixelOffset - 4, nextIfd, littleEndian);
  buffer.set(pixels, pixelOffset);

  return buffer;
}

/**
 * Compress bytes with TIFF's LZW. Every byte is written as a literal 9 bit
 * code, which stays valid while the decoder's table fits 9 bit codes, so this
 * only handles short inputs.
 */
function lzwCompress(bytes: number[]) {
  if (bytes.length > 250) {
    throw new Error("lzwCompress only handles up to 250 bytes");
  }

  // ClearCode, the bytes, then EndOfInformation
  const codes = [256, ...bytes, 257];
  const out = Buffer.alloc(Math.ceil((codes.length * 9) / 8));

  codes.forEach((code, i) => {
    for (let bit = 0; bit < 9; bit++) {
      if (code & (0x100 >> bit)) {
        const position = i * 9 + bit;
        out[position >> 3]! |= 0x80 >> (position & 7);
      }
    }
  });

  return [...out];
}

/**
 * Build an RGB TIFF, with an alpha sample of the given ExtraSamples type if
 * `alpha` is set. `pixels` holds the stored, possibly compressed, data. 16 bit
 * samples are little endian unless `bigEndian` is set.
 */
function createRgbTiff({
  width,
  height,
  pixels = [],
  bitsPerSample = 8,
  compression = 1,
  alpha,
  samplesPerPixel = alpha === undefined ? 3 : 4,
  extra = [],
  bigEndian = false,
}: {
  width: number;
  height: number;
  pixels?: number[];
  bitsPerSample?: number;
  compression?: number;
  alpha?: number;
  samplesPerPixel?: number;
  extra?: Entry[];
  bigEndian?: boolean;
}) {
  return createTiff(
    (pixelOffset) => [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, 1, bitsPerSample],
      [259, SHORT, 1, compression],
      [262, SHORT, 1, 2],
      [273, LONG, 1, pixelOffset],
      [277, SHORT, 1, samplesPerPixel],
      [278, LONG, 1, height],
      [279, LONG, 1, pixels.length],
      ...(alpha === undefined ? [] : ([[338, SHORT, 1, alpha]] as Entry[])),
      ...extra,
    ],
    { pixels, bigEndian }
  );
}

/**
 * Build an uncompressed CMYK TIFF, with alpha of the given ExtraSamples type
 * (unassociated by default) if there are 5 samples. 16 bit samples are little
 * endian.
 */
function createCmykTiff({
  width,
  height,
  pixels,
  bitsPerSample = 8,
  samplesPerPixel = 4,
  alpha = 2,
}: {
  width: number;
  height: number;
  pixels: number[];
  bitsPerSample?: number;
  samplesPerPixel?: number;
  alpha?: number;
}) {
  return createTiff(
    (pixelOffset) => [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, 1, bitsPerSample],
      [259, SHORT, 1, 1],
      [262, SHORT, 1, 5],
      [273, LONG, 1, pixelOffset],
      [277, SHORT, 1, samplesPerPixel],
      [278, LONG, 1, height],
      [279, LONG, 1, pixels.length],
      ...(samplesPerPixel > 4 ? ([[338, SHORT, 1, alpha]] as Entry[]) : []),
    ],
    { pixels }
  );
}

/**
 * Build a TIFF with PlanarConfiguration 2, where each strip or tile holds one
 * sample of its pixels. `chunks` are the strips or tiles of the first sample,
 * then those of the second and so on. There have to be at least 2.
 */
function createPlanarTiff({
  width,
  height,
  chunks,
  samplesPerPixel,
  bitsPerSample = 8,
  compression = 1,
  photometric = 2,
  planarConfiguration = 2,
  extraSample,
  extra = [],
  rowsPerStrip = height,
  tileSize,
  bigEndian = false,
}: {
  width: number;
  height: number;
  chunks: number[][];
  samplesPerPixel: number;
  bitsPerSample?: number;
  compression?: number;
  photometric?: number;
  planarConfiguration?: number;
  extraSample?: number;
  extra?: Entry[];
  rowsPerStrip?: number;
  tileSize?: number;
  bigEndian?: boolean;
}) {
  const tableSize = chunks.length * 4;
  const getPixels = (pixelOffset: number) => {
    // The offsets of the chunks, then their byte counts, then the chunks
    const tables = Buffer.alloc(tableSize * 2);
    const write = (value: number, offset: number) =>
      bigEndian
        ? tables.writeUInt32BE(value, offset)
        : tables.writeUInt32LE(value, offset);
    let chunkOffset = pixelOffset + tables.length;

    chunks.forEach((chunk, i) => {
      write(chunkOffset, i * 4);
      write(chunk.length, tableSize + i * 4);
      chunkOffset += chunk.length;
    });

    return [...tables, ...chunks.flat()];
  };
  const getEntries = (pixelOffset: number): Entry[] => [
    [256, LONG, 1, width],
    [257, LONG, 1, height],
    [258, SHORT, 1, bitsPerSample],
    [259, SHORT, 1, compression],
    [262, SHORT, 1, photometric],
    ...(tileSize
      ? []
      : ([
          [273, LONG, chunks.length, pixelOffset],
          [278, LONG, 1, rowsPerStrip],
          [279, LONG, chunks.length, pixelOffset + tableSize],
        ] as Entry[])),
    [277, SHORT, 1, samplesPerPixel],
    [284, SHORT, 1, planarConfiguration],
    ...(tileSize
      ? ([
          [322, LONG, 1, tileSize],
          [323, LONG, 1, tileSize],
          [324, LONG, chunks.length, pixelOffset],
          [325, LONG, chunks.length, pixelOffset + tableSize],
        ] as Entry[])
      : []),
    ...(extraSample ? ([[338, SHORT, 1, extraSample]] as Entry[]) : []),
    ...extra,
  ];
  const pixelOffset = 8 + 2 + getEntries(0).length * 12 + 4;

  return createTiff(getEntries, { pixels: getPixels(pixelOffset), bigEndian });
}

/**
 * Build a YCbCr TIFF from at least 2 strips or tiles. `subsampling` is how many
 * pixels across and down share their chroma.
 */
function createYcbcrTiff({
  subsampling: [across, down] = [1, 1],
  extra = [],
  ...options
}: {
  subsampling?: [across: number, down: number];
} & Omit<Parameters<typeof createPlanarTiff>[0], "samplesPerPixel">) {
  return createPlanarTiff({
    samplesPerPixel: 3,
    photometric: 6,
    planarConfiguration: 1,
    extra: [[530, SHORT, 2, across | (down << 16)], ...extra],
    ...options,
  });
}

/**
 * Build an uncompressed grayscale TIFF, BlackIsZero unless `photometric` is
 * 0, with an alpha sample of the given ExtraSamples type if `alpha` is set.
 * 16 bit samples are little endian.
 */
function createGrayTiff({
  width,
  height,
  pixels,
  bitsPerSample = 8,
  photometric = 1,
  alpha,
  extra = [],
  bigEndian,
}: {
  width: number;
  height: number;
  pixels: number[];
  bitsPerSample?: number;
  photometric?: number;
  alpha?: number;
  extra?: Entry[];
  bigEndian?: boolean;
}) {
  return createTiff(
    (pixelOffset) => [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, 1, bitsPerSample],
      [259, SHORT, 1, 1],
      [262, SHORT, 1, photometric],
      [273, LONG, 1, pixelOffset],
      [277, SHORT, 1, alpha === undefined ? 1 : 2],
      [278, LONG, 1, height],
      [279, LONG, 1, pixels.length],
      ...(alpha === undefined ? [] : ([[338, SHORT, 1, alpha]] as Entry[])),
      ...extra,
    ],
    { pixels, bigEndian }
  );
}

/** The SampleFormat of floating point samples */
const FLOAT_SAMPLES: Entry = [339, SHORT, 1, 3];

/** Write 32 bit float samples as bytes */
function float32(samples: number[], bigEndian: boolean) {
  const bytes = Buffer.alloc(samples.length * 4);

  samples.forEach((sample, i) =>
    bigEndian
      ? bytes.writeFloatBE(sample, i * 4)
      : bytes.writeFloatLE(sample, i * 4)
  );

  return [...bytes];
}

/** Split 16 bit samples into little endian bytes */
function toUint16LE(samples: number[]) {
  return samples.flatMap((sample) => [sample & 0xff, sample >> 8]);
}

/** Split 16 bit samples into big endian bytes */
function toUint16BE(samples: number[]) {
  return samples.flatMap((sample) => [sample >> 8, sample & 0xff]);
}

/** The color of every pixel, in rows */
function getRows(image: {
  width: number;
  height: number;
  getPixelColor: (x: number, y: number) => number;
}) {
  return Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => image.getPixelColor(x, y))
  );
}

/** The gray of every pixel, checking that they're gray and opaque */
function getGrays(image: { bitmap: { data: Uint8Array } }) {
  const { data } = image.bitmap;
  const grays: number[] = [];

  for (let i = 0; i < data.length; i += 4) {
    const gray = data[i]!;

    expect([...data.subarray(i, i + 4)]).toEqual([gray, gray, gray, 255]);
    grays.push(gray);
  }

  return grays;
}

/** An 8x8 grayscale JPEG, black on the left half and white on the right */
const GRAY_JPEG = [
  ...Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB" +
      "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAAIAAgBAREA" +
      "/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABgQAAIDAAAAAAAAAAAAAAAAAAAKSYjI/9oA" +
      "CAEBAAA/ADRjlFpNrg//2Q==",
    "base64"
  ),
];

/**
 * An 8x8 JPEG with 4 components, (255, 0, 0, 0) on the left half and
 * (0, 255, 0, 128) on the right
 */
const FOUR_SAMPLE_JPEG = [
  ...Buffer.from(
    "/9j/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB" +
      "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAAUCAAIAAgEQxEATREAWREASxEA/8QAFgAB" +
      "AQEAAAAAAAAAAAAAAAAAAwoL/8QAHBAAAQQDAQAAAAAAAAAAAAAAAApJiMgJSIfH/9oA" +
      "DgRDAE0AWQBLAAA/ADXONdTZqOGhjdFhNbgz/wAn/wAF+0fEvXD/2Q==",
    "base64"
  ),
];

/**
 * Build a JPEG compressed TIFF from copies of an 8x8 JPEG: one strip under
 * another, or with `tiled`, one tile next to another. `jpegTables` are the
 * tables that the copies share.
 */
function createJpegTiff({
  jpeg = GRAY_JPEG,
  jpegTables = [],
  photometric = 1,
  samplesPerPixel = 1,
  count = 1,
  tiled = false,
  width = tiled ? 8 * count : 8,
  height = tiled ? 8 : 8 * count,
}: {
  jpeg?: number[];
  jpegTables?: number[];
  photometric?: number;
  samplesPerPixel?: number;
  count?: number;
  tiled?: boolean;
  width?: number;
  height?: number;
} = {}) {
  const tableSize = count * 4;
  const getEntries = (pixelOffset: number): Entry[] => {
    // A single LONG is stored in the entry instead of in a table
    const offsets = count === 1 ? pixelOffset + 8 : pixelOffset;
    const byteCounts = count === 1 ? jpeg.length : pixelOffset + tableSize;

    return [
      [256, LONG, 1, width],
      [257, LONG, 1, height],
      [258, SHORT, 1, 8],
      [259, SHORT, 1, 7],
      [262, SHORT, 1, photometric],
      ...(tiled ? [] : ([[273, LONG, count, offsets]] as Entry[])),
      [277, SHORT, 1, samplesPerPixel],
      ...((tiled
        ? [
            [322, LONG, 1, 8],
            [323, LONG, 1, 8],
            [324, LONG, count, offsets],
            [325, LONG, count, byteCounts],
          ]
        : [
            [278, LONG, 1, 8],
            [279, LONG, count, byteCounts],
          ]) as Entry[]),
      ...((samplesPerPixel === 4 && photometric === 2
        ? [[338, SHORT, 1, 2]]
        : []) as Entry[]),
      ...((jpegTables.length > 0
        ? [
            [
              347,
              UNDEFINED,
              jpegTables.length,
              pixelOffset + tableSize * 2 + jpeg.length * count,
            ],
          ]
        : []) as Entry[]),
    ];
  };
  const pixelOffset = 8 + 2 + getEntries(0).length * 12 + 4;
  const tables = Buffer.alloc(tableSize * 2);

  for (let i = 0; i < count; i++) {
    tables.writeUInt32LE(pixelOffset + tables.length + i * jpeg.length, i * 4);
    tables.writeUInt32LE(jpeg.length, tableSize + i * 4);
  }

  return createTiff(getEntries, {
    pixels: [
      ...tables,
      ...Array.from({ length: count }, () => jpeg).flat(),
      ...jpegTables,
    ],
  });
}

describe("TIFF", () => {
  test("load TIFF", async () => {
    const image = await jimp.read(getTestImagePath("rgb.tiff"));

    expect(image.getPixelColor(10, 10)).toBe(0xa4988bff);
    expect(image.getPixelColor(220, 190)).toBe(0xe0d7ddff);
    expect(image.getPixelColor(350, 130)).toBe(0x565433ff);
  });

  test("export TIFF", async () => {
    const image = jimp.fromBitmap({
      width: 3,
      height: 3,
      data: [
        0xff0000ff, 0xff0080ff, 0xff00ffff, 0xff0080ff, 0xff00ffff, 0x8000ffff,
        0xff00ffff, 0x8000ffff, 0x0000ffff,
      ],
    });
    const buffer = await image.getBuffer("image/tiff");

    // eslint-disable-next-line no-control-regex
    expect(buffer.toString()).toMatch(/^MM\u0000*\u0000/);
  });

  test("exports alpha as unassociated, as the colors aren't premultiplied", async () => {
    const image = jimp.fromBitmap({
      width: 2,
      height: 1,
      data: [0xa0c58107, 0x336699ff],
    });
    const buffer = await image.getBuffer("image/tiff");
    const [page] = utif.decode(buffer);

    utif.decodeImage(buffer, page!);

    // ExtraSamples: 2 is unassociated alpha, 1 would mean premultiplied
    expect(page!.t338).toEqual([2]);
    expect([...page!.data]).toEqual([160, 197, 129, 7, 51, 102, 153, 255]);
  });

  test("round trips an exported TIFF", async () => {
    const image = new jimp({ width: 5, height: 3, color: 0x336699ff });
    const decoded = await jimp.read(await image.getBuffer("image/tiff"));

    expect(decoded.width).toBe(5);
    expect(decoded.height).toBe(3);
    expect(decoded.getPixelColor(4, 2)).toBe(0x336699ff);
  });

  // Exported colors are straight, so they must not be un-premultiplied when
  // they're read back
  test("round trips the colors of partly transparent pixels exactly", async () => {
    const bitmap = {
      width: 4,
      height: 1,
      data: Buffer.from([
        0x33, 0x66, 0x99, 0x80, 0xc8, 0x64, 0x20, 0x01, 0x12, 0x34, 0x56, 0x00,
        0xff, 0xfe, 0xfd, 0xff,
      ]),
    };
    const decoded = tiff().decode(tiff().encode(bitmap));

    expect(decoded.data.toString("hex")).toBe(bitmap.data.toString("hex"));
  });

  test("decodes an uncompressed RGB TIFF", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 2,
        height: 1,
        pixels: [0xff, 0, 0, 0, 0, 0xff],
      })
    );

    expect(image.width).toBe(2);
    expect(image.height).toBe(1);
    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x0000ffff);
  });

  test("un-premultiplies the colors of a TIFF with associated alpha", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 4,
        height: 1,
        // ExtraSamples: 1 is associated alpha, so the colors are premultiplied
        alpha: 1,
        pixels: [
          100, 50, 120, 128, 30, 60, 90, 40, 255, 0, 0, 255, 10, 20, 30, 0,
        ],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xc764ef80);
    expect(image.getPixelColor(1, 0)).toBe(0xbfffff28);
    expect(image.getPixelColor(2, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(3, 0)).toBe(0x00000000);
  });

  test("un-premultiplies 16 bit samples before they're reduced to 8 bits", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 2,
        height: 1,
        bitsPerSample: 16,
        alpha: 1,
        pixels: toUint16LE([
          0x2000, 0x4000, 0x6000, 0x8000, 0x0100, 0x0080, 0, 0x0180,
        ]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x4080bf80);
    expect(image.getPixelColor(1, 0)).toBe(0xaa550001);
  });

  test("un-premultiplies big endian 16 bit samples", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 2,
        height: 1,
        bitsPerSample: 16,
        alpha: 1,
        bigEndian: true,
        pixels: toUint16BE([
          0x2000, 0x4000, 0x6000, 0x8000, 0x0100, 0x0080, 0, 0x0180,
        ]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x4080bf80);
    expect(image.getPixelColor(1, 0)).toBe(0xaa550001);
  });

  test("un-premultiplies an LZW compressed TIFF with associated alpha", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 4,
        height: 1,
        compression: 5,
        alpha: 1,
        pixels: lzwCompress([
          100, 50, 120, 128, 30, 60, 90, 40, 255, 0, 0, 255, 10, 20, 30, 0,
        ]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xc764ef80);
    expect(image.getPixelColor(1, 0)).toBe(0xbfffff28);
    expect(image.getPixelColor(2, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(3, 0)).toBe(0x00000000);
  });

  test("un-premultiplies an RGB TIFF with another extra sample after the alpha", async () => {
    const image = await jimp.read(
      createRgbTiff({
        width: 2,
        height: 1,
        samplesPerPixel: 5,
        // ExtraSamples [1, 0]: associated alpha, then an unspecified sample
        extra: [[338, SHORT, 2, 1]],
        pixels: [100, 50, 120, 128, 7, 30, 60, 90, 40, 9],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xc764ef80);
    expect(image.getPixelColor(1, 0)).toBe(0xbfffff28);
  });

  // Opaque pixels look the same with associated alpha, so these only check
  // that samples other than an RGB alpha sample aren't used as alpha
  test.each([
    [
      "an 8 bit CMYK TIFF",
      createCmykTiff({
        width: 1,
        height: 1,
        samplesPerPixel: 5,
        alpha: 1,
        pixels: [0, 255, 255, 0, 255],
      }),
      0xff0000ff,
    ],
    [
      "a 32 bit float RGB TIFF",
      createRgbTiff({
        width: 1,
        height: 1,
        bitsPerSample: 32,
        alpha: 1,
        extra: [[339, SHORT, 1, 3]],
        pixels: [
          ...Buffer.concat(
            [1, 0, 1, 1].map((value) => {
              const sample = Buffer.alloc(4);
              sample.writeFloatLE(value);
              return sample;
            })
          ),
        ],
      }),
      0xff00ffff,
    ],
    [
      "an RGB TIFF without an alpha sample",
      createRgbTiff({
        width: 2,
        height: 1,
        extra: [[338, SHORT, 1, 1]],
        pixels: [10, 20, 30, 40, 50, 60],
      }),
      0x0a141eff,
    ],
  ])(
    "leaves the samples of %s with associated alpha as they are",
    async (_, buffer, color) => {
      const image = await jimp.read(buffer);

      expect(image.getPixelColor(0, 0)).toBe(color);
    }
  );

  test.each([2, 0])(
    "keeps the colors of a TIFF with ExtraSamples %i",
    async (alpha) => {
      const image = await jimp.read(
        createRgbTiff({
          width: 1,
          height: 1,
          alpha,
          pixels: [100, 50, 25, 128],
        })
      );

      expect(image.getPixelColor(0, 0)).toBe(0x64321980);
    }
  );

  test.each([
    ["BlackIsZero", 1, 0x000000ff, 0xffffffff],
    ["WhiteIsZero", 0, 0xffffffff, 0x000000ff],
  ])(
    "decodes a %s grayscale TIFF with JPEG compression",
    async (_, photometric, left, right) => {
      const image = await jimp.read(createJpegTiff({ photometric }));

      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          expect(image.getPixelColor(x, y)).toBe(x < 4 ? left : right);
        }
      }
    }
  );

  test.each([
    ["strips", false],
    ["tiles", true],
  ])("decodes a grayscale TIFF with JPEG compressed %s", async (_, tiled) => {
    const image = await jimp.read(createJpegTiff({ count: 2, tiled }));

    expect(image.width).toBe(tiled ? 16 : 8);
    expect(image.height).toBe(tiled ? 8 : 16);

    image.scan((x, y) => {
      expect(image.getPixelColor(x, y)).toBe(
        x % 8 < 4 ? 0x000000ff : 0xffffffff
      );
    });
  });

  test.each([
    ["CMYK", 5, 0x00ffffff, 0x7f007fff],
    ["RGBA", 2, 0xff000000, 0x00ff0080],
  ])(
    "decodes a %s TIFF with JPEG compression",
    async (_, photometric, left, right) => {
      const options = {
        jpeg: FOUR_SAMPLE_JPEG,
        photometric,
        samplesPerPixel: 4,
      };

      for (const tiff of [
        createJpegTiff(options),
        // The last strip has fewer rows, and the last tile fewer columns
        createJpegTiff({ ...options, count: 2, height: 13 }),
        createJpegTiff({ ...options, count: 2, tiled: true, width: 13 }),
      ]) {
        const image = await jimp.read(tiff);

        image.scan((x, y) => {
          expect(image.getPixelColor(x, y)).toBe(x % 8 < 4 ? left : right);
        });
      }
    }
  );

  test("decodes a CMYK TIFF with JPEG strips that share their tables", async () => {
    // The quantization table comes right after the 2 bytes of the start marker
    const tableEnd = 2 + 69;
    const image = await jimp.read(
      createJpegTiff({
        jpeg: [
          ...FOUR_SAMPLE_JPEG.slice(0, 2),
          ...FOUR_SAMPLE_JPEG.slice(tableEnd),
        ],
        jpegTables: [...FOUR_SAMPLE_JPEG.slice(0, tableEnd), 0xff, 0xd9],
        photometric: 5,
        samplesPerPixel: 4,
        count: 2,
      })
    );

    expect(image.height).toBe(16);

    image.scan((x, y) => {
      expect(image.getPixelColor(x, y)).toBe(
        x % 8 < 4 ? 0x00ffffff : 0x7f007fff
      );
    });
  });

  test("decodes a planar RGB TIFF", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 2,
        height: 2,
        samplesPerPixel: 3,
        chunks: [
          [0xff, 0, 0, 0x10],
          [0, 0xff, 0, 0x20],
          [0, 0, 0xff, 0x30],
        ],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x00ff00ff);
    expect(image.getPixelColor(0, 1)).toBe(0x0000ffff);
    expect(image.getPixelColor(1, 1)).toBe(0x102030ff);
  });

  test("decodes a planar TIFF with many LZW compressed strips per plane", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 2,
        height: 2,
        samplesPerPixel: 3,
        compression: 5,
        rowsPerStrip: 1,
        chunks: [
          [0xff, 0],
          [0, 0x10],
          [0, 0xff],
          [0, 0x20],
          [0, 0],
          [0xff, 0x30],
        ].map((strip) => [...lzwCompress(strip)]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x00ff00ff);
    expect(image.getPixelColor(0, 1)).toBe(0x0000ffff);
    expect(image.getPixelColor(1, 1)).toBe(0x102030ff);
  });

  test("decodes a tiled planar TIFF", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 17,
        height: 1,
        samplesPerPixel: 3,
        tileSize: 16,
        chunks: [0x10, 0x40, 0x20, 0x50, 0x30, 0x60].map((value) =>
          new Array<number>(16 * 16).fill(value)
        ),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x102030ff);
    expect(image.getPixelColor(15, 0)).toBe(0x102030ff);
    expect(image.getPixelColor(16, 0)).toBe(0x405060ff);
  });

  test("decodes a big endian 16 bit planar TIFF with associated alpha", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 2,
        height: 1,
        samplesPerPixel: 4,
        bitsPerSample: 16,
        extraSample: 1,
        bigEndian: true,
        chunks: [
          [0x20, 0, 0x11, 0],
          [0x30, 0, 0x22, 0],
          [0x40, 0, 0x33, 0],
          [0x80, 0, 0xff, 0xff],
        ],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x40608080);
    expect(image.getPixelColor(1, 0)).toBe(0x112233ff);
  });

  test("decodes a big endian 32 bit float planar TIFF", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 2,
        height: 1,
        samplesPerPixel: 3,
        bitsPerSample: 32,
        extra: [FLOAT_SAMPLES],
        bigEndian: true,
        chunks: [
          float32([1, 0], true),
          float32([0, 0.5], true),
          float32([0, 1], true),
        ],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x00bcffff);
  });

  describe.each([
    ["little", false],
    ["big", true],
  ])("%s endian 32 bit float samples", (_, bigEndian) => {
    test("decodes a grayscale TIFF", async () => {
      const image = await jimp.read(
        createGrayTiff({
          width: 3,
          height: 1,
          bitsPerSample: 32,
          extra: [FLOAT_SAMPLES],
          bigEndian,
          pixels: float32([0, 0.5, 1], bigEndian),
        })
      );

      expect(image.getPixelColor(0, 0)).toBe(0x000000ff);
      expect(image.getPixelColor(1, 0)).toBe(0x808080ff);
      expect(image.getPixelColor(2, 0)).toBe(0xffffffff);
    });

    test("decodes an RGB TIFF", async () => {
      const image = await jimp.read(
        createRgbTiff({
          width: 2,
          height: 1,
          bitsPerSample: 32,
          extra: [FLOAT_SAMPLES],
          bigEndian,
          pixels: float32([1, 0, 0, 0, 0.5, 1], bigEndian),
        })
      );

      // The colors are gamma corrected
      expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
      expect(image.getPixelColor(1, 0)).toBe(0x00bcffff);
    });

    test("clamps samples outside of 0 to 1", async () => {
      const gray = await jimp.read(
        createGrayTiff({
          width: 2,
          height: 1,
          bitsPerSample: 32,
          extra: [FLOAT_SAMPLES],
          bigEndian,
          pixels: float32([-0.25, 1.25], bigEndian),
        })
      );
      const rgb = await jimp.read(
        createRgbTiff({
          width: 1,
          height: 1,
          bitsPerSample: 32,
          extra: [FLOAT_SAMPLES],
          bigEndian,
          pixels: float32([-0.25, 0.5, 1.25], bigEndian),
        })
      );

      expect(gray.getPixelColor(0, 0)).toBe(0x000000ff);
      expect(gray.getPixelColor(1, 0)).toBe(0xffffffff);
      expect(rgb.getPixelColor(0, 0)).toBe(0x00bcffff);
    });
  });

  test("decodes a planar CMYK TIFF", async () => {
    const image = await jimp.read(
      createPlanarTiff({
        width: 2,
        height: 1,
        samplesPerPixel: 4,
        photometric: 5,
        chunks: [
          [0, 0xff],
          [0xff, 0],
          [0xff, 0],
          [0, 0],
        ],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x00ffffff);
  });

  test.each([
    ["bits per sample", { bitsPerSample: 4 }, /planar TIFF bits per sample 4/],
    ["compression", { compression: 7 }, /JPEG compressed planar TIFFs/],
    ["strip count", { chunks: [[0], [0]] }, /can't be split into 3 planes/],
  ])(
    "rejects a planar TIFF with an unsupported %s",
    async (_, options, error) => {
      await expect(
        jimp.read(
          createPlanarTiff({
            width: 1,
            height: 1,
            samplesPerPixel: 3,
            chunks: [[0], [0], [0]],
            ...options,
          })
        )
      ).rejects.toThrow(error);
    }
  );

  // Expected colors match `magick x.tiff -colorspace sRGB rgba:-`
  test("keeps the alpha of an 8 bit grayscale TIFF", async () => {
    const image = await jimp.read(
      createGrayTiff({
        width: 3,
        height: 1,
        alpha: 2,
        pixels: [0x40, 0x80, 0xff, 0xff, 0x10, 0],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x40404080);
    expect(image.getPixelColor(1, 0)).toBe(0xffffffff);
    expect(image.getPixelColor(2, 0)).toBe(0x10101000);
  });

  test("decodes a 16 bit grayscale TIFF with alpha", async () => {
    const image = await jimp.read(
      createGrayTiff({
        width: 2,
        height: 1,
        bitsPerSample: 16,
        alpha: 2,
        pixels: toUint16LE([0x4000, 0x8000, 0xffff, 0xffff]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x40404080);
    expect(image.getPixelColor(1, 0)).toBe(0xffffffff);
  });

  test("decodes a WhiteIsZero grayscale TIFF with alpha", async () => {
    const image = await jimp.read(
      createGrayTiff({
        width: 2,
        height: 1,
        photometric: 0,
        alpha: 2,
        pixels: [0xbf, 0x80, 0, 0xff],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x40404080);
    expect(image.getPixelColor(1, 0)).toBe(0xffffffff);
  });

  test("un-premultiplies a grayscale TIFF with associated alpha", async () => {
    const image = await jimp.read(
      createGrayTiff({
        width: 2,
        height: 1,
        alpha: 1,
        pixels: [0x20, 0x80, 0x30, 0],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x40404080);
    expect(image.getPixelColor(1, 0)).toBe(0x00000000);
  });

  // 3 pixels leave unused bits at the end of a row
  test.each([
    ["4 bit BlackIsZero", 4, 1, [0x0f, 0x80, 0xf1, 0x00]],
    ["4 bit WhiteIsZero", 4, 0, [0xf0, 0x70, 0x0e, 0xf0]],
  ])(
    "decodes a %s grayscale TIFF",
    async (_, bitsPerSample, photometric, pixels) => {
      const image = await jimp.read(
        createGrayTiff({
          width: 3,
          height: 2,
          bitsPerSample,
          photometric,
          pixels,
        })
      );

      expect(getGrays(image)).toEqual([0, 255, 136, 255, 17, 0]);
    }
  );

  test.each([
    ["2 bit BlackIsZero", 1, [0b00011011, 0b11000000]],
    ["2 bit WhiteIsZero", 0, [0b11100100, 0b00000000]],
  ])("decodes a %s grayscale TIFF", async (_, photometric, pixels) => {
    const image = await jimp.read(
      createGrayTiff({
        width: 5,
        height: 1,
        bitsPerSample: 2,
        photometric,
        pixels,
      })
    );

    expect(getGrays(image)).toEqual([0, 85, 170, 255, 255]);
  });

  test("decodes a 4 bit grayscale TIFF with alpha", async () => {
    const image = await jimp.read(
      createGrayTiff({
        width: 2,
        height: 1,
        bitsPerSample: 4,
        alpha: 2,
        pixels: [0x48, 0xff],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0x44444488);
    expect(image.getPixelColor(1, 0)).toBe(0xffffffff);
  });

  test("decodes an 8 bit CMYK TIFF", async () => {
    const image = await jimp.read(
      createCmykTiff({
        width: 5,
        height: 1,
        pixels: [
          0, 255, 255, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 51, 102, 153,
          64,
        ],
      })
    );

    expect(image.width).toBe(5);
    expect(image.height).toBe(1);
    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x00ffffff);
    expect(image.getPixelColor(2, 0)).toBe(0xffffffff);
    expect(image.getPixelColor(3, 0)).toBe(0x000000ff);
    expect(image.getPixelColor(4, 0)).toBe(0x99734cff);
  });

  test("decodes an 8 bit CMYK TIFF with alpha", async () => {
    const image = await jimp.read(
      createCmykTiff({
        width: 3,
        height: 1,
        samplesPerPixel: 5,
        pixels: [0, 255, 255, 0, 255, 51, 102, 153, 64, 128, 0, 0, 0, 0, 0],
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x99734c80);
    expect(image.getPixelColor(2, 0)).toBe(0xffffff00);
  });

  test("decodes a 16 bit CMYK TIFF with alpha", async () => {
    const image = await jimp.read(
      createCmykTiff({
        width: 2,
        height: 1,
        bitsPerSample: 16,
        samplesPerPixel: 5,
        pixels: toUint16LE([
          0, 0xffff, 0xffff, 0, 0xffff, 0x3333, 0x6666, 0x9999, 0x4040, 0x8080,
        ]),
      })
    );

    expect(image.getPixelColor(0, 0)).toBe(0xff0000ff);
    expect(image.getPixelColor(1, 0)).toBe(0x99734c80);
  });

  test("rejects CMYK TIFFs with unsupported bits per sample", async () => {
    const crafted = createCmykTiff({
      width: 2,
      height: 1,
      bitsPerSample: 4,
      pixels: [0, 0, 0, 0],
    });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Unsupported CMYK TIFF bits per sample 4, only 8 and 16 are supported"
    );
  });

  test("decodes a YCbCr TIFF", async () => {
    const image = await jimp.read(
      createYcbcrTiff({
        width: 2,
        height: 2,
        rowsPerStrip: 1,
        chunks: [
          [76, 85, 255, 150, 44, 21],
          [29, 255, 107, 200, 128, 128],
        ],
      })
    );

    expect(getRows(image)).toEqual([
      [0xfe0000ff, 0x00ff01ff],
      [0x0000feff, 0xc8c8c8ff],
    ]);
  });

  // The chroma is gray, apart from the blocks with a red and a blue one
  test.each<[string, Parameters<typeof createYcbcrTiff>[0], number[][]]>([
    [
      "2x1 chroma subsampling",
      {
        width: 3,
        height: 2,
        subsampling: [2, 1],
        rowsPerStrip: 1,
        chunks: [
          [10, 20, 128, 128, 76, 0, 85, 255],
          [40, 50, 128, 128, 60, 0, 128, 128],
        ],
      },
      [
        [0x0a0a0aff, 0x141414ff, 0xfe0000ff],
        [0x282828ff, 0x323232ff, 0x3c3c3cff],
      ],
    ],
    [
      "2x2 chroma subsampling in strips of 3 rows",
      {
        width: 3,
        height: 4,
        subsampling: [2, 2],
        rowsPerStrip: 3,
        chunks: [
          [
            [10, 20, 40, 50, 128, 128],
            [76, 0, 76, 0, 85, 255],
            [70, 80, 0, 0, 128, 128],
            [90, 0, 0, 0, 128, 128],
          ].flat(),
          [
            [100, 110, 0, 0, 128, 128],
            [29, 0, 0, 0, 255, 107],
          ].flat(),
        ],
      },
      [
        [0x0a0a0aff, 0x141414ff, 0xfe0000ff],
        [0x282828ff, 0x323232ff, 0xfe0000ff],
        [0x464646ff, 0x505050ff, 0x5a5a5aff],
        [0x646464ff, 0x6e6e6eff, 0x0000feff],
      ],
    ],
    [
      "2x1 chroma subsampling and a predictor tag, but no compression",
      {
        width: 2,
        height: 2,
        subsampling: [2, 1],
        rowsPerStrip: 1,
        extra: [[317, SHORT, 1, 2]],
        chunks: [
          [10, 20, 128, 128],
          [76, 76, 85, 255],
        ],
      },
      [
        [0x0a0a0aff, 0x141414ff],
        [0xfe0000ff, 0xfe0000ff],
      ],
    ],
    [
      "2x2 chroma subsampling in LZW compressed tiles",
      {
        width: 3,
        height: 2,
        subsampling: [2, 2],
        compression: 5,
        tileSize: 2,
        chunks: [
          lzwCompress([10, 20, 40, 50, 128, 128]),
          lzwCompress([76, 0, 76, 0, 85, 255]),
        ],
      },
      [
        [0x0a0a0aff, 0x141414ff, 0xfe0000ff],
        [0x282828ff, 0x323232ff, 0xfe0000ff],
      ],
    ],
  ])("decodes a YCbCr TIFF with %s", async (_, options, expected) => {
    const image = await jimp.read(createYcbcrTiff(options));

    expect(getRows(image)).toEqual(expected);
  });

  test("uses the coefficients and reference levels of a YCbCr TIFF", async () => {
    const coefficients = [2126, 10000, 7152, 10000, 722, 10000];
    const levels = [15, 1, 235, 1, 128, 1, 240, 1, 128, 1, 240, 1];
    const fractions = [...coefficients, ...levels];
    // BT.709 black, white and red
    const pixels = [15, 128, 128, 235, 128, 128, 62, 102, 240];
    const image = await jimp.read(
      createTiff(
        (offset) => [
          [256, LONG, 1, 3],
          [257, LONG, 1, 1],
          [258, SHORT, 1, 8],
          [262, SHORT, 1, 6],
          [273, LONG, 1, offset + fractions.length * 4],
          [277, SHORT, 1, 3],
          [279, LONG, 1, pixels.length],
          [529, RATIONAL, 3, offset],
          [530, SHORT, 2, 1 | (1 << 16)],
          [532, RATIONAL, 6, offset + coefficients.length * 4],
        ],
        {
          pixels: [
            ...fractions.flatMap((value) => toUint16LE([value, 0])),
            ...pixels,
          ],
        }
      )
    );

    expect(getRows(image)).toEqual([[0x000000ff, 0xffffffff, 0xfe0100ff]]);
  });

  test("decodes a YCbCr TIFF with JPEG compression", async () => {
    const image = await jimp.read(
      createJpegTiff({ photometric: 6, samplesPerPixel: 3 })
    );

    expect(getGrays(image)).toEqual(
      new Array(8).fill([0, 0, 0, 0, 255, 255, 255, 255]).flat()
    );
  });

  test.each<[string, Partial<Parameters<typeof createYcbcrTiff>[0]>, string]>([
    [
      "16 bit samples",
      { bitsPerSample: 16 },
      "Unsupported YCbCr TIFF with 3 samples of 16 bits per pixel, only 3 samples of 8 bits are supported",
    ],
    [
      "invalid chroma subsampling",
      { subsampling: [3, 0] },
      "Invalid YCbCr TIFF chroma subsampling 3x0",
    ],
    [
      "chroma subsampling in separate planes",
      { subsampling: [2, 1], planarConfiguration: 2 },
      "YCbCr TIFFs with chroma subsampling aren't supported if they're planar or have a predictor",
    ],
    [
      "chroma subsampling and a predictor",
      { subsampling: [2, 1], compression: 5, extra: [[317, SHORT, 1, 2]] },
      "YCbCr TIFFs with chroma subsampling aren't supported if they're planar or have a predictor",
    ],
  ])("rejects a YCbCr TIFF with %s", async (_, options, message) => {
    const crafted = createYcbcrTiff({
      width: 2,
      height: 1,
      chunks: [
        [0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0],
      ],
      ...options,
    });

    await expect(jimp.read(crafted)).rejects.toThrow(message);
  });

  test("rejects a TIFF with a compression that can't be decoded", async () => {
    const zstd = createRgbTiff({
      width: 2,
      height: 1,
      compression: 50000,
      pixels: [0x28, 0xb5, 0x2f, 0xfd],
    });

    await expect(jimp.read(zstd)).rejects.toThrow(
      "Unsupported TIFF compression 50000"
    );
  });

  test("rejects TIFFs larger than the maximum resolution", async () => {
    const crafted = createRgbTiff({ width: 0xffffffff, height: 0xffffffff });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "TIFF dimensions 4294967295x4294967295 exceed the maximum resolution of 100 megapixels"
    );
  });

  test("rejects an uncompressed TIFF whose dimensions don't fit its data", async () => {
    const crafted = createRgbTiff({
      width: 5000,
      height: 5000,
      pixels: [0, 0, 0],
    });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "TIFF data is too short for an uncompressed image of 5000x5000 at 24 bits per pixel"
    );
  });

  test("maxResolutionInMP can be configured", async () => {
    const buffer = createRgbTiff({
      width: 2,
      height: 2,
      pixels: new Array(12).fill(0xff),
    });

    await expect(
      jimp.read(buffer, { "image/tiff": { maxResolutionInMP: 0.000003 } })
    ).rejects.toThrow("exceed the maximum resolution of 0.000003 megapixels");

    const image = await jimp.read(buffer, {
      "image/tiff": { maxResolutionInMP: 0.00001 },
    });

    expect(image.width).toBe(2);
  });

  test.each([
    [0, 10],
    [10, 0],
  ])("rejects a TIFF with dimensions %ix%i", async (width, height) => {
    const crafted = createRgbTiff({ width, height });

    await expect(jimp.read(crafted)).rejects.toThrow(
      `Invalid TIFF dimensions ${width}x${height}`
    );
  });

  test("rejects absurd bits per sample", async () => {
    const crafted = createRgbTiff({
      width: 100,
      height: 100,
      // LZW, so the data size isn't checked
      compression: 5,
      extra: [[258, SHORT, 1, 65535]],
    });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Unsupported TIFF bits per pixel 196605"
    );
  });

  test("rejects tiles larger than the maximum resolution", async () => {
    const crafted = createRgbTiff({
      width: 16,
      height: 16,
      compression: 5,
      extra: [
        [322, LONG, 1, 0xffffffff],
        [323, LONG, 1, 0xffffffff],
      ],
    });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "TIFF tile size 4294967295x4294967295 exceeds the maximum resolution of 100 megapixels"
    );
  });

  test("rejects a zero tile size", async () => {
    const crafted = createRgbTiff({
      width: 16,
      height: 16,
      compression: 5,
      extra: [
        [322, LONG, 1, 0],
        [323, LONG, 1, 16],
      ],
    });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF tile size 0x16"
    );
  });

  test("rejects a tag with more values than the file holds", async () => {
    const crafted = createTiff(() => [[273, LONG, 200_000_000, 0]]);

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFDs declare more data than the file holds"
    );
  });

  test("rejects tags that together claim more values than the file holds", async () => {
    // Each tag fits in the file on its own, but they all point at the same bytes
    const crafted = createTiff(
      () =>
        Array.from({ length: 20 }, (_, i): Entry => [1000 + i, LONG, 50, 8]),
      { pixels: new Array(200).fill(0) }
    );

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFDs declare more data than the file holds"
    );
  });

  test("rejects an IFD with more entries than the file holds", async () => {
    const crafted = createTiff(() => [[256, SHORT, 1, 1]]);
    crafted.writeUInt16LE(0xffff, 8);

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFDs declare more data than the file holds"
    );
  });

  test("rejects an IFD chain that loops", async () => {
    const crafted = createTiff(() => [[256, SHORT, 1, 1]], { nextIfd: 8 });

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFD at offset 8 is referenced more than once"
    );
  });

  test("rejects a sub-IFD that points back to its parent", async () => {
    const crafted = createTiff(() => [[330, LONG, 1, 8]]);

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFD at offset 8 is referenced more than once"
    );
  });

  test("rejects DNG private data that points back to its IFD", async () => {
    // 4 inline bytes holding the offset 8
    const crafted = createTiff(() => [[50740, 1, 4, 8]]);

    await expect(jimp.read(crafted)).rejects.toThrow(
      "Invalid TIFF file: IFD at offset 8 is referenced more than once"
    );
  });

  test("rejects an unknown byte order", async () => {
    expect(() => tiff().decode(Buffer.from("XX*\0\0\0\0\0"))).toThrow(
      "Invalid TIFF file: unknown byte order"
    );
  });
});
