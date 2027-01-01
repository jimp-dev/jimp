import { Buffer } from "buffer";
import {
  Bitmap,
  ColorSpaceName,
  Format,
  JimpClass,
  Edge,
} from "@jimp/types";
import {
  COLOR_SPACES,
  createColorConverter,
  cssColorToHex,
  DISPLAY_P3_PROFILE,
  getColorSpace,
  intToRGBA,
  rgbaToInt,
  scan,
  scanIterator,
  SRGB,
} from "@jimp/utils";
import { hasFileSystem, readFile, writeFile } from "@jimp/file-ops";
import mime from "mime/lite.js";
import Mime from "mime/Mime.js";

import { composite, CompositeSource } from "./utils/composite.js";
import { BlendMode } from "./index.js";
import {
  readExif,
  getExifOrientation,
} from "./utils/image-bitmap.js";
import { copyExif, writeJpegExif } from "./utils/exif.js";
import {
  ICC_MIME_TYPES,
  readIccProfile,
  writeIccProfile,
} from "./utils/icc.js";

const emptyBitmap: Bitmap = {
  data: Buffer.alloc(0),
  width: 0,
  height: 0,
};

/**
 * Prepare a Buffer object from the arrayBuffer.
 */
function bufferFromArrayBuffer(arrayBuffer: ArrayBuffer) {
  const buffer = Buffer.alloc(arrayBuffer.byteLength);
  const view = new Uint8Array(arrayBuffer);

  for (let i = 0; i < buffer.length; ++i) {
    buffer[i] = view[i]!;
  }

  return buffer;
}

/** Encoded image data that `Jimp.read` and `Jimp.fromBuffer` accept */
export type ImageInput = Buffer | ArrayBuffer | ArrayBufferView | Blob;

/** Get a Buffer of encoded image data, without copying it where possible */
async function toBuffer(input: ImageInput) {
  if (Buffer.isBuffer(input)) {
    return input;
  }

  if (input instanceof ArrayBuffer) {
    return bufferFromArrayBuffer(input);
  }

  // Uint8Array, DataView, a Node Buffer when a Buffer polyfill is used, ...
  if (ArrayBuffer.isView(input)) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }

  if (typeof Blob !== "undefined" && input instanceof Blob) {
    return bufferFromArrayBuffer(await input.arrayBuffer());
  }

  throw new Error(
    "Expected image data as a Buffer, ArrayBuffer, Uint8Array (or other ArrayBuffer view) or Blob"
  );
}

/**
 * Extensions mime/lite doesn't know, because they're registered under a
 * different MIME type than the one file-type detects (and formats use), e.g.
 * image/vnd.microsoft.icon for ICO files, or are newer than its database,
 * like JPEG XL
 */
const unregisteredMime = new Mime({
  "image/x-icon": ["ico"],
  "image/jxl": ["jxl"],
});

/** Strings that are fetched rather than read from the file system */
const URL_PATTERN = /^(https?|data|blob):/i;

/** The longest delay timers take. They fire at once for a longer one. */
const MAX_TIMEOUT = 2 ** 31 - 1;

/** Read a file path or fetch a URL. Other input is returned as is. */
async function loadInput(
  url: string | ImageInput,
  options?: ReadUrlOptions
): Promise<ImageInput> {
  if (typeof url !== "string") {
    return url;
  }

  if (hasFileSystem && !URL_PATTERN.test(url)) {
    return readFile(url);
  }

  // It can be null in JavaScript
  return fetchInput(url, options ?? {});
}

/** Fetch a URL, within the limits of `ReadUrlOptions` */
async function fetchInput(
  url: string,
  { maxBytes = Infinity, timeout }: ReadUrlOptions
) {
  if (!(maxBytes > 0)) {
    throw new Error("maxBytes must be more than 0");
  }

  if (
    timeout !== undefined &&
    !(Number.isInteger(timeout) && timeout > 0 && timeout <= MAX_TIMEOUT)
  ) {
    throw new Error(
      `timeout must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT}`
    );
  }

  // It covers the body too, so a server can't keep the download open
  const signal =
    timeout === undefined ? undefined : AbortSignal.timeout(timeout);
  // A data URL can be as long as the image
  const name = url.length > 200 ? `${url.slice(0, 200)}...` : url;
  const timeoutMessage = `Fetching ${name} took longer than the ${timeout} ms set by timeout`;
  let response: Response;

  try {
    response = await fetch(url, { signal });
  } catch {
    throw new Error(
      signal?.aborted
        ? timeoutMessage
        : `Could not load Buffer from URL: ${url}`
    );
  }

  if (!response.ok) {
    void cancel(response.body);
    throw new Error(`HTTP Status ${response.status} for url ${url}`);
  }

  let data: Buffer | undefined;

  try {
    data = await readBody(response, maxBytes);
  } catch {
    throw new Error(
      signal?.aborted ? timeoutMessage : `Could not load Buffer from ${url}`
    );
  }

  if (!data) {
    throw new Error(
      `The file at ${name} is over the limit of ${maxBytes} bytes set by maxBytes`
    );
  }

  return data;
}

/**
 * Read the body of a response. Stops the download and returns undefined if
 * it's over `maxBytes`.
 */
async function readBody(response: Response, maxBytes: number) {
  const { body } = response;

  // Only a hint: it can be missing, and it's the size before decompression
  if (Number(response.headers?.get("Content-Length")) > maxBytes) {
    void cancel(body);
    return undefined;
  }

  // Without a limit there's nothing to count. The body of a fetch polyfill can
  // be missing or a Node.js stream.
  if (maxBytes === Infinity || typeof body?.getReader !== "function") {
    const data = await response.arrayBuffer();

    return data.byteLength > maxBytes ? undefined : bufferFromArrayBuffer(data);
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    size += value.byteLength;

    if (size > maxBytes) {
      void cancel(reader);
      return undefined;
    }

    chunks.push(value);
  }

  const data = Buffer.alloc(size);
  let offset = 0;

  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return data;
}

/** Stop a download. Not awaited, so it can't hide or delay the original error. */
async function cancel(stream: { cancel?: () => unknown } | null) {
  try {
    await stream?.cancel?.();
  } catch {
    // There's nothing left to stop
  }
}

async function detectFileTypeFromBuffer(buffer: Buffer | ArrayBuffer) {
  const { fileTypeFromBuffer } = await import("file-type");
  return fileTypeFromBuffer(
    buffer instanceof ArrayBuffer
      ? buffer
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  );
}

export { getExifOrientation } from "./utils/image-bitmap.js";
export { composite } from "./utils/composite.js";
export type { CompositeSource } from "./utils/composite.js";
export type { ColorSpaceName } from "@jimp/types";
export * from "./utils/constants.js";

/**
 * Raw RGBA pixel data, 4 bytes per pixel.
 * `data` can be a Buffer, any Uint8Array (or a view into part of one),
 * a Uint8ClampedArray, or an array of 0xRRGGBBAA numbers.
 * An `ImageData` from a canvas fits this shape, so it can be passed directly.
 */
export interface RawImageData {
  width: number;
  height: number;
  data: Buffer | Uint8Array | Uint8ClampedArray | number[];
  /**
   * The colour space the pixel data is in.
   * @default "srgb"
   */
  colorSpace?: ColorSpaceName;
}

/**
 * Convert raw pixel data to the Buffer that Jimp stores.
 * A Buffer is used as is unless `copy` is set.
 * Any other data is always copied into a new Buffer. Typed arrays usually
 * belong to something the caller keeps using, such as a canvas's ImageData.
 * If Jimp shared that memory, methods that edit pixels in place would change
 * it but methods that replace the bitmap (resize, crop, ...) wouldn't.
 */
function toBitmapData(data: RawImageData["data"], copy: boolean) {
  if (Buffer.isBuffer(data)) {
    return copy ? Buffer.from(data) : data;
  }

  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) {
    // Only copy the view's own bytes, not the whole ArrayBuffer it sits in
    return Buffer.from(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    );
  }

  if (Array.isArray(data)) {
    return Buffer.concat(
      data.map((hex) => Buffer.from(hex.toString(16).padStart(8, "0"), "hex"))
    );
  }

  throw new Error(
    "data must be a Buffer, Uint8Array, Uint8ClampedArray or an array of numbers"
  );
}

/**
 * Check raw image data and convert it to a Bitmap.
 * A bitmap whose data is already a Buffer is returned as is unless `copy` is set.
 */
function toBitmap(bitmap: RawImageData, copy: boolean): Bitmap {
  const { width, height } = bitmap;

  if (typeof height !== "number" || typeof width !== "number") {
    throw new Error("bitmap must have width and height");
  }

  const data = toBitmapData(bitmap.data, copy);
  const expectedLength = width * height * 4;

  // Exactly, not "at least": like ImageData, extra bytes almost always mean
  // the width, height or row stride is wrong. They'd also be read by code
  // that loops over data.length.
  if (data.length !== expectedLength) {
    throw new Error(
      `bitmap data is ${data.length} bytes, but a ${width}x${height} RGBA image needs exactly ${expectedLength} (width * height * 4)`
    );
  }

  return data === bitmap.data ? (bitmap as Bitmap) : { data, width, height };
}

/**
 * Instead of loading an image into an instance you can initialize a new Jimp instance with a empty bitmap.
 */
export interface JimpSimpleConstructorOptions {
  height: number;
  width: number;
  /**
   * Initialize the image with a color for each pixel.
   * A CSS color string is converted to the image's `colorSpace`, a number is
   * used as the pixel value.
   */
  color?: number | string;
  /**
   * The colour space of the image's pixels. Display P3 images can hold more
   * saturated colours than sRGB ones, and are written with a Display P3 ICC
   * profile.
   * @default "srgb"
   */
  colorSpace?: ColorSpaceName;
}

/** The ICC profile jimp writes for a colour space, undefined for sRGB */
function profileForColorSpace(colorSpace: ColorSpaceName = "srgb") {
  if (!(colorSpace in COLOR_SPACES)) {
    throw new Error(
      `Unknown color space "${colorSpace}", expected "srgb" or "display-p3"`
    );
  }

  return colorSpace === "display-p3" ? DISPLAY_P3_PROFILE : undefined;
}

export type JimpConstructorOptions = RawImageData | JimpSimpleConstructorOptions;

/** Converts a jimp plugin function to a Jimp class method */
type JimpInstanceMethod<ClassInstance, MethodMap, Method> =
  Method extends JimpChainableMethod<infer Args>
    ? (
        ...args: Args
      ) => ClassInstance & JimpInstanceMethods<ClassInstance, MethodMap>
    : Method extends JimpMethod<infer Args, infer Return>
      ? (...args: Args) => Return
      : never;

/** Converts a Record of jimp plugin functions to a Record of Jimp class methods */
export type JimpInstanceMethods<ClassInstance, MethodMap> = {
  [Key in keyof MethodMap]: JimpInstanceMethod<
    ClassInstance,
    MethodMap,
    MethodMap[Key]
  >;
};

/** A Jimp instance method that can be chained. */
type JimpChainableMethod<
  Args extends any[] = any[],
  J extends JimpClass = JimpClass,
> = (img: J, ...args: Args) => J;

/** A Jimp instance method that returns anything. */
type JimpMethod<
  Args extends any[] = any[],
  ReturnType = any,
  J extends JimpClass = JimpClass,
> = (img: J, ...args: Args) => ReturnType;

export interface JimpPlugin {
  [key: string]: JimpChainableMethod | JimpMethod;
}

/**
 * An error `apply` throws for one of the edits. `editIndex` is the edit's
 * position in the list, so code that sends edits elsewhere (like
 * `@jimp/worker`) can report it without parsing the message.
 */
function editError(editIndex: number, message: string, cause?: unknown) {
  const error = new Error(
    message,
    cause === undefined ? undefined : { cause }
  ) as Error & { editIndex: number };

  error.editIndex = editIndex;

  return error;
}

/** Methods every Jimp class has, which `apply` can't run */
type CoreMethodName =
  | keyof JimpClass
  | "apply"
  | "clone"
  | "composite"
  | "toColorSpace";

type PluginMethodName<Image> = Exclude<keyof Image, CoreMethodName>;

/**
 * One edit for `image.apply`: the name of a plugin method that changes the
 * image, followed by its arguments, e.g. `["resize", { w: 100 }]`.
 */
export type JimpEdit<Image> = {
  [Key in PluginMethodName<Image>]: Image[Key] extends (
    ...args: infer Args
  ) => infer Return
    ? Return extends JimpClass
      ? [Key, ...Args]
      : never
    : never;
}[PluginMethodName<Image>];

type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (
  k: infer I
) => void
  ? I
  : never;

type Constructor<T> = new (...args: any[]) => T;

type JimpFormat<
  MimeType extends string = string,
  EncodeOptions extends Record<string, any> | undefined = undefined,
  DecodeOptions extends Record<string, any> | undefined = undefined,
  T extends Format<MimeType, EncodeOptions, DecodeOptions> = Format<
    MimeType,
    EncodeOptions,
    DecodeOptions
  >,
> = () => T;

// The helpers below are exported so that .d.ts files of packages using
// `createJimp` (like `jimp`) can refer to them by name. If tsc can't name them
// it expands them into a separate copy for each place the class type is
// repeated, and TypeScript treats those copies as unrelated types.
export type CreateMimeTypeToExportOptions<T extends Format<string, any>> =
  T extends Format<infer M, infer O> ? Record<M, DeclaredOptions<O>> : never;
/**
 * The encode options of a format. Formats whose encode doesn't take options
 * (GIF, TIFF, BMP) are inferred as `Record<string, any>`, which would accept
 * anything, so they take none. Options typed as `any`, e.g. because a
 * format's `.d.ts` refers to a type that doesn't resolve, take any options
 * rather than none, so users aren't blocked by a broken declaration.
 */
type DeclaredOptions<O> = 0 extends 1 & O
  ? Record<string, unknown>
  : string extends keyof NonNullable<O>
    ? undefined
    : O;
export type CreateMimeTypeToDecodeOptions<T extends Format<string, any>> =
  T extends Format<infer M, any, infer O> ? Record<M, O> : never;

/** Options for `Jimp.read` and `Jimp.fromBuffer` that apply to every format */
export interface ReadOptions {
  /**
   * Rotate and flip the pixels to match the EXIF Orientation tag of a JPEG,
   * as cameras store photos sideways and set the tag instead of rotating
   * them. The tag is then set to 1, so it isn't applied twice.
   *
   * With `false` the pixels and the tag are kept as stored, so
   * `getExifOrientation(image)` returns the original orientation and writing
   * with `exif: true` keeps it, leaving viewers to rotate the image.
   * @default true
   */
  exifRotate?: boolean;
}
/** Options for `Jimp.read` and `Jimp.readFrames` when they fetch a URL */
export interface ReadUrlOptions {
  /**
   * The largest file to download, in bytes. The download stops as soon as
   * it's over the limit, unless `fetch` is a polyfill without web streams.
   * Jimp sets no limit by default.
   */
  maxBytes?: number;
  /**
   * How long the whole download can take, in milliseconds. Jimp sets no
   * limit by default.
   */
  timeout?: number;
}

/**
 * The options `Jimp.read` and `Jimp.fromBuffer` take: `ReadOptions` and each
 * format's decode options under its MIME type. `Jimp.read` takes
 * `ReadUrlOptions` too. Takes the result of `CreateMimeTypeToDecodeOptions`.
 */
export type CreateReadOptions<MimeTypeToDecodeOptions> = ReadOptions &
  Partial<UnionToIntersection<MimeTypeToDecodeOptions>>;

/** Options for `Jimp.readFrames` and `Jimp.fromBufferFrames` */
export interface ReadFramesOptions extends ReadOptions {
  /**
   * Only decode this many frames (or pages), from the start. Use it to read
   * the start of a long animation without decoding all of it.
   * @default Infinity
   */
  maxFrames?: number;
}
/**
 * The options `Jimp.readFrames` and `Jimp.fromBufferFrames` take:
 * `ReadFramesOptions` and each format's decode options under its MIME type.
 * `Jimp.readFrames` takes `ReadUrlOptions` too.
 */
export type CreateReadFramesOptions<MimeTypeToDecodeOptions> =
  ReadFramesOptions & Partial<UnionToIntersection<MimeTypeToDecodeOptions>>;

/** One frame of an animated image, or one page of a multi-page image */
export interface JimpFrame<Image = JimpClass> {
  image: Image;
  /**
   * How long the frame is shown before the next one, in milliseconds.
   * Undefined for formats without timing, like TIFF pages and single-frame
   * formats.
   */
  delay?: number;
}

/** What `Jimp.readFrames` and `Jimp.fromBufferFrames` return */
export interface JimpFrames<Image = JimpClass> {
  /**
   * Every frame, in order. Each is a complete image: GIF frames that only
   * update part of the animation are drawn over the previous ones,
   * following their disposal methods.
   */
  frames: JimpFrame<Image>[];
  /**
   * How many times a GIF animation repeats after it first plays, 0 for
   * forever, or `null` when the GIF has no loop count, so it plays once.
   * Undefined for other formats.
   */
  loop?: number | null;
}

/** A frame for `Jimp.encodeFrames`: an image, or an image and its delay */
export type FrameInput = JimpClass | JimpFrame;

/**
 * The options `Jimp.encodeFrames` takes for each format: its `encodeFrames`
 * options, or for formats that only have one frame, its encode options.
 */
export type CreateMimeTypeToEncodeFramesOptions<T extends Format<string, any>> =
  T extends Format<infer M, infer O, any, infer F>
    ? Record<
        M,
        T extends { encodeFrames: any }
          ? DeclaredOptions<F>
          : DeclaredOptions<O>
      >
    : never;
export type GetOptionsForMimeType<Mime extends string, MimeTypeMap> =
  MimeTypeMap extends Record<Mime, infer O> ? O : never;
type ExportOptions<MimeTypeMap> =
  MimeTypeMap extends Record<string, infer O> ? O : never;

type MimeToExtension<M extends string> = `${string}/${M}`;
export type CreateExtensionToMimeType<M extends string> =
  M extends MimeToExtension<infer E> ? Record<E, M> : never;
export type GetMimeTypeForExtension<Mime extends string, MimeTypeMap> =
  MimeTypeMap extends Record<Mime, infer M> ? M : never;

/** The file extension of a path, e.g. "png" for "./output/image.png" */
export type PathExtension<Path extends string> =
  Path extends `${string}.${infer Rest}`
    ? [PathExtension<Rest>] extends [never]
      ? Rest
      : PathExtension<Rest>
    : never;
/** Extensions `mime` maps to a type with a differently spelled subtype */
type ExtensionAliases =
  | Record<"jpg" | "jpe", "image/jpeg">
  | Record<"tif", "image/tiff">
  | Record<"ico", "image/x-icon">
  | Record<"svg", "image/svg+xml">;
type OrIfNever<T, Fallback> = [T] extends [never] ? Fallback : T;
/**
 * The options `write` takes for a path: those of the format its extension
 * maps to, or those of every format when that isn't known, e.g. for a
 * `string` from `path.join` or an extension no format handles.
 */
export type GetOptionsForPath<
  Path extends string,
  ExtensionToMimeType,
  MimeTypeToExportOptions,
> = string extends Path
  ? ExportOptions<MimeTypeToExportOptions>
  : OrIfNever<
      GetOptionsForMimeType<
        GetMimeTypeForExtension<
          Lowercase<PathExtension<Path>>,
          ExtensionToMimeType | ExtensionAliases
        > &
          string,
        MimeTypeToExportOptions
      >,
      ExportOptions<MimeTypeToExportOptions>
    >;

/**
 * Create a Jimp class that support the given image formats and methods
 */
export function createJimp<
  Methods extends JimpPlugin[],
  Formats extends JimpFormat[],
>({
  plugins: pluginsArg,
  formats: formatsArg,
}: {
  /** Plugins that add methods to the created Jimp class */
  plugins?: Methods;
  /** Image formats the Jimp class should support */
  formats?: Formats;
} = {}) {
  type ExtraMethodMap = JimpInstanceMethods<
    InstanceType<typeof CustomJimp>,
    UnionToIntersection<Methods[number]>
  >;
  /** The image type made by the constructor, static readers and chainable methods */
  type Instance = InstanceType<typeof CustomJimp> & ExtraMethodMap;
  type SupportedMimeTypes = ReturnType<Formats[number]>["mime"];
  type MimeTypeToExportOptions = CreateMimeTypeToExportOptions<
    ReturnType<Formats[number]>
  >;
  type MimeTypeToDecodeOptions = CreateMimeTypeToDecodeOptions<
    ReturnType<Formats[number]>
  >;
  type JimpReadOptions = CreateReadOptions<MimeTypeToDecodeOptions>;
  type JimpReadFramesOptions = CreateReadFramesOptions<MimeTypeToDecodeOptions>;
  type MimeTypeToEncodeFramesOptions = CreateMimeTypeToEncodeFramesOptions<
    ReturnType<Formats[number]>
  >;
  type ExtensionToMimeType = CreateExtensionToMimeType<SupportedMimeTypes>;

  const plugins = pluginsArg || [];
  const formats = (formatsArg || []).map((format) => format());
  const pluginMethodNames = new Set(plugins.flatMap(Object.keys));

  /** Find the format of encoded image data */
  async function detectFormat(buffer: Buffer) {
    const mime = (await detectFileTypeFromBuffer(buffer))?.mime;
    const format =
      formats.find((format) => format.mime === mime) ??
      // Text-based formats like SVG, which file-type finds nothing (or
      // application/xml) for
      formats.find((format) => format.detect?.(buffer));

    if (!format && !mime) {
      throw new Error("Could not find MIME for Buffer");
    }

    if (!format || !format.decode) {
      throw new Error(`Mime type ${mime} does not support decoding`);
    }

    return format;
  }

  /**
   * Set the MIME type, EXIF data and ICC profile of a decoded image.
   * `iccProfile` is the result of `readIccProfile` on the same data, read by
   * the caller so the frames of an animation can share one read. It isn't a
   * default parameter: a missing profile is `undefined`, which would read the
   * data again for every frame.
   */
  function readMetadata(
    image: InstanceType<typeof CustomJimp>,
    format: Format<any>,
    buffer: Buffer,
    options: ReadOptions | undefined,
    iccProfile: Buffer | undefined
  ) {
    image.mime = format.mime;
    readExif(image, buffer, { rotate: options?.exifRotate ?? true });
    image.iccProfile = iccProfile;
  }

  /** A colour drawn over opaque black */
  function overBlack(color: number) {
    const { r, g, b, a } = intToRGBA(color);
    const over = (value: number) => Math.round((value * a) / 255);

    return rgbaToInt(over(r), over(g), over(b), 255);
  }

  /**
   * The pixels to encode an image with: composited over its background for
   * formats without alpha, and converted to sRGB unless the image's ICC
   * profile will be written. The image itself isn't changed.
   */
  function toOutputBitmap(
    image: JimpClass,
    format: Format<any>,
    writeProfile: boolean
  ): Bitmap {
    let bitmap = image.bitmap;

    if (!format.hasAlpha) {
      const background = new CustomJimp({
        width: bitmap.width,
        height: bitmap.height,
        // A format that can't store alpha drops it, so what's left of it has to
        // be drawn into the colours. Black is what a canvas uses for this too.
        // GIF and TIFF don't set `hasAlpha`, but do store transparency.
        color:
          format.hasAlpha === false
            ? overBlack(cssColorToHex(image.background || 0))
            : image.background,
      });
      // The background is a pixel value in the image's colour space too
      background.iccProfile = image.iccProfile;

      composite(background, image);
      bitmap = background.bitmap;
    }

    // Output without the profile would be shown as sRGB, so convert it
    const toSrgb = writeProfile
      ? undefined
      : createColorConverter(getColorSpace(image), SRGB);

    if (toSrgb) {
      if (bitmap === image.bitmap) {
        bitmap = { ...bitmap, data: Buffer.from(bitmap.data) };
      }

      toSrgb(bitmap.data);
    }

    return bitmap;
  }

  /** Check the frames passed to `encodeFrames` */
  function toFrames(frames: FrameInput[]): JimpFrame[] {
    if (!Array.isArray(frames) || frames.length === 0) {
      throw new Error("encodeFrames needs an array of at least one frame");
    }

    return frames.map((frame, i) => {
      const object = (
        typeof frame === "object" && frame !== null ? frame : {}
      ) as JimpClass | Partial<JimpFrame>;
      const { image, delay }: Partial<JimpFrame> =
        "bitmap" in object ? { image: object } : object;

      if (!image || !image.bitmap) {
        throw new Error(
          `Frame ${i} must be a Jimp image or an object with an image and an optional delay`
        );
      }

      if (
        delay !== undefined &&
        (typeof delay !== "number" || Number.isNaN(delay))
      ) {
        throw new Error(`Frame ${i}'s delay must be a number of milliseconds`);
      }

      return { image, delay };
    });
  }

  const CustomJimp = class Jimp implements JimpClass {
    /**
     * The bitmap data of the image
     */
    bitmap: Bitmap = emptyBitmap;

    /**  Default color to use for new pixels */
    background = 0x00000000;

    /** Formats that can be used with Jimp */
    formats: Format<any>[] = [];

    /** The original MIME type of the image */
    mime?: string;

    /**
     * The ICC colour profile the pixels are in, as read from a JPEG, PNG,
     * WebP or JPEG 2000 (JP2/JPX), or undefined for sRGB. It's written to
     * JPEG, PNG and WebP output.
     *
     * Setting it changes how the pixels are interpreted, without converting
     * them. Use `toColorSpace` to convert.
     */
    iccProfile?: Buffer;

    /**
     * Create a blank image (`{ width, height, color? }`) or one from raw RGBA
     * pixel data (`{ data, width, height }`, see {@link RawImageData}).
     *
     * A Buffer passed as `data` is used without copying, so the image and the
     * caller share it. Any other `data` is copied.
     * Use `Jimp.fromBitmap` to always copy.
     */
    constructor(options: JimpConstructorOptions = emptyBitmap) {
      // Add the formats
      this.formats = formats;

      this.iccProfile = profileForColorSpace(options.colorSpace);

      if ("data" in options) {
        // Buffers are used without copying. Other data is copied into a Buffer.
        this.bitmap = toBitmap(options, false);
      } else {
        this.bitmap = {
          data: Buffer.alloc(options.width * options.height * 4),
          width: options.width,
          height: options.height,
        };

        if (options.color) {
          this.background =
            typeof options.color === "string"
              ? cssColorToHex(options.color, getColorSpace(this))
              : options.color;

          for (let i = 0; i < this.bitmap.data.length; i += 4) {
            this.bitmap.data.writeUInt32BE(this.background, i);
          }
        }
      }
    }

    /**
     * Create a Jimp instance from a URL, a file path, or encoded image data
     * (a Buffer, ArrayBuffer, Uint8Array or other ArrayBuffer view, or Blob).
     *
     * In Node, strings that aren't `http:`, `https:`, `data:` or `blob:` URLs
     * are read as file paths, so a missing file throws Node's `ENOENT` error.
     * In browsers, strings are always fetched.
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * // Read from a file path
     * const image = await Jimp.read("test/image.png");
     *
     * // Read from a URL
     * const image = await Jimp.read("https://upload.wikimedia.org/wikipedia/commons/0/01/Bot-Test.jpg");
     *
     * // Read a file picked in the browser
     * const image = await Jimp.read(input.files[0]);
     *
     * // Keep a JPEG's pixels as stored instead of rotating them to match its
     * // EXIF orientation, and pass options to the JPEG decoder
     * const image = await Jimp.read("photo.jpg", {
     *   exifRotate: false,
     *   "image/jpeg": { maxMemoryUsageInMB: 1024 },
     * });
     * ```
     * @param url the URL, path or data to read
     * @param options `exifRotate`, `maxBytes` and `timeout` for URLs, and each
     * format's decode options, keyed by MIME type. See `ReadOptions` and
     * `ReadUrlOptions`.
     */
    static async read(
      url: string | ImageInput,
      options?: JimpReadOptions & ReadUrlOptions
    ): Promise<Instance> {
      return this.fromBuffer(await loadInput(url, options), options);
    }

    /**
     * Read every frame of an animated GIF or page of a multi-page TIFF from
     * a URL, a file path or encoded image data, like `read`.
     *
     * Each GIF frame is a complete image: frames that only update part of
     * the animation are drawn over the previous ones, following their
     * disposal methods (frames disposed to the background are cleared to
     * transparent, as browsers do). TIFF pages keep their own sizes.
     * Other formats return a single frame.
     *
     * A format's `maxResolutionInMP` limits the size of all decoded frames
     * together, so pass `maxFrames` to read the start of a long animation.
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const { frames, loop } = await Jimp.readFrames("animation.gif");
     *
     * for (const { image } of frames) {
     *   image.greyscale();
     * }
     *
     * await Jimp.writeFrames("grey.gif", frames, { loop });
     *
     * // Only the first 10 frames
     * const start = await Jimp.readFrames("animation.gif", { maxFrames: 10 });
     * ```
     * @param url the URL, path or data to read
     * @param options `maxFrames`, `exifRotate`, `maxBytes` and `timeout` for
     * URLs, and each format's decode options, keyed by MIME type
     */
    static async readFrames(
      url: string | ImageInput,
      options?: JimpReadFramesOptions & ReadUrlOptions
    ): Promise<JimpFrames<Instance>> {
      return this.fromBufferFrames(await loadInput(url, options), options);
    }

    /**
     * Decode every frame of an animated GIF or page of a multi-page TIFF.
     * See `readFrames`.
     * @param buffer Encoded image data: a Buffer, ArrayBuffer, Uint8Array (or
     * other ArrayBuffer view) or Blob
     * @param options `maxFrames`, `exifRotate` and each format's decode
     * options, keyed by MIME type
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     * import { readFile } from "node:fs/promises";
     *
     * const { frames } = await Jimp.fromBufferFrames(
     *   await readFile("scan.tiff")
     * );
     * ```
     */
    static async fromBufferFrames(
      buffer: ImageInput,
      options?: JimpReadFramesOptions
    ): Promise<JimpFrames<Instance>> {
      const maxFrames = Math.floor(options?.maxFrames ?? Infinity);

      if (!(maxFrames >= 1)) {
        throw new Error("maxFrames must be at least 1");
      }

      const actualBuffer = await toBuffer(buffer);
      const format = await detectFormat(actualBuffer);
      const formatOptions = (options as Record<string, any> | undefined)?.[
        format.mime
      ];

      if (!format.decodeFrames) {
        return {
          frames: [{ image: await this.fromBuffer(actualBuffer, options) }],
        };
      }

      const { frames, loop } = await format.decodeFrames(
        actualBuffer,
        formatOptions,
        { maxFrames }
      );

      // Every frame comes from the same encoded data, so its profile is read
      // once: inflating a PNG's iCCP chunk per frame repeats that work and
      // keeps a copy of the profile for each of them
      const iccProfile = readIccProfile(actualBuffer);

      return {
        frames: frames.map(({ bitmap, delay }) => {
          const image = new CustomJimp(bitmap) as Instance;

          readMetadata(image, format, actualBuffer, options, iccProfile);

          return delay === undefined ? { image } : { image, delay };
        }),
        ...(loop === undefined ? {} : { loop }),
      };
    }

    /**
     * Create a Jimp instance from raw RGBA pixel data, such as a canvas's `ImageData`.
     * `data` can be a Buffer, a Uint8Array, a Uint8ClampedArray or an array of
     * 0xRRGGBBAA numbers, and must hold exactly `width * height * 4` bytes.
     *
     * Unlike the constructor, this always copies the data, so changing the
     * image never changes the object you passed in.
     *
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = Jimp.fromBitmap({
     *   data: [
     *     0xffffffff, 0xffffffff, 0xffffffff,
     *     0xffffffff, 0xffffffff, 0xffffffff,
     *     0xffffffff, 0xffffffff, 0xffffffff,
     *   ],
     *   width: 3,
     *   height: 3,
     * });
     *
     * // In the browser
     * const fromCanvas = Jimp.fromBitmap(
     *   ctx.getImageData(0, 0, canvas.width, canvas.height)
     * );
     * ```
     */
    static fromBitmap(bitmap: RawImageData): Instance {
      return new CustomJimp({
        ...toBitmap(bitmap, true),
        colorSpace: bitmap.colorSpace,
      }) as Instance;
    }

    /**
     * Parse a bitmap with the loaded image types.
     *
     * @param buffer Encoded image data: a Buffer, ArrayBuffer, Uint8Array (or
     * other ArrayBuffer view) or Blob
     * @param options `exifRotate` and each format's decode options, keyed by
     * MIME type, as for `read`
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     * import { readFile } from "node:fs/promises";
     *
     * const buffer = await readFile("test/image.png");
     * const image = await Jimp.fromBuffer(buffer);
     * ```
     */
    static async fromBuffer(
      buffer: ImageInput,
      options?: JimpReadOptions
    ): Promise<Instance> {
      const actualBuffer = await toBuffer(buffer);
      const format = await detectFormat(actualBuffer);
      const image = new CustomJimp(
        await format.decode(
          actualBuffer,
          (options as Record<string, any> | undefined)?.[format.mime]
        )
      ) as Instance;

      readMetadata(
        image,
        format,
        actualBuffer,
        options,
        readIccProfile(actualBuffer)
      );

      return image;
    }

    /**
     * Encode frames as an animated GIF or a multi-page TIFF.
     *
     * Frames are Jimp images, or `{ image, delay }` objects like those
     * `readFrames` returns, with the delay in milliseconds (GIF rounds it to
     * hundredths of a second, default 100ms). Every GIF frame must be the
     * same size; TIFF pages can differ. Formats without animation take a
     * single frame and throw for more.
     * @param mime The MIME type to encode to
     * @param frames The frames, in order
     * @param options The format's options, e.g. `loop` for GIF: how many
     * times the animation repeats after it first plays, 0 (the default) for
     * forever or `null` to play once
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const red = new Jimp({ width: 10, height: 10, color: 0xff0000ff });
     * const blue = new Jimp({ width: 10, height: 10, color: 0x0000ffff });
     *
     * const gif = await Jimp.encodeFrames(
     *   "image/gif",
     *   [
     *     { image: red, delay: 500 },
     *     { image: blue, delay: 250 },
     *   ],
     *   { loop: 0 }
     * );
     *
     * const tiff = await Jimp.encodeFrames("image/tiff", [red, blue]);
     * ```
     */
    static async encodeFrames<ProvidedMimeType extends SupportedMimeTypes>(
      mime: ProvidedMimeType,
      frames: FrameInput[],
      options?: GetOptionsForMimeType<
        ProvidedMimeType,
        MimeTypeToEncodeFramesOptions
      >
    ): Promise<Buffer> {
      const format = formats.find((format) => format.mime === mime);

      if (!format || !format.encode) {
        throw new Error(`Unsupported MIME type: ${mime}`);
      }

      const checkedFrames = toFrames(frames);

      if (!format.encodeFrames) {
        if (checkedFrames.length > 1) {
          const supported = formats
            .filter((format) => format.encodeFrames)
            .map((format) => format.mime);

          throw new Error(
            `${mime} can't hold more than one frame, but got ${checkedFrames.length}. Formats that can: ${supported.join(", ") || "none"}`
          );
        }

        const { image } = checkedFrames[0]!;
        const jimp =
          image instanceof CustomJimp
            ? image
            : Object.assign(new CustomJimp(image.bitmap), {
                background: image.background,
                iccProfile: image.iccProfile,
              });

        if (jimp !== image) {
          copyExif(image, jimp);
        }

        return jimp.getBuffer(mime, options as any);
      }

      const data: Buffer | Uint8Array = await format.encodeFrames(
        checkedFrames.map(({ image, delay }) => ({
          // Multi-frame formats don't store ICC profiles
          bitmap: toOutputBitmap(image, format, false),
          delay,
        })),
        options
      );

      return Buffer.isBuffer(data)
        ? data
        : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }

    /**
     * Write frames to a file as an animated GIF or a multi-page TIFF, picking
     * the format from the path's extension. See `encodeFrames`.
     * @param path the path to write to
     * @param frames The frames, in order
     * @param options The format's options, e.g. `loop` for GIF
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const { frames, loop } = await Jimp.readFrames("animation.gif");
     *
     * for (const { image } of frames) {
     *   image.resize({ w: 100 });
     * }
     *
     * await Jimp.writeFrames("small.gif", frames, { loop });
     * await Jimp.writeFrames("pages.tiff", frames);
     * ```
     */
    static async writeFrames<Path extends string>(
      path: Path,
      frames: FrameInput[],
      options?: GetOptionsForPath<
        Path,
        ExtensionToMimeType,
        MimeTypeToEncodeFramesOptions
      >
    ) {
      const mimeType = mime.getType(path) ?? unregisteredMime.getType(path);

      if (!mimeType) {
        throw new Error(
          `Cannot write "${path}": the path has no recognisable file extension to determine the image format`
        );
      }

      await writeFile(
        path,
        await this.encodeFrames(
          mimeType as SupportedMimeTypes,
          frames,
          options as GetOptionsForMimeType<
            SupportedMimeTypes,
            MimeTypeToEncodeFramesOptions
          >
        )
      );
    }

    /**
     * Nicely format Jimp object when sent to the console e.g. console.log(image)
     * @returns Pretty printed jimp object
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("test/image.png");
     *
     * console.log(image);
     * ```
     */
    inspect() {
      return (
        "<Jimp " +
        (this.bitmap === emptyBitmap
          ? "pending..."
          : this.bitmap.width + "x" + this.bitmap.height) +
        ">"
      );
    }

    /**
     * Nicely format Jimp object when converted to a string
     * @returns pretty printed
     */
    toString() {
      return "[object Jimp]";
    }

    /** Get the width of the image */
    get width() {
      return this.bitmap.width;
    }

    /** Get the height of the image */
    get height() {
      return this.bitmap.height;
    }

    /**
     * The colour space of the image's pixels, from its ICC profile:
     * `"srgb"` (also for images without a profile), `"display-p3"`, or
     * `"custom"` for any other profile.
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("iphone-photo.jpg");
     *
     * image.colorSpace; // "display-p3"
     * ```
     */
    get colorSpace(): ColorSpaceName | "custom" {
      return getColorSpace(this).name;
    }

    /**
     * Converts the pixels to another colour space and sets the ICC profile to
     * match. Colours outside the new space (e.g. Display P3 colours more
     * saturated than sRGB can show) are clipped.
     *
     * Throws for images whose ICC profile jimp can't convert from: only RGB
     * profiles made of primaries and tone curves are supported.
     * @param colorSpace The colour space to convert to
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("iphone-photo.jpg");
     *
     * image.toColorSpace("srgb");
     * ```
     */
    toColorSpace<S extends JimpClass>(this: S, colorSpace: ColorSpaceName): S {
      const profile = profileForColorSpace(colorSpace);
      const from = getColorSpace(this);
      const to = COLOR_SPACES[colorSpace];

      if (from === to) {
        return this;
      }

      if (!from.toXyz) {
        throw new Error(
          "Can't convert from the image's ICC profile: only RGB profiles with primaries and tone curves are supported"
        );
      }

      const convert = createColorConverter(from, to);
      const background = Buffer.alloc(4);
      background.writeUInt32BE(this.background);
      convert?.(background);
      convert?.(this.bitmap.data);
      this.background = background.readUInt32BE(0);
      this.iccProfile = profile;

      return this;
    }

    /**
     * Converts the Jimp instance to an image buffer
     * @param mime The mime type to export to
     * @param options The options to use when exporting
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * const buffer = await image.getBuffer("image/jpeg", {
     *   quality: 50,
     * });
     *
     * // Copy the EXIF data of a JPEG that was read, see JPEGOptions.exif
     * const photo = await Jimp.read("photo.jpg");
     * await photo.getBuffer("image/jpeg", { exif: true });
     *
     * // Write sRGB without an ICC profile, converting the colours if the image
     * // is in another colour space, see JPEGOptions.icc
     * await photo.getBuffer("image/jpeg", { icc: false });
     * ```
     */
    async getBuffer<
      ProvidedMimeType extends SupportedMimeTypes,
      Options extends GetOptionsForMimeType<
        ProvidedMimeType,
        MimeTypeToExportOptions
      >,
    >(mime: ProvidedMimeType, options?: Options) {
      const format = this.formats.find((format) => format.mime === mime);

      if (!format || !format.encode) {
        throw new Error(`Unsupported MIME type: ${mime}`);
      }

      const { exif, icc } = (options ?? {}) as {
        exif?: boolean;
        icc?: boolean;
      };
      const writeProfile =
        this.iccProfile !== undefined &&
        icc !== false &&
        ICC_MIME_TYPES.has(mime);
      const data: Buffer | Uint8Array = await format.encode(
        toOutputBitmap(this, format, writeProfile),
        options
      );

      // Some encoders return a plain Uint8Array
      let buffer = Buffer.isBuffer(data)
        ? data
        : Buffer.from(data.buffer, data.byteOffset, data.byteLength);

      if (mime === "image/jpeg" && exif) {
        buffer = writeJpegExif(this, buffer, {
          width: this.bitmap.width,
          height: this.bitmap.height,
          // 1 once the pixels have been auto-rotated on read
          orientation: getExifOrientation(this),
        });
      }

      if (writeProfile) {
        buffer = writeIccProfile(
          this.iccProfile!,
          mime,
          buffer,
          this.bitmap.width,
          this.bitmap.height
        );
      }

      return buffer;
    }

    /**
     * Converts the image to a base 64 string
     *
     * @param mime The mime type to export to
     * @param options The options to use when exporting
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("test/image.png");
     *
     * const base64 = await image.getBase64("image/jpeg", {
     *   quality: 50,
     * });
     * ```
     */
    async getBase64<
      ProvidedMimeType extends SupportedMimeTypes,
      Options extends GetOptionsForMimeType<
        ProvidedMimeType,
        MimeTypeToExportOptions
      >,
    >(mime: ProvidedMimeType, options?: Options) {
      const data = await this.getBuffer(mime, options);
      return "data:" + mime + ";base64," + data.toString("base64");
    }

    /**
     * Write the image to a file. The format is picked from the path's extension.
     * @param path the path to write the image to
     * @param options the options to use when writing the image. For a literal
     * path they're checked against its format's options (`.jpg` takes JPEG
     * options, `.gif` none, ...); for a `string` against those of every format.
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("test/image.png");
     *
     * await image.write("test/output.png");
     * await image.write("test/output.jpg", { quality: 80 });
     * ```
     */
    async write<Path extends string>(
      path: Path,
      options?: GetOptionsForPath<
        Path,
        ExtensionToMimeType,
        MimeTypeToExportOptions
      >
    ) {
      const mimeType = mime.getType(path) ?? unregisteredMime.getType(path);

      if (!mimeType) {
        throw new Error(
          `Cannot write "${path}": the path has no recognisable file extension to determine the image format`
        );
      }

      await writeFile(
        path,
        await this.getBuffer(
          mimeType as SupportedMimeTypes,
          options as GetOptionsForMimeType<
            SupportedMimeTypes,
            MimeTypeToExportOptions
          >
        )
      );
    }

    /**
     * Clone the image into a new Jimp instance.
     * @param this
     * @returns A new Jimp instance
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * const clone = image.clone();
     * ```
     */
    clone<S extends JimpClass>(this: S) {
      const clone = new CustomJimp({
        ...this.bitmap,
        data: Buffer.from(this.bitmap.data),
      });

      copyExif(this, clone);
      clone.iccProfile = this.iccProfile;
      clone.background = this.background;
      clone.mime = (this as { mime?: string }).mime;

      return clone as unknown as S;
    }

    /**
     * Run a list of edits on the image, in order. Each edit is the name of a
     * plugin method followed by its arguments, so a list of edits made of
     * plain values can be stored as JSON, sent over the network or to a
     * worker, and applied later.
     *
     * Only plugin methods that change the image can be used. Every method
     * name is checked before the first edit runs. Errors about an edit have
     * an `editIndex` property with its position in the list.
     * @param edits the edits to make, e.g. `[["resize", { w: 100 }], ["greyscale"]]`
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = await Jimp.read("test/image.png");
     *
     * image.apply([
     *   ["cover", { w: 400, h: 300 }],
     *   ["greyscale"],
     *   ["blur", 2],
     * ]);
     * ```
     */
    apply<S extends JimpClass>(this: S, edits: JimpEdit<S>[]): S {
      if (!Array.isArray(edits)) {
        throw new Error("apply needs an array of edits");
      }

      edits.forEach((edit: unknown, i) => {
        if (!Array.isArray(edit) || typeof edit[0] !== "string") {
          throw editError(
            i,
            `Edit ${i} must be an array of a method name and its arguments, like ["resize", { w: 100 }]`
          );
        }

        if (!pluginMethodNames.has(edit[0])) {
          throw editError(
            i,
            `Edit ${i}: "${edit[0]}" isn't a plugin method of this Jimp class`
          );
        }
      });

      edits.forEach((edit, i) => {
        const [name, ...args] = edit as unknown as [string, ...unknown[]];
        let result: unknown;

        try {
          result = (this as any)[name](...args);
        } catch (error) {
          throw editError(
            i,
            `Edit ${i} (${name}) failed: ${(error as Error).message}`,
            error
          );
        }

        if (result !== this) {
          throw editError(
            i,
            `Edit ${i}: "${name}" returns a value instead of changing the image, so it can't be used in apply`
          );
        }
      });

      return this;
    }

    /**
     * Returns the offset of a pixel in the bitmap buffer.
     *
     * Coordinates are rounded to the nearest pixel (`Math.round`). How
     * coordinates outside the image are handled depends on `edgeHandling`:
     *
     * - `Edge.EXTEND` (default): use the nearest edge pixel
     * - `Edge.WRAP`: wrap around to the other side of the image
     * - `Edge.CROP`: return -1
     *
     * @param x the x coordinate
     * @param y the y coordinate
     * @param edgeHandling (optional) how to handle coordinates outside the image
     * @returns the index of the pixel, or -1 if it is outside the image and `edgeHandling` is `Edge.CROP`
     * @example
     * ```ts
     * import { Jimp, Edge } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * image.getPixelIndex(1, 1); // 16
     * image.getPixelIndex(5, 1); // 20, the edge pixel (2, 1)
     * image.getPixelIndex(-1, 1, Edge.WRAP); // 20, the pixel (2, 1)
     * image.getPixelIndex(5, 1, Edge.CROP); // -1
     * ```
     */
    getPixelIndex(x: number, y: number, edgeHandling?: Edge) {
      if (!edgeHandling) {
        edgeHandling = Edge.EXTEND;
      }

      if (
        typeof x !== "number" ||
        typeof y !== "number" ||
        Number.isNaN(x) ||
        Number.isNaN(y)
      ) {
        throw new Error("x and y must be numbers");
      }

      const { width, height } = this.bitmap;

      // round input
      let xi = Math.round(x);
      let yi = Math.round(y);

      if (edgeHandling === Edge.EXTEND) {
        xi = Math.min(Math.max(xi, 0), width - 1);
        yi = Math.min(Math.max(yi, 0), height - 1);
      } else if (edgeHandling === Edge.WRAP) {
        xi = ((xi % width) + width) % width;
        yi = ((yi % height) + height) % height;
      }

      // if out of bounds index is -1
      if (!(xi >= 0 && xi < width && yi >= 0 && yi < height)) {
        return -1;
      }

      return (width * yi + xi) << 2;
    }

    /**
     * Returns the hex color value of a pixel.
     *
     * Coordinates are rounded to the nearest pixel. Coordinates outside the
     * image return the color of the nearest edge pixel, like
     * `getPixelIndex`'s default `Edge.EXTEND`.
     *
     * @param x the x coordinate
     * @param y the y coordinate
     * @returns the color of the pixel
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * image.getPixelColor(1, 1); // 0xffffffff
     * ```
     */
    getPixelColor(x: number, y: number) {
      const idx = this.getPixelIndex(x, y);
      return this.bitmap.data.readUInt32BE(idx);
    }

    /**
     * Sets the hex colour value of a pixel.
     *
     * Coordinates are rounded to the nearest pixel. Coordinates outside the
     * image are ignored, so nothing is drawn (like canvas).
     *
     * @param hex color to set
     * @param x the x coordinate
     * @param y the y coordinate
     *
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * image.setPixelColor(0xff0000ff, 0, 0);
     * image.setPixelColor(0xff0000ff, 5, 0); // outside the image, does nothing
     * ```
     */
    setPixelColor<S extends JimpClass>(
      this: S,
      hex: number,
      x: number,
      y: number
    ): S {
      if (
        typeof hex !== "number" ||
        typeof x !== "number" ||
        typeof y !== "number" ||
        Number.isNaN(x) ||
        Number.isNaN(y)
      ) {
        throw new Error("hex, x and y must be numbers");
      }

      const idx = this.getPixelIndex(x, y, Edge.CROP);

      if (idx !== -1) {
        this.bitmap.data.writeUInt32BE(hex, idx);
      }

      return this;
    }

    /**
     * Determine if the image contains any pixels that aren't fully opaque
     * (alpha below 255).
     *
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffaa });
     * const image2 = new Jimp({ width: 3, height: 3, color: 0xff0000ff });
     *
     * image.hasAlpha(); // true
     * image2.hasAlpha(); // false
     * ```
     */
    hasAlpha() {
      const { width, height, data } = this.bitmap;
      const byteLen = (width * height) << 2;

      for (let idx = 3; idx < byteLen; idx += 4) {
        if (data[idx] !== 0xff) {
          return true;
        }
      }

      return false;
    }

    /**
     * Composites a source image over to this image respecting alpha channels
     * @param src the source Jimp instance
     * @param x the x position to blit the image
     * @param y the y position to blit the image
     * @param options determine what mode to use
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 10, height: 10, color: 0xffffffff });
     * const image2 = new Jimp({ width: 3, height: 3, color: 0xff0000ff });
     *
     * image.composite(image2, 3, 3);
     * ```
     */
    composite<S extends JimpClass>(
      this: S,
      src: CompositeSource,
      x = 0,
      y = 0,
      options: {
        mode?: BlendMode;
        opacitySource?: number;
        opacityDest?: number;
      } = {}
    ): S {
      composite(this, src, x, y, options);
      return this;
    }

    /**
     * Scan through the image and call the callback for each pixel.
     * A region is clamped to the image, so the callback is only called for
     * pixels inside the image.
     *
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * image.scan((x, y, idx) => {
     *   // do something with the pixel
     * });
     *
     * // Or scan through just a region
     * image.scan(0, 0, 2, 2, (x, y, idx) => {
     *   // do something with the pixel
     * });
     * ```
     */
    scan<S extends JimpClass>(
      this: S,
      f: (x: number, y: number, idx: number) => any
    ): S;
    scan<S extends JimpClass>(
      this: S,
      x: number,
      y: number,
      w: number,
      h: number,
      cb: (x: number, y: number, idx: number) => any
    ): S;
    scan<S extends JimpClass>(
      this: S,
      x: number | ((x: number, y: number, idx: number) => any),
      y?: number,
      w?: number,
      h?: number,
      f?: (x: number, y: number, idx: number) => any
    ): S {
      return scan(this, x as any, y as any, w as any, h as any, f as any);
    }

    /**
     * Iterate scan through a region of the bitmap.
     * The region is clamped to the image, so only pixels inside the image are
     * yielded.
     * @param x the x coordinate to begin the scan at
     * @param y the y coordinate to begin the scan at
     * @param w the width of the scan region, defaults to the rest of the width
     * @param h the height of the scan region, defaults to the rest of the height
     * @example
     * ```ts
     * import { Jimp } from "jimp";
     *
     * const image = new Jimp({ width: 3, height: 3, color: 0xffffffff });
     *
     * for (const { x, y, idx } of image.scanIterator()) {
     *   // do something with the pixel
     * }
     * ```
     */
    scanIterator<S extends JimpClass>(
      this: S,
      x = 0,
      y = 0,
      w = this.bitmap.width - x,
      h = this.bitmap.height - y
    ) {
      if (typeof x !== "number" || typeof y !== "number") {
        throw new Error("x and y must be numbers");
      }

      if (typeof w !== "number" || typeof h !== "number") {
        throw new Error("w and h must be numbers");
      }

      return scanIterator(this, x, y, w, h);
    }
  };

  // Add the plugins' methods to the class rather than to each image. V8 turns
  // an object into a hash table when that many properties are added in a loop,
  // which makes every `image.bitmap` in a loop over the pixels slow.
  for (const methods of plugins) {
    for (const key in methods) {
      (CustomJimp.prototype as any)[key] = function (
        this: JimpClass,
        ...args: any[]
      ) {
        const result = methods[key]?.(this, ...args);

        if (typeof result === "object" && "bitmap" in result) {
          this.bitmap = result.bitmap;
          return this;
        }

        return result;
      };
    }
  }

  return CustomJimp as typeof CustomJimp & Constructor<ExtraMethodMap>;
}
