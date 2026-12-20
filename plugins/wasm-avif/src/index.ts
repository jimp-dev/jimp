import { Buffer } from "buffer";
import decode, { init as initDecoder } from "@jsquash/avif/decode.js";
import encode, { init as initEncoder } from "@jsquash/avif/encode.js";
import { Format } from "@jimp/types";
import { z } from "zod";

import { readAvifSize } from "./header.js";
import { loadWasm } from "./load-wasm.js";

const AvifOptionsSchema = z.object({
  /**
   * Image quality, from 0 (smallest file) to 100 (lossless), like the quality
   * of the JPEG and WebP formats. Takes precedence over `cqLevel`.
   */
  quality: z.number().min(0).max(100).optional(),
  chromaDeltaQ: z.boolean().optional().default(false),
  cqAlphaLevel: z.number().min(0).max(100).optional().default(0),
  cqLevel: z.number().min(0).max(100).optional().default(0),
  denoiseLevel: z.number().min(0).max(100).optional().default(0),
  sharpness: z.number().min(0).max(100).optional().default(0),
  speed: z.number().min(0).max(100).optional().default(6),
  subsample: z.number().min(0).max(4).optional().default(1),
  tileColsLog2: z.number().min(0).max(10).optional().default(0),
  tileRowsLog2: z.number().min(0).max(10).optional().default(0),
  tune: z
    .union([z.literal("psnr"), z.literal("ssim"), z.literal("auto")])
    .optional()
    .default("auto"),
}).strict();

type AvifOptions = z.infer<typeof AvifOptionsSchema>;

export interface AvifWasm {
  /** The compiled `@jsquash/avif/codec/dec/avif_dec.wasm` */
  decoder?: WebAssembly.Module;
  /**
   * The compiled `@jsquash/avif/codec/enc/avif_enc.wasm`, the single-threaded
   * encoder that @jsquash/avif uses in Node and Cloudflare Workers
   */
  encoder?: WebAssembly.Module;
}

export interface DecodeAvifOptions {
  /**
   * Largest image, in megapixels, that will be decoded. Larger images are
   * rejected before any pixel memory is allocated. Pass `Infinity` for no
   * limit.
   *
   * If the size can't be read from the header (there's no `ispe` property),
   * a limit you set rejects the file. With the default, it's decoded and the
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
      `AVIF dimensions ${width}x${height} exceed the maximum resolution of ${maxResolutionInMP} megapixels set by maxResolutionInMP`,
    );
  }
}

export interface AvifFormatOptions {
  /**
   * Precompiled wasm modules for runtimes where the codecs can't load their
   * own wasm, like Cloudflare Workers.
   * Each codec is initialized once, by the first instance that encodes or
   * decodes, so pass the same modules to every instance.
   */
  wasm?: AvifWasm;
}

/**
 * @jsquash/avif 2 (libavif 1) takes a quality from 0 (worst) to 100
 * (lossless) instead of a quantizer from 0 (best) to 63. Convert the quantizer
 * so cqLevel and cqAlphaLevel keep their meaning: libavif turns the quality
 * back into the same quantizer.
 */
function quantizerToQuality(quantizer: number) {
  return Math.round(((63 - Math.min(Math.max(quantizer, 0), 63)) * 100) / 63);
}

let decoderReady: Promise<unknown> | undefined;
let encoderReady: Promise<unknown> | undefined;

function initDecoderOnce(module?: WebAssembly.Module) {
  decoderReady ??= Promise.resolve(
    module ?? loadWasm("@jsquash/avif/codec/dec/avif_dec.wasm"),
  ).then(initDecoder);
  return decoderReady;
}

function initEncoderOnce(module?: WebAssembly.Module) {
  // @jsquash/avif only uses the multi-threaded encoder outside of Node
  encoderReady ??= Promise.resolve(
    module ?? loadWasm("@jsquash/avif/codec/enc/avif_enc.wasm"),
  ).then(initEncoder);
  return encoderReady;
}

export default function avif({ wasm }: AvifFormatOptions = {}) {
  return {
    mime: "image/avif",
    hasAlpha: true,
    encode: async (bitmap, options: Partial<AvifOptions> = {}) => {
      const {
        quality,
        chromaDeltaQ,
        cqAlphaLevel,
        cqLevel,
        denoiseLevel,
        sharpness,
        speed,
        subsample,
        tileColsLog2,
        tileRowsLog2,
        tune,
      } = AvifOptionsSchema.parse(options);
      await initEncoderOnce(wasm?.encoder);
      const arrayBuffer = await encode(
        {
          ...bitmap,
          data: new Uint8ClampedArray(bitmap.data),
          // ImageData needs one, but the codec only reads the pixels
          colorSpace: "srgb",
        },
        {
          chromaDeltaQ,
          quality: quality ?? quantizerToQuality(cqLevel),
          qualityAlpha: quantizerToQuality(cqAlphaLevel),
          denoiseLevel,
          sharpness,
          speed,
          subsample,
          tileColsLog2,
          tileRowsLog2,
          tune: tune === "auto" ? 0 : tune === "psnr" ? 1 : 2,
        }
      );

      return Buffer.from(arrayBuffer);
    },
    decode: async (data, options: DecodeAvifOptions = {}) => {
      const maxResolutionInMP = options.maxResolutionInMP ?? 100;
      const size = readAvifSize(data);

      // Without an ispe property the size can't be read. A limit the caller
      // set refuses the file rather than skip the check. With the default,
      // the decoder's heap is capped at 2 GB, so it decodes the file and the
      // decoded size is checked instead.
      if (
        !size &&
        options.maxResolutionInMP !== undefined &&
        options.maxResolutionInMP !== Infinity
      ) {
        throw new Error(
          "Couldn't read the AVIF's dimensions to check maxResolutionInMP",
        );
      }

      if (size) {
        checkResolution(size, maxResolutionInMP);
      }

      await initDecoderOnce(wasm?.decoder);
      const result = await decode(new Uint8Array(data).buffer);

      if (!result) {
        throw new Error("Could not decode the AVIF image");
      }

      // Before the pixels are copied out of the wasm heap
      checkResolution(result, maxResolutionInMP);

      return {
        data: Buffer.from(new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength)),
        width: result.width,
        height: result.height,
      };
    },
  } satisfies Format<"image/avif">;
}
