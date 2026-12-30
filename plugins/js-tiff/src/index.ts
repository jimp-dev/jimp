import { Buffer } from "buffer";
import utif, { IFD, TiffTag } from "utif2";
import { Bitmap, DecodeFramesOptions, Format } from "@jimp/types";
import { writeTiff } from "./writer.js";

export interface DecodeTiffOptions {
  /**
   * Largest image, in megapixels, that will be decoded.
   * Larger images are rejected before any pixel memory is allocated.
   * @default 100
   */
  maxResolutionInMP?: number;
}

/** Byte size of each TIFF field type that utif2 reads */
const TYPE_SIZES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  7: 1,
  8: 2,
  9: 4,
  10: 8,
  11: 4,
  12: 8,
  13: 4,
};
/** SubIFDs, Exif, GPS and Fuji IFD pointers, which utif2 follows */
const SUB_IFD_TAGS = [330, 34665, 34853, 61440];
const DNG_PRIVATE_DATA_TAG = 50740;
const MAX_IFD_DEPTH = 16;
const MAX_BITS_PER_PIXEL = 128;

/**
 * utif2's decode reads every tag value into an array and follows the IFD
 * chain without checking either against the file. Tags can claim billions
 * of values, and an IFD that points back to itself never stops. Walk the IFDs
 * the same way utif2 does and reject those before decoding.
 *
 * In a valid file the IFDs and their values don't overlap, so together they
 * can't be larger than the file.
 */
function validateIfds(data: Buffer) {
  if (data.length < 8) {
    throw new Error("Invalid TIFF file: header is truncated");
  }

  const isLE = data[0] === 0x49 && data[1] === 0x49;
  const isBE = data[0] === 0x4d && data[1] === 0x4d;

  if (!isLE && !isBE) {
    throw new Error("Invalid TIFF file: unknown byte order");
  }

  // utif2 reads past the end of the file as zeros
  const byte = (offset: number) => data[offset] ?? 0;
  const readUint16 = (offset: number) =>
    isLE
      ? byte(offset) | (byte(offset + 1) << 8)
      : (byte(offset) << 8) | byte(offset + 1);
  const readUint32 = (offset: number) =>
    isLE
      ? (readUint16(offset) + readUint16(offset + 2) * 0x10000) >>> 0
      : (readUint16(offset) * 0x10000 + readUint16(offset + 2)) >>> 0;
  const visited = new Set<number>();
  let declaredBytes = 0;

  const addDeclaredBytes = (bytes: number) => {
    declaredBytes += bytes;

    if (declaredBytes > data.length) {
      throw new Error(
        "Invalid TIFF file: IFDs declare more data than the file holds"
      );
    }
  };

  function validateIfd(offset: number, depth: number) {
    if (depth > MAX_IFD_DEPTH) {
      throw new Error("Invalid TIFF file: IFDs are nested too deeply");
    }

    if (visited.has(offset)) {
      throw new Error(
        `Invalid TIFF file: IFD at offset ${offset} is referenced more than once`
      );
    }

    visited.add(offset);

    const count = readUint16(offset);

    addDeclaredBytes(2 + count * 12 + 4);

    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      const tag = readUint16(entry);
      const type = readUint16(entry + 2);
      const valueCount = readUint32(entry + 4);
      const size = TYPE_SIZES[type];

      if (!size) {
        // utif2 stops reading the IFD at a leading unknown type, otherwise skips it
        if (i === 0 && valueCount !== 0) {
          return;
        }

        continue;
      }

      const isInline = valueCount * size <= 4;
      const valueOffset = isInline ? entry + 8 : readUint32(entry + 8);

      if (!isInline) {
        addDeclaredBytes(valueCount * size);
      }

      if (tag === DNG_PRIVATE_DATA_TAG) {
        if (type !== 1 && type !== 7) {
          throw new Error(`Invalid TIFF file: tag ${tag} has type ${type}`);
        }

        // The data starts with the offset of a possible IFD
        const bytes = Buffer.alloc(4);

        for (let j = 0; j < Math.min(4, valueCount); j++) {
          bytes[j] = byte(valueOffset + j);
        }

        const ifdOffset = isLE ? bytes.readUInt32LE(0) : bytes.readUInt32BE(0);

        if (readUint16(ifdOffset) < 300) {
          validateIfd(ifdOffset, depth + 1);
        }
      } else if (SUB_IFD_TAGS.includes(tag)) {
        if (type !== 3 && type !== 4 && type !== 13) {
          throw new Error(`Invalid TIFF file: tag ${tag} has type ${type}`);
        }

        for (let j = 0; j < valueCount; j++) {
          validateIfd(
            type === 3
              ? readUint16(valueOffset + j * 2)
              : readUint32(valueOffset + j * 4),
            depth + 1
          );
        }
      }
    }
  }

  let offset = readUint32(4);

  while (true) {
    const count = readUint16(offset);
    const firstType = readUint16(offset + 4);

    // utif2 stops at an IFD that doesn't look like one
    if (count !== 0 && (firstType < 1 || firstType > 13)) {
      break;
    }

    validateIfd(offset, 0);
    offset = readUint32(offset + 2 + count * 12);

    if (offset === 0) {
      break;
    }
  }
}

function getDimensionValue(dimension: number | Uint8Array | TiffTag) {
  if (typeof dimension === "number") {
    return dimension;
  }

  if (dimension instanceof Uint8Array) {
    return dimension[0];
  }

  if (typeof dimension[0] === "string") {
    return parseInt(dimension[0]);
  }

  return dimension[0];
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function getTagValue(page: IFD, tag: number) {
  const value = page[`t${tag}`];
  return value === undefined ? undefined : getDimensionValue(value);
}

/**
 * The compressions that utif2 can decode. It leaves the pixels of any other
 * one at 0, so the image would come out black.
 */
const SUPPORTED_COMPRESSIONS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 32767, 32773, 32809, 32946, 34316, 34676, 34713,
  34892,
];

/**
 * utif2's decodeImage allocates height * ceil(width * bitsPerPixel / 8) bytes
 * for the decompressed data, and for tiled images a buffer the size of a tile.
 * Check those sizes before decoding.
 */
function validatePage(
  data: Buffer,
  page: IFD,
  width: number | undefined,
  height: number | undefined,
  maxResolutionInMP: number
) {
  const maxPixels = maxResolutionInMP * 1_000_000;

  if (!isPositiveInteger(width) || !isPositiveInteger(height)) {
    throw new Error(`Invalid TIFF dimensions ${width}x${height}`);
  }

  if (width * height > maxPixels) {
    throw new Error(
      `TIFF dimensions ${width}x${height} exceed the maximum resolution of ${maxResolutionInMP} megapixels`
    );
  }

  const compression = getTagValue(page, 259) ?? 1;

  if (!SUPPORTED_COMPRESSIONS.includes(compression)) {
    throw new Error(`Unsupported TIFF compression ${compression}`);
  }

  // Mirrors how utif2's decodeImage works out the bits per pixel
  const bitsPerSample = getTagValue(page, 258) ?? 1;
  const stripByteCount = getTagValue(page, 279);
  const rowsPerStrip = getTagValue(page, 278);
  let bitsPerPixel = bitsPerSample * (getTagValue(page, 277) ?? 1);

  if (
    compression === 1 &&
    stripByteCount !== undefined &&
    rowsPerStrip !== undefined &&
    getTagValue(page, 262) === 32803
  ) {
    bitsPerPixel = Math.round((stripByteCount * 8) / (width * rowsPerStrip));
  }

  if (getTagValue(page, 50885) === 4) {
    bitsPerPixel = bitsPerSample * 3;
  }

  if (!isPositiveInteger(bitsPerPixel) || bitsPerPixel > MAX_BITS_PER_PIXEL) {
    throw new Error(`Unsupported TIFF bits per pixel ${bitsPerPixel}`);
  }

  if (page.t322 !== undefined) {
    const tileWidth = getTagValue(page, 322);
    const tileHeight = getTagValue(page, 323);

    if (!isPositiveInteger(tileWidth) || !isPositiveInteger(tileHeight)) {
      throw new Error(`Invalid TIFF tile size ${tileWidth}x${tileHeight}`);
    }

    if (tileWidth * tileHeight > maxPixels) {
      throw new Error(
        `TIFF tile size ${tileWidth}x${tileHeight} exceeds the maximum resolution of ${maxResolutionInMP} megapixels`
      );
    }
  } else if (
    compression === 1 &&
    height * Math.ceil((width * bitsPerPixel) / 8) > data.length
  ) {
    throw new Error(
      `TIFF data is too short for an uncompressed image of ${width}x${height} at ${bitsPerPixel} bits per pixel`
    );
  }
}

const COMPRESSION_JPEG = 7;
/** LZW and Deflate, the compressions that utif2 decodes and libtiff uses a predictor with */
const COMPRESSIONS_WITH_PREDICTOR = [5, 8, 32946];
const PREDICTOR_NONE = 1;
const PREDICTOR_HORIZONTAL = 2;
const PREDICTOR_FLOATING_POINT = 3;
const PHOTOMETRIC_WHITE_IS_ZERO = 0;
const PHOTOMETRIC_BLACK_IS_ZERO = 1;
const PHOTOMETRIC_RGB = 2;
const PHOTOMETRIC_CMYK = 5;
const EXTRA_SAMPLES_ASSOCIATED_ALPHA = 1;
const EXTRA_SAMPLES_UNASSOCIATED_ALPHA = 2;
const PLANAR_CONFIGURATION_CONTIG = 1;
const PLANAR_CONFIGURATION_SEPARATE = 2;
const SAMPLE_FORMAT_FLOAT = 3;

/**
 * utif2's toRGBA8 reads `window.UDOC` for CMYK images, which throws in Node.
 * Convert them here instead, with the same naive formula ImageMagick uses when
 * there's no color profile. utif2 has already decoded 16 bit samples to
 * little endian.
 */
function cmykToRGBA8(page: IFD) {
  const bitsPerSample = getTagValue(page, 258) ?? 1;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;

  if (bitsPerSample !== 8 && bitsPerSample !== 16) {
    throw new Error(
      `Unsupported CMYK TIFF bits per sample ${bitsPerSample}, only 8 and 16 are supported`
    );
  }

  if (samplesPerPixel < 4) {
    throw new Error(
      `Invalid CMYK TIFF: expected at least 4 samples per pixel, got ${samplesPerPixel}`
    );
  }

  const data = page.data;
  const bytesPerSample = bitsPerSample / 8;
  const max = 2 ** bitsPerSample - 1;
  const scale = 255 / (max * max);
  const hasAlpha = samplesPerPixel > 4;
  const area = page.width * page.height;
  const rgba = new Uint8Array(area * 4);

  const sample = (index: number) =>
    bytesPerSample === 1
      ? data[index]!
      : data[index * 2]! | (data[index * 2 + 1]! << 8);

  for (let i = 0; i < area; i++) {
    const offset = i * samplesPerPixel;
    const k = max - sample(offset + 3);

    rgba[i * 4] = Math.round((max - sample(offset)) * k * scale);
    rgba[i * 4 + 1] = Math.round((max - sample(offset + 1)) * k * scale);
    rgba[i * 4 + 2] = Math.round((max - sample(offset + 2)) * k * scale);
    rgba[i * 4 + 3] = hasAlpha
      ? Math.round((sample(offset + 4) * 255) / max)
      : 255;
  }

  return rgba;
}

/**
 * utif2's toRGBA8 reads grayscale as if each pixel had one sample, and makes
 * every pixel opaque. With an extra sample, 8 bit BlackIsZero images lose
 * their alpha, and 16 bit and WhiteIsZero images read the extra sample as the
 * gray of the next pixel. It also leaves 4 bit BlackIsZero and 2 bit
 * WhiteIsZero images transparent. Convert 8 and 16 bit grayscale with extra
 * samples, and all 2 and 4 bit grayscale, here instead.
 */
function isGrayToConvert(page: IFD) {
  const photometric = getTagValue(page, 262);
  const bitsPerSample = getTagValue(page, 258) ?? 1;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;

  return (
    (photometric === PHOTOMETRIC_WHITE_IS_ZERO ||
      photometric === PHOTOMETRIC_BLACK_IS_ZERO) &&
    (bitsPerSample === 2 ||
      bitsPerSample === 4 ||
      ((bitsPerSample === 8 || bitsPerSample === 16) && samplesPerPixel > 1))
  );
}

/**
 * Convert a page that passes isGrayToConvert. As libtiff does, the first extra
 * sample is alpha only if ExtraSamples says so. utif2 has already decoded 16
 * bit samples to little endian. 2 and 4 bit samples are packed, the first one in
 * the highest bits, and every row starts at a new byte.
 */
function grayToRGBA8(page: IFD) {
  const bitsPerSample = getTagValue(page, 258)!;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;
  const whiteIsZero = getTagValue(page, 262) === PHOTOMETRIC_WHITE_IS_ZERO;
  const extraSample = getTagValue(page, 338);
  const associated = extraSample === EXTRA_SAMPLES_ASSOCIATED_ALPHA;
  const hasAlpha =
    associated || extraSample === EXTRA_SAMPLES_UNASSOCIATED_ALPHA;

  const data = page.data;
  const max = 2 ** bitsPerSample - 1;
  const samplesPerRow = page.width * samplesPerPixel;
  const bytesPerRow = Math.ceil((samplesPerRow * bitsPerSample) / 8);
  const area = page.width * page.height;
  const rgba = new Uint8Array(area * 4);

  const sample = (index: number) => {
    if (bitsPerSample === 8) {
      return data[index]!;
    }

    if (bitsPerSample === 16) {
      return data[index * 2]! | (data[index * 2 + 1]! << 8);
    }

    const row = Math.floor(index / samplesPerRow);
    const bit = (index % samplesPerRow) * bitsPerSample;
    const byte = data[row * bytesPerRow + (bit >> 3)]!;

    return (byte >> (8 - bitsPerSample - (bit & 7))) & max;
  };

  const toByte = (value: number) =>
    bitsPerSample === 16 ? value >> 8 : value * (255 / max);

  for (let i = 0; i < area; i++) {
    const offset = i * samplesPerPixel;
    const alpha = hasAlpha ? sample(offset + 1) : max;
    let gray = sample(offset);

    if (whiteIsZero) {
      gray = max - gray;
    }

    if (associated) {
      gray = alpha === 0 ? 0 : Math.min(max, Math.round((gray * max) / alpha));
    }

    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = toByte(gray);
    rgba[i * 4 + 3] = toByte(alpha);
  }

  return rgba;
}

/**
 * ExtraSamples 1 is associated alpha: the colors are premultiplied by it, and
 * utif2's toRGBA8 returns them as they're stored. Jimp's colors are straight,
 * so un-premultiply the samples of an 8 or 16 bit RGB image before they're
 * converted. Fully transparent pixels become transparent black. utif2 has
 * already decoded 16 bit samples to little endian.
 */
function unpremultiplyRgb(page: IFD) {
  const bitsPerSample = getTagValue(page, 258) ?? 1;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;

  // utif2 reads 32 bit RGB as float, and gamma corrects its alpha too
  if ((bitsPerSample !== 8 && bitsPerSample !== 16) || samplesPerPixel < 4) {
    return;
  }

  const data = page.data;
  const area = page.width * page.height;
  const unpremultiply = (color: number, alpha: number, max: number) =>
    alpha === 0 ? 0 : Math.min(max, Math.round((color * max) / alpha));

  if (bitsPerSample === 8) {
    // The straight color for every alpha and color, so each sample is a
    // lookup instead of a division, like libtiff's UaToAa table
    const straight = new Uint8Array(256 * 256);

    for (let alpha = 0; alpha < 256; alpha++) {
      for (let color = 0; color < 256; color++) {
        straight[(alpha << 8) | color] = unpremultiply(color, alpha, 0xff);
      }
    }

    for (let i = 0; i < area; i++) {
      const offset = i * samplesPerPixel;
      const row = data[offset + 3]! << 8;

      data[offset] = straight[row | data[offset]!]!;
      data[offset + 1] = straight[row | data[offset + 1]!]!;
      data[offset + 2] = straight[row | data[offset + 2]!]!;
    }

    return;
  }

  for (let i = 0; i < area; i++) {
    const offset = i * samplesPerPixel * 2;
    const alpha = data[offset + 6]! | (data[offset + 7]! << 8);

    if (alpha === 0xffff) {
      continue;
    }

    for (let c = offset; c < offset + 6; c += 2) {
      const color = unpremultiply(
        data[c]! | (data[c + 1]! << 8),
        alpha,
        0xffff
      );

      data[c] = color & 0xff;
      data[c + 1] = color >> 8;
    }
  }
}

/**
 * utif2 decodes JPEG strips and tiles to RGB, even if they're grayscale, but
 * makes room for the one sample per pixel that the page declares. Describe
 * these pages as the RGB that utif2 writes.
 */
function decodeGrayJpeg(data: Buffer, page: IFD) {
  const whiteIsZero = getTagValue(page, 262) === PHOTOMETRIC_WHITE_IS_ZERO;

  page.t258 = [8, 8, 8];
  page.t262 = [PHOTOMETRIC_RGB];
  page.t277 = [3];
  utif.decodeImage(data, page);

  if (whiteIsZero) {
    for (let i = 0; i < page.data.length; i++) {
      page.data[i] = 255 - page.data[i]!;
    }
  }
}

function isGrayJpeg(page: IFD) {
  const photometric = getTagValue(page, 262);

  return (
    getTagValue(page, 259) === COMPRESSION_JPEG &&
    (photometric === PHOTOMETRIC_WHITE_IS_ZERO ||
      photometric === PHOTOMETRIC_BLACK_IS_ZERO) &&
    (getTagValue(page, 258) ?? 1) === 8 &&
    (getTagValue(page, 277) ?? 1) === 1
  );
}

interface JpegDecoder {
  width: number;
  height: number;
  parse(data: Uint8Array): void;
  getData(options: {
    width: number;
    height: number;
    forceRGB: boolean;
    isSourcePDF: boolean;
  }): ArrayLike<number>;
}

/** The JPEG decoder that utif2 uses, which its types leave out */
const JpegDecoder = (utif as unknown as { JpegDecoder: new () => JpegDecoder })
  .JpegDecoder;

/**
 * utif2 decodes JPEG strips and tiles to RGB, even if they have 4 samples per
 * pixel, but lays them out as if they still had all of them. Decode the strips
 * or tiles of CMYK and RGBA pages here to keep the samples that they store.
 */
function decodeFourSampleJpeg(
  data: Buffer,
  page: IFD,
  width: number,
  height: number
) {
  const samplesPerPixel = 4;
  const isTiled = page.t322 !== undefined;
  const chunkWidth = isTiled ? getTagValue(page, 322)! : width;
  const chunkHeight = isTiled
    ? getTagValue(page, 323)!
    : Math.min(getTagValue(page, 278) ?? height, height);
  const offsets = page[isTiled ? "t324" : "t273"] as number[];
  const byteCounts = page[isTiled ? "t325" : "t279"] as number[];
  const columns = Math.ceil(width / chunkWidth);
  const pixels = new Uint8Array(width * height * samplesPerPixel);

  // The tables that all strips or tiles share, without their end marker
  const tables =
    page.t347 && Buffer.from(page.t347 as number[]).subarray(0, -2);

  for (let i = 0; i < offsets.length; i++) {
    const chunk = data.subarray(offsets[i], offsets[i]! + byteCounts[i]!);
    const decoder = new JpegDecoder();

    // Both parts begin with a start marker, only the first one is needed
    decoder.parse(tables ? Buffer.concat([tables, chunk.subarray(2)]) : chunk);

    // utif2 inverts the samples unless isSourcePDF is set
    const samples = decoder.getData({
      width: decoder.width,
      height: decoder.height,
      forceRGB: false,
      isSourcePDF: true,
    });

    if (samples.length !== decoder.width * decoder.height * samplesPerPixel) {
      throw new Error(
        `Invalid JPEG compressed TIFF: expected ${samplesPerPixel} samples per pixel`
      );
    }

    const left = (i % columns) * chunkWidth;
    const top = Math.floor(i / columns) * chunkHeight;
    const right = Math.min(left + Math.min(decoder.width, chunkWidth), width);
    const bottom = Math.min(
      top + Math.min(decoder.height, chunkHeight),
      height
    );

    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const from = ((y - top) * decoder.width + x - left) * samplesPerPixel;
        const to = (y * width + x) * samplesPerPixel;

        for (let sample = 0; sample < samplesPerPixel; sample++) {
          pixels[to + sample] = samples[from + sample]!;
        }
      }
    }
  }

  page.width = width;
  page.height = height;
  page.data = pixels;
}

function isFourSampleJpeg(page: IFD) {
  const photometric = getTagValue(page, 262);

  return (
    getTagValue(page, 259) === COMPRESSION_JPEG &&
    (photometric === PHOTOMETRIC_RGB || photometric === PHOTOMETRIC_CMYK) &&
    getTagValue(page, 258) === 8 &&
    getTagValue(page, 277) === 4
  );
}

/**
 * utif2 undoes the horizontal predictor of 32 bit samples as if they were
 * bytes, and doesn't undo the floating point predictor at all.
 */
function hasPredicted32BitSamples(page: IFD) {
  const predictor = getTagValue(page, 317);

  return (
    getTagValue(page, 258) === 32 &&
    COMPRESSIONS_WITH_PREDICTOR.includes(getTagValue(page, 259) ?? 1) &&
    (predictor === PREDICTOR_HORIZONTAL ||
      predictor === PREDICTOR_FLOATING_POINT)
  );
}

/**
 * Undo the predictor of a row of 32 bit samples in place.
 *
 * - Horizontal: every sample is stored as the difference to the same sample of
 *   the pixel to its left, as integers that wrap around.
 * - Floating point: the row holds the highest byte of every sample, then the
 *   next byte of every sample and so on, whatever the byte order of the file
 *   is. Then every byte is stored as the difference to the one
 *   `samplesPerPixel` before it. See Adobe's TIFF Technical Note 3.
 */
function undoPredictor(
  row: Uint8Array,
  predictor: number,
  samplesPerPixel: number,
  littleEndian: boolean
) {
  if (predictor === PREDICTOR_HORIZONTAL) {
    const view = new DataView(row.buffer, row.byteOffset, row.byteLength);
    const bytesPerPixel = samplesPerPixel * 4;

    for (let i = bytesPerPixel; i < row.length; i += 4) {
      const left = view.getUint32(i - bytesPerPixel, littleEndian);

      view.setUint32(i, view.getUint32(i, littleEndian) + left, littleEndian);
    }

    return;
  }

  const bytes = row.slice();
  const samples = row.length / 4;

  for (let i = samplesPerPixel; i < bytes.length; i++) {
    bytes[i] = bytes[i]! + bytes[i - samplesPerPixel]!;
  }

  for (let i = 0; i < samples; i++) {
    for (let byte = 0; byte < 4; byte++) {
      row[i * 4 + (littleEndian ? 3 - byte : byte)] =
        bytes[byte * samples + i]!;
    }
  }
}

/**
 * Decode a page that passes hasPredicted32BitSamples. The rows of a tile are
 * predicted over the width of the tile, including the part that is outside of
 * the image, so undo the predictor before the strips or tiles are put together.
 */
function decodePredicted32Bit(
  data: Buffer,
  page: IFD,
  width: number,
  height: number
) {
  const predictor = getTagValue(page, 317)!;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;
  const littleEndian = data[0] === 0x49;
  const isTiled = page.t322 !== undefined;
  const chunkWidth = isTiled ? getTagValue(page, 322)! : width;
  const chunkHeight = isTiled
    ? getTagValue(page, 323)!
    : Math.min(getTagValue(page, 278) ?? height, height);
  const offsets = page[isTiled ? "t324" : "t273"] as number[];
  const byteCounts = page[isTiled ? "t325" : "t279"] as number[];
  const columns = Math.ceil(width / chunkWidth);
  const chunks = columns * Math.ceil(height / chunkHeight);
  const bytesPerPixel = samplesPerPixel * 4;
  const chunkBytesPerRow = chunkWidth * bytesPerPixel;
  const pixels = new Uint8Array(width * height * bytesPerPixel);

  for (let i = 0; i < Math.min(offsets.length, chunks); i++) {
    // utif2 copies all the data it's given, so only pass it this strip or tile
    const stored = data.subarray(offsets[i], offsets[i]! + byteCounts[i]!);
    const chunk = {
      t256: [chunkWidth],
      t257: [chunkHeight],
      t258: page.t258,
      t259: page.t259,
      t273: [0],
      t277: [samplesPerPixel],
      t279: [stored.length],
      t317: [PREDICTOR_NONE],
    } as Partial<IFD> as IFD;

    utif.decodeImage(stored, chunk);

    const left = (i % columns) * chunkWidth;
    const top = Math.floor(i / columns) * chunkHeight;
    const rows = Math.min(chunkHeight, height - top);
    const bytesPerRow = Math.min(chunkWidth, width - left) * bytesPerPixel;

    for (let y = 0; y < rows; y++) {
      const start = y * chunkBytesPerRow;
      const row = chunk.data.subarray(start, start + chunkBytesPerRow);

      undoPredictor(row, predictor, samplesPerPixel, littleEndian);
      pixels.set(
        row.subarray(0, bytesPerRow),
        ((top + y) * width + left) * bytesPerPixel
      );
    }
  }

  page.width = width;
  page.height = height;
  page.data = pixels;
}

/** Decode the samples of a page or plane that utif2 can lay out itself */
function decodeSamples(data: Buffer, page: IFD, width: number, height: number) {
  if (hasPredicted32BitSamples(page)) {
    decodePredicted32Bit(data, page, width, height);
  } else {
    utif.decodeImage(data, page);
  }
}

/**
 * PlanarConfiguration 2 stores each sample in its own strips or tiles: all of
 * the red ones, then all of the green ones and so on. utif2 ignores the tag and
 * reads them as interleaved pixels. Decode each plane as an image with one
 * sample per pixel instead, and interleave them into the layout that utif2
 * decodes other images to.
 */
function decodePlanes(data: Buffer, page: IFD, width: number, height: number) {
  const bitsPerSample = getTagValue(page, 258) ?? 1;
  const samplesPerPixel = getTagValue(page, 277) ?? 1;

  if (bitsPerSample % 8 !== 0) {
    throw new Error(
      `Unsupported planar TIFF bits per sample ${bitsPerSample}, only whole bytes are supported`
    );
  }

  // utif2 expands a JPEG with one component to RGB, which doesn't fit a plane
  if (getTagValue(page, 259) === COMPRESSION_JPEG) {
    throw new Error("JPEG compressed planar TIFFs aren't supported");
  }

  const bytesPerSample = bitsPerSample / 8;
  const bytesPerPixel = bytesPerSample * samplesPerPixel;
  const pixels = new Uint8Array(width * height * bytesPerPixel);

  for (let sample = 0; sample < samplesPerPixel; sample++) {
    const plane = {
      ...page,
      t258: [bitsPerSample],
      t262: [PHOTOMETRIC_BLACK_IS_ZERO],
      t277: [1],
      t284: [PLANAR_CONFIGURATION_CONTIG],
    } as IFD;

    // The offsets and byte counts of the strips or tiles
    for (const tag of ["t273", "t279", "t324", "t325"]) {
      const values = page[tag] as number[] | undefined;

      if (values) {
        const count = values.length / samplesPerPixel;

        if (!Number.isInteger(count)) {
          throw new Error(
            `Invalid planar TIFF: ${values.length} strips or tiles can't be split into ${samplesPerPixel} planes`
          );
        }

        plane[tag] = values.slice(sample * count, (sample + 1) * count);
      }
    }

    decodeSamples(data, plane, width, height);

    for (let i = 0; i < width * height; i++) {
      for (let byte = 0; byte < bytesPerSample; byte++) {
        pixels[i * bytesPerPixel + sample * bytesPerSample + byte] =
          plane.data[i * bytesPerSample + byte]!;
      }
    }
  }

  page.width = width;
  page.height = height;
  page.data = pixels;
}

/**
 * utif2 leaves 32 bit samples in the byte order of the file. toRGBA8 then
 * reads grayscale as little endian, and takes RGB for big endian only if
 * that gives a negative number, which also swaps the bytes of little endian
 * images with negative samples. Store float samples as little endian and
 * clamp them to the 0 to 1 that toRGBA8 converts, so there's nothing left to
 * guess, and no grayscale sample that wraps around.
 */
function normalizeFloatSamples(data: Buffer, page: IFD) {
  if (
    getTagValue(page, 258) !== 32 ||
    getTagValue(page, 339) !== SAMPLE_FORMAT_FLOAT
  ) {
    return;
  }

  const littleEndian = data[0] === 0x49;
  const samples = page.data;
  const view = new DataView(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength
  );

  for (let offset = 0; offset + 4 <= samples.length; offset += 4) {
    const value = view.getFloat32(offset, littleEndian);

    // NaN isn't greater than 0 either
    view.setFloat32(offset, value > 0 ? Math.min(value, 1) : 0, true);
  }
}

/** The width and height of a page, as decoded by utif2 */
function getPageSize(page: IFD) {
  if (!page.t256) {
    throw new Error("No image width found in TIFF");
  }

  if (!page.t257) {
    throw new Error("No image height found in TIFF");
  }

  return {
    width: getDimensionValue(page.t256),
    height: getDimensionValue(page.t257),
  };
}

/** Decode the pixels of a page that has passed validatePage */
function decodePage(data: Buffer, page: IFD): Bitmap {
  const { width, height } = getPageSize(page);

  if (
    getTagValue(page, 284) === PLANAR_CONFIGURATION_SEPARATE &&
    (getTagValue(page, 277) ?? 1) > 1
  ) {
    decodePlanes(data, page, width!, height!);
  } else if (isGrayJpeg(page)) {
    decodeGrayJpeg(data, page);
  } else if (isFourSampleJpeg(page)) {
    decodeFourSampleJpeg(data, page, width!, height!);
  } else {
    decodeSamples(data, page, width!, height!);
  }

  normalizeFloatSamples(data, page);

  const photometric = getTagValue(page, 262);

  if (
    photometric === PHOTOMETRIC_RGB &&
    getTagValue(page, 338) === EXTRA_SAMPLES_ASSOCIATED_ALPHA
  ) {
    unpremultiplyRgb(page);
  }

  const rgba =
    photometric === PHOTOMETRIC_CMYK
      ? cmykToRGBA8(page)
      : isGrayToConvert(page)
        ? grayToRGBA8(page)
        : utif.toRGBA8(page);

  return {
    data: Buffer.from(rgba),
    width,
    height,
  } as Bitmap;
}

/** Read the IFDs of the first `maxPages` pages and check their sizes */
function readPages(data: Buffer, maxResolutionInMP: number, maxPages: number) {
  validateIfds(data);

  // Maker notes aren't needed, and utif2 parses them without the checks above
  const ifds = (
    utif.decode as (
      buffer: Buffer,
      options: { parseMN: boolean; debug: boolean }
    ) => IFD[]
  )(data, { parseMN: false, debug: false });
  const pages = ifds.slice(0, maxPages);

  if (!pages[0]) {
    throw new Error("No page found in TIFF");
  }

  let pixels = 0;

  for (const page of pages) {
    const { width, height } = getPageSize(page);

    validatePage(data, page, width, height, maxResolutionInMP);
    pixels += width! * height!;

    if (pixels > maxResolutionInMP * 1_000_000) {
      throw new Error(
        `TIFF pages together exceed the maximum resolution of ${maxResolutionInMP} megapixels. Decode fewer pages with maxFrames, or raise maxResolutionInMP`
      );
    }
  }

  return pages;
}

export default function tiff() {
  return {
    mime: "image/tiff",
    encode: (bitmap) => {
      // utif2 writes ExtraSamples as 1, associated (premultiplied) alpha, but
      // the colors aren't premultiplied. Its types want a decoded IFD, but it
      // writes every key as a tag, so only the tags to change are passed.
      const tiff = utif.encodeImage(bitmap.data, bitmap.width, bitmap.height, {
        t338: [2],
      } as Partial<IFD> as IFD);
      return Buffer.from(tiff);
    },
    decode: (data, { maxResolutionInMP = 100 }: DecodeTiffOptions = {}) =>
      // Only the first page is returned, so only decode that one
      decodePage(data, readPages(data, maxResolutionInMP, 1)[0]!),
    /**
     * Decode every page of a multi-page TIFF. Pages can have different sizes.
     * `maxResolutionInMP` limits the size of all pages together.
     */
    decodeFrames: (
      data,
      { maxResolutionInMP = 100 }: DecodeTiffOptions = {},
      { maxFrames = Infinity }: DecodeFramesOptions = {}
    ) => ({
      frames: readPages(data, maxResolutionInMP, maxFrames).map((page) => ({
        bitmap: decodePage(data, page),
      })),
    }),
    /**
     * Encode a multi-page TIFF with a page for each frame. Pages can have
     * different sizes, and are stored as uncompressed RGBA.
     */
    encodeFrames: (frames) => {
      if (frames.length === 0) {
        throw new Error("Can't encode a TIFF without pages");
      }

      for (const { bitmap } of frames) {
        if (bitmap.width <= 0 || bitmap.height <= 0) {
          throw new Error(
            `Invalid TIFF dimensions ${bitmap.width}x${bitmap.height}`
          );
        }
      }

      const tiff = writeTiff(frames.map(({ bitmap }) => bitmap));

      return Buffer.from(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    },
  } satisfies Format<"image/tiff", undefined, DecodeTiffOptions>;
}
