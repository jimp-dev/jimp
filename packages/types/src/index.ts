import { z } from "zod";

/**
 * How `getPixelIndex` (and plugins like `convolution`) handle coordinates
 * outside the image.
 */
export enum Edge {
  /** Use the nearest edge pixel */
  EXTEND = 1,
  /** Wrap around to the other side of the image */
  WRAP = 2,
  /** There is no pixel: `getPixelIndex` returns -1 */
  CROP = 3,
}

export interface Bitmap {
  data: Buffer;
  width: number;
  height: number;
}

/** One frame of an animated image, or one page of a multi-page image */
export interface BitmapFrame {
  bitmap: Bitmap;
  /**
   * How long the frame is shown before the next one, in milliseconds.
   * Undefined for formats without timing, like TIFF pages.
   */
  delay?: number;
}

/** Every frame of an animated or multi-page image */
export interface DecodedFrames {
  /**
   * The frames in order. Each is a complete image: frames that only update
   * part of an animation have already been drawn over the previous ones.
   */
  frames: BitmapFrame[];
  /**
   * How many times an animation repeats after it first plays, 0 for forever.
   * `null` when the image says nothing, so it plays once. Undefined for
   * formats without animation.
   */
  loop?: number | null;
}

/** Options for `decodeFrames` that apply to every format */
export interface DecodeFramesOptions {
  /**
   * Only decode this many frames, from the start.
   * @default Infinity
   */
  maxFrames?: number;
}

export interface Format<
  Mime extends string = string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ExportOptions extends Record<string, any> | undefined = undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  DecodeOptions extends Record<string, any> | undefined = undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  EncodeFramesOptions extends Record<string, any> | undefined = undefined,
> {
  mime: Mime;
  /**
   * Whether the format stores alpha. Unless it's `true`, images are drawn over
   * their `background` before `encode`. With `false` the result is also made
   * opaque, by drawing it over black.
   */
  hasAlpha?: boolean;
  /**
   * Recognises the format's encoded data, for formats `file-type` can't
   * identify, like text-based ones. Only called when `file-type` finds no
   * format that can decode the data, in the order the formats were given.
   * Keep it cheap: look at the start of the data instead of parsing all of it.
   */
  detect?: (data: Buffer) => boolean;
  encode: (image: Bitmap, options?: ExportOptions) => Promise<Buffer> | Buffer;
  decode: (data: Buffer, options?: DecodeOptions) => Promise<Bitmap> | Bitmap;
  /**
   * Decodes every frame of an animated or multi-page image. Formats without
   * it only have one frame, which `decode` returns.
   */
  decodeFrames?: (
    data: Buffer,
    options?: DecodeOptions,
    framesOptions?: DecodeFramesOptions
  ) => Promise<DecodedFrames> | DecodedFrames;
  /** Encodes an animated or multi-page image */
  encodeFrames?: (
    frames: BitmapFrame[],
    options?: EncodeFramesOptions
  ) => Promise<Buffer> | Buffer;
}

/** The colour spaces jimp can create images in and convert to */
export type ColorSpaceName = "srgb" | "display-p3";

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

export interface RGBAColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

// Typed so the schema accepts any Uint8Array (`Uint8Array<ArrayBufferLike>`).
// `z.instanceof(Uint8Array)` infers `Uint8Array<ArrayBuffer>`, which a Buffer
// isn't assignable to.
const Uint8ArraySchema = z.instanceof(
  Uint8Array as new (...args: unknown[]) => Uint8Array,
);

export const JimpClassSchema = z.object({
  bitmap: z.object({
    // Buffer is a Uint8Array subclass, and the Buffer global isn't available everywhere
    data: Uint8ArraySchema,
    width: z.number(),
    height: z.number(),
  }),
  iccProfile: Uint8ArraySchema.optional(),
});

export interface JimpClass {
  background: number;
  bitmap: Bitmap;
  /**
   * The ICC colour profile of the image's pixels, or undefined for sRGB.
   * See `getColorSpace` in `@jimp/utils`.
   */
  iccProfile?: Buffer;

  getPixelIndex: (x: number, y: number, edgeHandling?: Edge) => number;
  getPixelColor: (x: number, y: number) => number;
  setPixelColor: (hex: number, x: number, y: number) => JimpClass;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scan(f: (x: number, y: number, idx: number) => any): JimpClass;
  scan(
    x: number,
    y: number,
    w: number,
    h: number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cb: (x: number, y: number, idx: number) => any
  ): JimpClass;
  scan(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    x: number | ((x: number, y: number, idx: number) => any),
    y?: number,
    w?: number,
    h?: number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    f?: (x: number, y: number, idx: number) => any
  ): JimpClass;
}
