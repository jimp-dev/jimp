import { Buffer } from "buffer";
import decode, { init as initDecoder } from "@jsquash/webp/decode.js";
import encode, { init as initEncoder } from "@jsquash/webp/encode.js";
import { Format } from "@jimp/types";
import { simd } from "wasm-feature-detect";
import { z } from "zod";

import { readWebpSize } from "./header.js";
import { loadWasm } from "./load-wasm.js";

const WebpOptionsSchema = z.object({
  /**
   * Image quality, between 0 and 100.
   * For lossy, 0 gives the smallest size and 100 the largest.
   * For lossless, this parameter is the amount of effort put
   * into the compression: 0 is the fastest but gives larger
   * files compared to the slowest, but best, 100.
   * @default 100
   */
  quality: z.number().min(0).max(100).optional().default(100),
  /** If non-zero, set the desired target size in bytes. */
  targetSize: z.number().min(0).optional().default(0),
  /** If non-zero, specifies the minimal distortion to try to achieve. Takes precedence over target_size. */
  targetPSNR: z.number().min(0).optional().default(0),
  /** Quality/speed trade-off (0 = fast, 6 = slower-better). */
  method: z.number().min(0).max(6).optional().default(4),
  /** Spatial Noise Shaping. 0 = off, 100 = maximum. */
  snsStrength: z.number().min(0).max(100).optional().default(50),
  /** Range: 0 = off, 100 = strongest. */
  filterStrength: z.number().min(0).max(100).optional().default(60),
  /** Range: 0 = off, 7 = least sharp. */
  filterSharpness: z.number().min(0).max(7).optional().default(0),
  /** Filtering type: 0 = simple, 1 = strong (only used if filter_strength > 0 or autofilter > 0). */
  filterType: z.number().min(0).max(1).optional().default(1),
  /** log2(number of token partitions) in 0..3. Default is set to 0 for easier progressive decoding. */
  partitions: z.number().min(0).max(3).optional().default(0),
  /** Maximum number of segments to use, in 1..4. */
  segments: z.number().min(1).max(4).optional().default(4),
  /** Number of entropy-analysis passes (in 1..10). */
  pass: z.number().min(1).max(10).optional().default(1),
  /** Preprocessing filter (0 = none, 1 = segment-smooth). */
  preprocessing: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** Auto adjust filter's strength (0 = off, 1 = on). */
  autoFilter: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** Quality degradation allowed to fit the 512k limit on prediction modes coding (0 = no degradation, 100 = maximum possible degradation). */
  partitionLimit: z.number().min(0).max(100).optional().default(0),
  /** Algorithm for encoding the alpha plane (0 = none, 1 = compressed with WebP lossless). */
  alphaCompression: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(1),
  /** Predictive filtering method for alpha plane (0 = none, 1 = fast, 2 = best). */
  alphaFiltering: z
    .union([z.literal(0), z.literal(1), z.literal(2)])
    .optional()
    .default(1),
  /** Between 0 (smallest size) and 100 (lossless). */
  alphaQuality: z.number().min(0).max(100).optional().default(100),
  /** Set to 1 for lossless encoding (default is lossy). */
  lossless: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** By default, RGB values in transparent areas will be modified to improve compression. Set exact to 1 to prevent this. */
  exact: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** If true, compression parameters will be remapped to better match the expected output size from JPEG compression. Generally, the output size will be similar but the degradation will be lower. */
  emulateJpegSize: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** Reduce memory usage (slower encoding). */
  lowMemory: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /** Near lossless encoding (0 = max loss, 100 = off). */
  nearLossless: z.number().min(0).max(100).optional().default(100),
  /** If needed, use sharp (and slow) RGB->YUV conversion. */
  useSharpYuv: z
    .union([z.literal(1), z.literal(0)])
    .optional()
    .default(0),
  /**
   * Write the image's ICC colour profile, e.g. Display P3 for iPhone photos.
   * Jimp core adds it after encoding. Pass `false` to write sRGB without a
   * profile instead: the colours are converted to sRGB first, so they still
   * look right.
   * @default true
   */
  icc: z.boolean().optional(),
}).strict();

type WebpOptions = z.infer<typeof WebpOptionsSchema>;

export interface WebpWasm {
  /** The compiled `@jsquash/webp/codec/dec/webp_dec.wasm` */
  decoder?: WebAssembly.Module;
  /**
   * The compiled `@jsquash/webp/codec/enc/webp_enc_simd.wasm`, or
   * `webp_enc.wasm` in runtimes without wasm SIMD
   */
  encoder?: WebAssembly.Module;
}

export interface DecodeWebpOptions {
  /**
   * Largest image, in megapixels, that will be decoded. Larger images are
   * rejected before any pixel memory is allocated. Pass `Infinity` for no
   * limit.
   *
   * If the size can't be read from the header (a bare VP8L bitstream), a
   * limit you set rejects the file. With the default, it's decoded and the
   * decoded size is checked.
   * @default 100
   */
  maxResolutionInMP?: number;
}

function checkResolution(
  { width, height }: { width: number; height: number },
  maxResolutionInMP: number,
) {
  if (width * height > maxResolutionInMP * 1_000_000) {
    throw new Error(
      `WebP dimensions ${width}x${height} exceed the maximum resolution of ${maxResolutionInMP} megapixels set by maxResolutionInMP`,
    );
  }
}

export interface WebpFormatOptions {
  /**
   * Precompiled wasm modules for runtimes where the codecs can't load their
   * own wasm, like Cloudflare Workers.
   * Each codec is initialized once, by the first instance that encodes or
   * decodes, so pass the same modules to every instance.
   */
  wasm?: WebpWasm;
}

let decoderReady: Promise<unknown> | undefined;
let encoderReady: Promise<unknown> | undefined;

function initDecoderOnce(module?: WebAssembly.Module) {
  decoderReady ??= Promise.resolve(
    module ?? loadWasm("@jsquash/webp/codec/dec/webp_dec.wasm"),
  ).then(initDecoder);
  return decoderReady;
}

function initEncoderOnce(module?: WebAssembly.Module) {
  // Load the same encoder build @jsquash/webp picks for this runtime
  encoderReady ??= Promise.resolve(
    module ??
      simd().then((hasSimd) =>
        loadWasm(
          hasSimd
            ? "@jsquash/webp/codec/enc/webp_enc_simd.wasm"
            : "@jsquash/webp/codec/enc/webp_enc.wasm",
        ),
      ),
  ).then(initEncoder);
  return encoderReady;
}

export default function webp({ wasm }: WebpFormatOptions = {}) {
  return {
    mime: "image/webp",
    hasAlpha: true,
    encode: async (bitmap, options: Partial<WebpOptions> = {}) => {
      const {
        quality,
        alphaCompression,
        alphaFiltering,
        alphaQuality,
        autoFilter,
        emulateJpegSize,
        exact,
        filterSharpness,
        filterStrength,
        filterType,
        lossless,
        method,
        lowMemory,
        nearLossless,
        useSharpYuv,
        partitionLimit,
        partitions,
        pass,
        preprocessing,
        segments,
        snsStrength,
        targetPSNR,
        targetSize,
      } = WebpOptionsSchema.parse(options);
      await initEncoderOnce(wasm?.encoder);
      const arrayBuffer = await encode(
        {
          ...bitmap,
          data: new Uint8ClampedArray(bitmap.data),
          // ImageData needs one, but the codec only reads the pixels
          colorSpace: "srgb",
        },
        {
          quality,
          alpha_compression: alphaCompression,
          alpha_filtering: alphaFiltering,
          alpha_quality: alphaQuality,
          autofilter: autoFilter,
          emulate_jpeg_size: emulateJpegSize,
          exact: exact,
          filter_sharpness: filterSharpness,
          filter_strength: filterStrength,
          filter_type: filterType,
          lossless: lossless,
          method,
          low_memory: lowMemory,
          near_lossless: nearLossless,
          use_sharp_yuv: useSharpYuv,
          partition_limit: partitionLimit,
          partitions,
          pass,
          preprocessing,
          segments,
          sns_strength: snsStrength,
          target_PSNR: targetPSNR,
          target_size: targetSize,
        }
      );

      return Buffer.from(arrayBuffer);
    },
    decode: async (data, options: DecodeWebpOptions = {}) => {
      const maxResolutionInMP = options.maxResolutionInMP ?? 100;
      const size = readWebpSize(data);

      // libwebp decodes some files we can't read the size of, like a bare
      // VP8L bitstream. A limit the caller set refuses them rather than skip
      // the check. With the default, the decoder's heap is capped at 2 GB,
      // so it decodes them and the decoded size is checked instead.
      if (
        !size &&
        options.maxResolutionInMP !== undefined &&
        options.maxResolutionInMP !== Infinity
      ) {
        throw new Error(
          "Couldn't read the WebP's dimensions to check maxResolutionInMP",
        );
      }

      if (size) {
        checkResolution(size, maxResolutionInMP);
      }

      await initDecoderOnce(wasm?.decoder);
      const result = await decode(new Uint8Array(data).buffer);

      // Before the pixels are copied out of the wasm heap
      checkResolution(result, maxResolutionInMP);

      return {
        data: Buffer.from(new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength)),
        width: result.width,
        height: result.height,
      };
    },
  } satisfies Format<"image/webp">;
}
