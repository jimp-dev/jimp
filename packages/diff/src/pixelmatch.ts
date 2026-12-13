/**
 * @license
 * pixelmatch 5.3.0 (https://github.com/mapbox/pixelmatch), in TypeScript. It's
 * copied here because the package depends on pngjs for its command line tool,
 * which would add 640 KB to the install.
 *
 * ISC License
 *
 * Copyright (c) 2019, Mapbox
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
 * AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
 * LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
 * OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
 * PERFORMANCE OF THIS SOFTWARE.
 */

type RGBTuple = [r: number, g: number, b: number];

export interface PixelmatchOptions {
  /** Matching threshold, 0 to 1. Smaller is more sensitive */
  threshold?: number;
  /** Whether to count anti-aliased pixels as differences */
  includeAA?: boolean;
  /** Opacity of the original image in the diff output */
  alpha?: number;
  /** Color of anti-aliased pixels in the diff output */
  aaColor?: RGBTuple;
  /** Color of different pixels in the diff output */
  diffColor?: RGBTuple;
  /** Color of pixels that are darker in the second image, if not `diffColor` */
  diffColorAlt?: RGBTuple;
  /** Draw the diff over a transparent background (a mask) */
  diffMask?: boolean;
}

/**
 * Compares two RGBA images of the same size, and draws the differences to
 * `output`. Returns the number of different pixels.
 */
export function pixelmatch(
  img1: Uint8Array,
  img2: Uint8Array,
  output: Uint8Array,
  width: number,
  height: number,
  {
    threshold = 0.1,
    includeAA = false,
    alpha = 0.1,
    aaColor = [255, 255, 0],
    diffColor = [255, 0, 0],
    diffColorAlt,
    diffMask = false,
  }: PixelmatchOptions,
): number {
  if (img1.length !== img2.length || output.length !== img1.length) {
    throw new Error("Image sizes do not match.");
  }

  if (img1.length !== width * height * 4) {
    throw new Error("Image data size does not match width/height.");
  }

  // fast path if identical
  if (isEqual(img1, img2)) {
    if (!diffMask) {
      for (let pos = 0; pos < img1.length; pos += 4) {
        drawGrayPixel(img1, pos, alpha, output);
      }
    }

    return 0;
  }

  // maximum acceptable square distance between two colors;
  // 35215 is the maximum possible value for the YIQ difference metric
  const maxDelta = 35215 * threshold * threshold;
  let diff = 0;

  // compare each pixel of one image against the other one
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pos = (y * width + x) * 4;

      // squared YUV distance between colors at this pixel position, negative
      // if the img2 pixel is darker
      const delta = colorDelta(img1, img2, pos, pos);

      // the color difference is above the threshold
      if (Math.abs(delta) > maxDelta) {
        // check it's a real rendering difference or just anti-aliasing
        if (
          !includeAA &&
          (antialiased(img1, x, y, width, height, img2) ||
            antialiased(img2, x, y, width, height, img1))
        ) {
          // one of the pixels is anti-aliasing; draw as yellow and do not count
          // as difference. note that we do not include such pixels in a mask
          if (!diffMask) {
            drawPixel(output, pos, ...aaColor);
          }
        } else {
          // found substantial difference not caused by anti-aliasing
          drawPixel(output, pos, ...((delta < 0 && diffColorAlt) || diffColor));
          diff++;
        }
      } else if (!diffMask) {
        // pixels are similar; draw background as grayscale image blended with
        // white
        drawGrayPixel(img1, pos, alpha, output);
      }
    }
  }

  return diff;
}

function isEqual(a: Uint8Array, b: Uint8Array) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }

  return true;
}

/**
 * Check if a pixel is likely a part of anti-aliasing; based on "Anti-aliased
 * Pixel and Intensity Slope Detector" paper by V. Vysniauskas, 2009
 */
function antialiased(
  img: Uint8Array,
  x1: number,
  y1: number,
  width: number,
  height: number,
  img2: Uint8Array,
) {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
  let min = 0;
  let max = 0;
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;

  // go through 8 adjacent pixels
  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) {
        continue;
      }

      // brightness delta between the center pixel and adjacent one
      const delta = colorDelta(img, img, pos, (y * width + x) * 4, true);

      if (delta === 0) {
        // count the number of equal, darker and brighter adjacent pixels
        zeroes++;

        // if found more than 2 equal siblings, it's definitely not anti-aliasing
        if (zeroes > 2) {
          return false;
        }
      } else if (delta < min) {
        // remember the darkest pixel
        min = delta;
        minX = x;
        minY = y;
      } else if (delta > max) {
        // remember the brightest pixel
        max = delta;
        maxX = x;
        maxY = y;
      }
    }
  }

  // if there are no both darker and brighter pixels among siblings, it's not
  // anti-aliasing
  if (min === 0 || max === 0) {
    return false;
  }

  // if either the darkest or the brightest pixel has 3+ equal siblings in both
  // images (definitely not anti-aliased), this pixel is anti-aliased
  return (
    (hasManySiblings(img, minX, minY, width, height) &&
      hasManySiblings(img2, minX, minY, width, height)) ||
    (hasManySiblings(img, maxX, maxY, width, height) &&
      hasManySiblings(img2, maxX, maxY, width, height))
  );
}

/** Check if a pixel has 3+ adjacent pixels of the same color. */
function hasManySiblings(
  img: Uint8Array,
  x1: number,
  y1: number,
  width: number,
  height: number,
) {
  const x0 = Math.max(x1 - 1, 0);
  const y0 = Math.max(y1 - 1, 0);
  const x2 = Math.min(x1 + 1, width - 1);
  const y2 = Math.min(y1 + 1, height - 1);
  const pos = (y1 * width + x1) * 4;
  let zeroes = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;

  // go through 8 adjacent pixels
  for (let x = x0; x <= x2; x++) {
    for (let y = y0; y <= y2; y++) {
      if (x === x1 && y === y1) {
        continue;
      }

      const pos2 = (y * width + x) * 4;

      if (
        img[pos] === img[pos2] &&
        img[pos + 1] === img[pos2 + 1] &&
        img[pos + 2] === img[pos2 + 2] &&
        img[pos + 3] === img[pos2 + 3]
      ) {
        zeroes++;
      }

      if (zeroes > 2) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Calculate color difference according to the paper "Measuring perceived color
 * difference using YIQ NTSC transmission color space in mobile applications" by
 * Y. Kotsarenko and F. Ramos
 */
function colorDelta(
  img1: Uint8Array,
  img2: Uint8Array,
  k: number,
  m: number,
  yOnly = false,
) {
  let r1 = img1[k]!;
  let g1 = img1[k + 1]!;
  let b1 = img1[k + 2]!;
  let a1 = img1[k + 3]!;

  let r2 = img2[m]!;
  let g2 = img2[m + 1]!;
  let b2 = img2[m + 2]!;
  let a2 = img2[m + 3]!;

  if (a1 === a2 && r1 === r2 && g1 === g2 && b1 === b2) {
    return 0;
  }

  if (a1 < 255) {
    a1 /= 255;
    r1 = blend(r1, a1);
    g1 = blend(g1, a1);
    b1 = blend(b1, a1);
  }

  if (a2 < 255) {
    a2 /= 255;
    r2 = blend(r2, a2);
    g2 = blend(g2, a2);
    b2 = blend(b2, a2);
  }

  const y1 = rgb2y(r1, g1, b1);
  const y2 = rgb2y(r2, g2, b2);
  const y = y1 - y2;

  // brightness difference only
  if (yOnly) {
    return y;
  }

  const i = rgb2i(r1, g1, b1) - rgb2i(r2, g2, b2);
  const q = rgb2q(r1, g1, b1) - rgb2q(r2, g2, b2);

  const delta = 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;

  // encode whether the pixel lightens or darkens in the sign
  return y1 > y2 ? -delta : delta;
}

function rgb2y(r: number, g: number, b: number) {
  return r * 0.29889531 + g * 0.58662247 + b * 0.11448223;
}

function rgb2i(r: number, g: number, b: number) {
  return r * 0.59597799 - g * 0.2741761 - b * 0.32180189;
}

function rgb2q(r: number, g: number, b: number) {
  return r * 0.21147017 - g * 0.52261711 + b * 0.31114694;
}

/** Blend semi-transparent color with white */
function blend(c: number, a: number) {
  return 255 + (c - 255) * a;
}

function drawPixel(
  output: Uint8Array,
  pos: number,
  r: number,
  g: number,
  b: number,
) {
  output[pos] = r;
  output[pos + 1] = g;
  output[pos + 2] = b;
  output[pos + 3] = 255;
}

function drawGrayPixel(
  img: Uint8Array,
  i: number,
  alpha: number,
  output: Uint8Array,
) {
  const val = blend(
    rgb2y(img[i]!, img[i + 1]!, img[i + 2]!),
    (alpha * img[i + 3]!) / 255,
  );

  drawPixel(output, i, val, val, val);
}
