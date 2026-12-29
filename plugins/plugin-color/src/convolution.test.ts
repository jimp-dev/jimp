import { Buffer } from "buffer";
import { expect, test, describe } from "vitest";
import { makeTestImage } from "@jimp/test-utils";
import png from "@jimp/js-png";
import jpeg from "@jimp/js-jpeg";
import { Edge } from "@jimp/types";
import { createJimp } from "@jimp/core";

import { methods } from "./index.js";

const jimp = createJimp({ formats: [png, jpeg], plugins: [methods] });

describe("Convolution", function () {
  const imgMid = jimp.fromBitmap(
    makeTestImage(
      "22222222",
      "22222222",
      "22888822",
      "22888822",
      "22888822",
      "22888822",
      "22222222",
      "22222222",
    ),
  );
  /** stores the Jimp instances of the JGD images above. */
  const imgTopLeft = jimp.fromBitmap(
    makeTestImage(
      "88222222",
      "88222222",
      "22222222",
      "22222222",
      "22222222",
      "22222222",
      "22222222",
      "22222222",
    ),
  );

  const sharpM = [
    [-1, -1, 0],
    [-1, 1, 1],
    [0, 1, 1],
  ];

  test("3x3 sharp matrix on EDGE_EXTEND", () => {
    expect(imgMid.clone().convolution(sharpM)).toMatchSnapshot();
    expect(imgTopLeft.clone().convolution(sharpM)).toMatchSnapshot();
  });

  test("3x3 sharp matrix on EDGE_WRAP", () => {
    expect(
      imgMid.clone().convolution({ kernel: sharpM, edgeHandling: Edge.WRAP }),
    ).toMatchSnapshot();
    expect(
      imgTopLeft
        .clone()
        .convolution({ kernel: sharpM, edgeHandling: Edge.WRAP }),
    ).toMatchSnapshot();
  });

  test("3x3 sharp matrix on EDGE_CROP", () => {
    expect(
      imgMid.clone().convolution({ kernel: sharpM, edgeHandling: Edge.CROP }),
    ).toMatchSnapshot();
    expect(
      imgTopLeft
        .clone()
        .convolution({ kernel: sharpM, edgeHandling: Edge.CROP }),
    ).toMatchSnapshot();
  });
});

describe("Convolution divisor and bias", () => {
  // A 3x1 image with a brighter, more opaque pixel in the middle
  const makeImage = () =>
    jimp.fromBitmap({
      width: 3,
      height: 1,
      data: Buffer.from([10, 20, 30, 200, 100, 120, 140, 240, 10, 20, 30, 200]),
    });

  // Every row is the same, so with EXTEND edges an end pixel's sum is
  // 12 * itself + 4 * the middle, and the middle's is 8 * end + 8 * itself.
  const kernel = [
    [1, 2, 1],
    [2, 4, 2],
    [1, 2, 1],
  ];

  test("convolution divides the sum and adds the bias", () => {
    // 520 / 16 = 32.5, 720 / 16 = 45, 920 / 16 = 57.5 at the ends,
    // rounded to 33, 45 and 58
    expect([
      ...makeImage().convolution({ kernel, divisor: 16 }).bitmap.data,
    ]).toEqual([33, 45, 58, 200, 55, 70, 85, 240, 33, 45, 58, 200]);
    expect([
      ...makeImage().convolution({ kernel, divisor: 16, bias: -30 }).bitmap
        .data,
    ]).toEqual([3, 15, 28, 200, 25, 40, 55, 240, 3, 15, 28, 200]);
  });

  test("convolute divides the sum and adds the bias to the colors", () => {
    // Alpha is convolved too: 3360 / 16 = 210 and 3520 / 16 = 220
    expect([
      ...makeImage().convolute({ kernel, divisor: 16 }).bitmap.data,
    ]).toEqual([33, 45, 58, 210, 55, 70, 85, 220, 33, 45, 58, 210]);
    expect([
      ...makeImage().convolute({ kernel, divisor: 16, bias: 100 }).bitmap.data,
    ]).toEqual([133, 145, 158, 210, 155, 170, 185, 220, 133, 145, 158, 210]);
  });

  test("convolute leaves alpha alone with preserveAlpha", () => {
    // An edge-detection kernel sums to 0, so without preserveAlpha the end
    // pixels' alpha becomes 8 * 200 - 5 * 200 - 3 * 240 < 0, clamped to 0
    const edge = [
      [-1, -1, -1],
      [-1, 8, -1],
      [-1, -1, -1],
    ];

    expect([...makeImage().convolute(edge).bitmap.data]).toEqual([
      0, 0, 0, 0, 255, 255, 255, 240, 0, 0, 0, 0,
    ]);
    expect([
      ...makeImage().convolute({ kernel: edge, preserveAlpha: true }).bitmap
        .data,
    ]).toEqual([0, 0, 0, 200, 255, 255, 255, 240, 0, 0, 0, 200]);
    expect(
      makeImage().convolute({ kernel: edge, preserveAlpha: true }).bitmap.data,
    ).toEqual(makeImage().convolution(edge).bitmap.data);
    expect([
      ...makeImage().convolute({ kernel, divisor: 16, preserveAlpha: true })
        .bitmap.data,
    ]).toEqual([33, 45, 58, 200, 55, 70, 85, 240, 33, 45, 58, 200]);
  });

  test("a negative divisor with a bias inverts the image", () => {
    expect([
      ...makeImage().convolution({ kernel: [[1]], divisor: -1, bias: 255 })
        .bitmap.data,
    ]).toEqual([245, 235, 225, 200, 155, 135, 115, 240, 245, 235, 225, 200]);
  });

  test("the default divisor and bias leave the output unchanged", () => {
    const width = 16;
    const height = 16;
    const data = Buffer.from(
      Array.from({ length: width * height * 4 }, (_, i) => (i * 97 + 13) % 256),
    );
    const image = jimp.fromBitmap({ width, height, data });
    const kernel = [
      [0.1, -0.7, 0.3],
      [-1.1, 2.9, -0.2],
      [0.05, -0.6, 0.4],
    ];

    expect(
      image.clone().convolution({ kernel, divisor: 1, bias: 0 }).bitmap.data,
    ).toEqual(image.clone().convolution(kernel).bitmap.data);
    expect(
      image.clone().convolute({ kernel, divisor: 1, bias: 0 }).bitmap.data,
    ).toEqual(image.clone().convolute(kernel).bitmap.data);
  });

  test("rejects a divisor of 0", () => {
    expect(() => makeImage().convolution({ kernel, divisor: 0 })).toThrow(
      "divisor must not be 0",
    );
    expect(() => makeImage().convolute({ kernel, divisor: 0 })).toThrow(
      "divisor must not be 0",
    );
  });
});

// A plain 2D correlation with EXTEND edges: kernel[row][col] weights the
// pixel (x + col - originX, y + row - originY), with the origin at
// floor((size - 1) / 2). This matches ImageMagick's
// `-morphology Correlate '<W>x<H>: ...'` with its default origin.
function referenceConvolution(
  image: { bitmap: { width: number; height: number; data: Uint8Array } },
  kernel: number[][],
  channels: number,
  divisor = 1,
  bias = 0,
) {
  const { width, height, data } = image.bitmap;
  const originY = Math.floor((kernel.length - 1) / 2);
  const originX = Math.floor((kernel[0]!.length - 1) / 2);
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  const out = [...data];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0;

        kernel.forEach((row, ky) =>
          row.forEach((weight, kx) => {
            const xi = clamp(x + kx - originX, width - 1);
            const yi = clamp(y + ky - originY, height - 1);
            sum += weight * data[(yi * width + xi) * 4 + c]!;
          }),
        );

        out[(y * width + x) * 4 + c] = Math.round(
          clamp(sum / divisor + (c < 3 ? bias : 0), 255),
        );
      }
    }
  }

  return out;
}

// An opaque grey image whose value at (x, y) is 10 * y + x + 1:
//    1  2  3  4
//   11 12 13 14
//   21 22 23 24
function makeGreyImage() {
  const width = 4;
  const height = 3;
  const data = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set(
        [10 * y + x + 1, 10 * y + x + 1, 10 * y + x + 1, 255],
        (y * width + x) * 4,
      );
    }
  }

  return jimp.fromBitmap({ width, height, data });
}

// The red channel as rows, after checking the image is still grey and opaque
function greyRows(image: ReturnType<typeof makeGreyImage>) {
  const { width, height, data } = image.bitmap;
  const rows: number[][] = [];

  for (let y = 0; y < height; y++) {
    rows.push([]);

    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      expect([data[i + 1], data[i + 2], data[i + 3]]).toEqual([
        data[i],
        data[i],
        255,
      ]);
      rows[y]!.push(data[i]!);
    }
  }

  return rows;
}

describe("Convolution kernel orientation", () => {
  // Deterministic noise, with varying alpha for convolute
  const makeNoise = () => {
    const width = 9;
    const height = 7;
    const data = Buffer.from(
      Array.from({ length: width * height * 4 }, (_, i) => (i * 73 + 41) % 256),
    );
    return jimp.fromBitmap({ width, height, data });
  };

  const sobelX = [
    [-1, 0, 1],
    [-2, 0, 2],
    [-1, 0, 1],
  ];

  test("sobel-x responds to vertical edges in both methods", () => {
    // Left half black, right half white
    const vertical = jimp.fromBitmap(
      makeTestImage("0000FFFF", "0000FFFF", "0000FFFF", "0000FFFF"),
    );
    // Top half black, bottom half white
    const horizontal = jimp.fromBitmap(
      makeTestImage("00000000", "00000000", "FFFFFFFF", "FFFFFFFF"),
    );

    for (const method of ["convolution", "convolute"] as const) {
      const v = vertical.clone()[method]({ kernel: sobelX, divisor: 8 });
      const h = horizontal.clone()[method]({ kernel: sobelX, divisor: 8 });

      // 4 * 255 / 8 = 127.5, rounded to 128, either side of the edge, 0 elsewhere. Only the
      // colors are checked: convolute also convolves alpha, which sobel-x
      // turns to 0.
      expect(v.bitmap.data.readUInt32BE(4 * 3) >>> 8, method).toBe(0x808080);
      expect(v.bitmap.data.readUInt32BE(4 * 4) >>> 8, method).toBe(0x808080);
      expect(v.bitmap.data.readUInt32BE(0) >>> 8, method).toBe(0);
      // A horizontal edge has no x gradient
      expect(
        [...h.bitmap.data].every((v, i) => i % 4 === 3 || v === 0),
        method,
      ).toBe(true);
    }
  });

  test.each([
    ["3x3 sobel-x", sobelX],
    [
      "2x2",
      [
        [1, -2],
        [3, 0],
      ],
    ],
    [
      "4x4",
      [
        [1, -2, 0, 3],
        [0, 4, -1, 0],
        [2, 0, 0, -3],
        [0, -1, 5, 1],
      ],
    ],
    [
      "3x5",
      [
        [1, 0, -2, 0, 3],
        [0, 4, 0, -1, 0],
        [-3, 0, 2, 0, 1],
      ],
    ],
    [
      "5x3",
      [
        [1, 0, -2],
        [0, 4, 0],
        [-3, 2, 0],
        [0, -1, 1],
        [2, 0, -1],
      ],
    ],
    ["1x4", [[1, 3, -2, -1]]],
  ])("%s kernel matches a reference correlation", (_, kernel) => {
    const image = makeNoise();
    const sum = kernel.flat().reduce((a, b) => a + Math.abs(b), 0);
    const options = { kernel, divisor: sum, bias: 128 };

    // convolution leaves alpha alone, convolute convolves it too
    expect([...image.clone().convolution(options).bitmap.data]).toEqual(
      referenceConvolution(image, kernel, 3, sum, 128),
    );
    expect([...image.clone().convolute(options).bitmap.data]).toEqual(
      referenceConvolution(image, kernel, 4, sum, 128),
    );
  });

  test("a transposed image and kernel give the transposed result", () => {
    const image = makeNoise();
    const { width, height } = image.bitmap;
    const transposed = jimp.fromBitmap({
      width: height,
      height: width,
      data: Buffer.alloc(width * height * 4),
    });
    image.scan((x, y) => {
      transposed.setPixelColor(image.getPixelColor(x, y), y, x);
    });

    const kernel = [
      [1, 0, -2, 0, 3],
      [0, 4, 0, -1, 0],
      [-3, 0, 2, 0, 1],
    ];
    const kernelT = kernel[0]!.map((_, c) => kernel.map((row) => row[c]!));

    for (const method of ["convolution", "convolute"] as const) {
      const out = image.clone()[method]({ kernel, divisor: 16, bias: 128 });
      const outT = transposed
        .clone()
        [method]({ kernel: kernelT, divisor: 16, bias: 128 });

      out.scan((x, y) => {
        expect(outT.getPixelColor(y, x)).toBe(out.getPixelColor(x, y));
      });
    }
  });

  // Snapshots taken before the orientation fix. These kernels equal their own
  // transpose, so neither method's output may change (other than by rounding,
  // which was added later).
  test("symmetric kernels give the same output as before", () => {
    const image = makeNoise();
    const sharpM = [
      [-1, -1, 0],
      [-1, 1, 1],
      [0, 1, 1],
    ];
    const blur5 = [
      [0.01, 0.02, 0.04, 0.02, 0.01],
      [0.02, 0.04, 0.09, 0.04, 0.02],
      [0.04, 0.09, 0.15, 0.09, 0.04],
      [0.02, 0.04, 0.09, 0.04, 0.02],
      [0.01, 0.02, 0.04, 0.02, 0.01],
    ];
    const box4 = Array.from({ length: 4 }, () => Array(4).fill(1 / 7));

    expect(image.clone().convolution(sharpM)).toMatchSnapshot();
    expect(image.clone().convolute(sharpM)).toMatchSnapshot();
    expect(image.clone().convolution(blur5)).toMatchSnapshot();
    expect(image.clone().convolute(blur5)).toMatchSnapshot();
    // convolute already handled square even-sized kernels (by rounding
    // +-0.5 offsets), so its output is unchanged too
    expect(image.clone().convolute(box4)).toMatchSnapshot();
  });
});

describe("Convolution kernel sizes (#749)", () => {
  // Each expected value is worked out on the grey image from makeGreyImage,
  // whose value at (x, y) is 10 * y + x + 1, with EXTEND edges.
  test.each(["convolution", "convolute"] as const)(
    "%s supports a 2x2 kernel",
    (method) => {
      // The origin is the top left entry, so the output at (x, y) is
      // p(x, y) + 2 p(x+1, y) + 3 p(x, y+1) + 4 p(x+1, y+1).
      // At (0, 0): 1 + 2*2 + 3*11 + 4*12 = 86.
      // At (3, 2): 24 + 2*24 + 3*24 + 4*24 = 240, all clamped to (3, 2).
      const kernel = [
        [1, 2],
        [3, 4],
      ];

      expect(greyRows(makeGreyImage()[method](kernel))).toEqual([
        [86, 96, 106, 110],
        [186, 196, 206, 210],
        [216, 226, 236, 240],
      ]);
    },
  );

  test.each(["convolution", "convolute"] as const)(
    "%s supports a 4x4 kernel",
    (method) => {
      // The origin is [1][1], so offsets run from -1 to 2. The output at
      // (x, y) is p(x-1, y-1) + 2 p(x+2, y-1) + 3 p(x, y+2).
      // At (0, 0): p(0, 0) + 2 p(2, 0) + 3 p(0, 2) = 1 + 6 + 63 = 70.
      // At (3, 2): p(2, 1) + 2 p(3, 1) + 3 p(3, 2) = 13 + 28 + 72 = 113.
      const kernel = [
        [1, 0, 0, 2],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 3, 0, 0],
      ];

      expect(greyRows(makeGreyImage()[method](kernel))).toEqual([
        [70, 75, 79, 83],
        [70, 75, 79, 83],
        [100, 105, 109, 113],
      ]);
    },
  );

  test.each(["convolution", "convolute"] as const)(
    "%s supports a 3x5 kernel",
    (method) => {
      // 3 rows of 5, so the origin is [1][2]: x offsets run from -2 to 2 and
      // y offsets from -1 to 1. The output at (x, y) is
      // p(x-2, y-1) + 2 p(x+2, y) + 3 p(x+1, y+1).
      // At (1, 1): p(0, 0) + 2 p(3, 1) + 3 p(2, 2) = 1 + 28 + 69 = 98.
      const kernel = [
        [1, 0, 0, 0, 0],
        [0, 0, 0, 0, 2],
        [0, 0, 0, 3, 0],
      ];

      expect(greyRows(makeGreyImage()[method](kernel))).toEqual([
        [43, 48, 51, 52],
        [93, 98, 101, 102],
        [123, 128, 131, 132],
      ]);
    },
  );

  test("an even-sized kernel matches the odd one padded at the start", () => {
    // Matlab's example from #749: [0.25 0.75 -0.75 -0.25] is centred on
    // 0.75, the same as [0 0.25 0.75 -0.75 -0.25]
    const image = jimp.fromBitmap(
      makeTestImage("02468ACE", "13579BDF", "FEDCBA98"),
    );
    const even = { kernel: [[0.25, 0.75, -0.75, -0.25]], bias: 128 };
    const odd = { kernel: [[0, 0.25, 0.75, -0.75, -0.25]], bias: 128 };

    expect(image.clone().convolution(even).bitmap.data).toEqual(
      image.clone().convolution(odd).bitmap.data,
    );
    expect(image.clone().convolute(even).bitmap.data).toEqual(
      image.clone().convolute(odd).bitmap.data,
    );
  });

  test("rejects ragged and empty kernels", () => {
    expect(() => makeGreyImage().convolute([[]])).toThrow(
      "kernel rows must not be empty",
    );
    expect(() => makeGreyImage().convolution({ kernel: [[], []] })).toThrow(
      "kernel rows must not be empty",
    );

    const ragged = [
      [1, 2, 1],
      [2, 4],
      [1, 2, 1],
    ];

    expect(() => makeGreyImage().convolution(ragged)).toThrow(
      "kernel rows must all have the same length",
    );
    expect(() => makeGreyImage().convolute({ kernel: ragged })).toThrow(
      "kernel rows must all have the same length",
    );
    expect(() => makeGreyImage().convolution([])).toThrow(
      "kernel must be a matrix",
    );
    expect(() => makeGreyImage().convolute([])).toThrow(
      "kernel must be a matrix",
    );
  });
});

describe("Regions outside the image", () => {
  // Deterministic noise
  const makeNoise = () => {
    const width = 6;
    const height = 4;
    const data = Buffer.from(
      Array.from({ length: width * height * 4 }, (_, i) => (i * 73 + 41) % 256),
    );
    return jimp.fromBitmap({ width, height, data });
  };

  const kernel = [
    [0, 1, 0],
    [1, -4, 1],
    [0, 1, 0],
  ];

  test("convolute doesn't wrap past the right edge onto the next row", () => {
    expect(
      makeNoise().convolute({ kernel, x: 4, y: 1, w: 10, h: 2, bias: 128 })
        .bitmap,
    ).toEqual(
      makeNoise().convolute({ kernel, x: 4, y: 1, w: 2, h: 2, bias: 128 })
        .bitmap,
    );
  });

  test("convolute clamps negative x and y", () => {
    expect(
      makeNoise().convolute({ kernel, x: -2, y: -1, w: 4, h: 3, bias: 128 })
        .bitmap,
    ).toEqual(
      makeNoise().convolute({ kernel, x: 0, y: 0, w: 2, h: 2, bias: 128 })
        .bitmap,
    );
  });

  test("pixelate doesn't wrap past the right edge onto the next row", () => {
    expect(
      makeNoise().pixelate({ size: 2, x: 4, y: 1, w: 10, h: 2 }).bitmap,
    ).toEqual(makeNoise().pixelate({ size: 2, x: 4, y: 1, w: 2, h: 2 }).bitmap);
  });

  test("pixelate clamps negative x and y", () => {
    expect(
      makeNoise().pixelate({ size: 2, x: -2, y: -1, w: 4, h: 3 }).bitmap,
    ).toEqual(makeNoise().pixelate({ size: 2, x: 0, y: 0, w: 2, h: 2 }).bitmap);
  });

  test("the region defaults to the rest of the image", () => {
    expect(makeNoise().pixelate({ size: 2, x: -2, y: -1 }).bitmap).toEqual(
      makeNoise().pixelate(2).bitmap,
    );
    expect(makeNoise().convolute({ kernel, x: 2, y: 1 }).bitmap).toEqual(
      makeNoise().convolute({ kernel, x: 2, y: 1, w: 4, h: 3 }).bitmap,
    );
  });
});

describe("Kernels larger than the image", () => {
  const kernel = [[1, 10, 0, 20, 0, 0, 100]];

  test.each([
    [Edge.EXTEND, [231, 251]],
    [Edge.WRAP, [232, 161]],
    [Edge.CROP, [20, 40]],
  ])("edge handling %i", (edgeHandling, expected) => {
    const image = jimp.fromBitmap({
      width: 2,
      height: 1,
      data: Buffer.from([1, 1, 1, 255, 2, 2, 2, 255]),
    });
    const { data } = image.convolution({ kernel, edgeHandling }).bitmap;

    expect([data[0], data[4]]).toEqual(expected);
  });
});

describe("Pixelate", () => {
  test("gives each block the smoothed color of its first pixel", () => {
    const width = 6;
    const height = 4;
    const data = Buffer.from(
      Array.from({ length: width * height }, (_, i) => {
        const red = (i % width) * 10 + Math.floor(i / width) * 40;
        return [red, 0, 0, 255 - red];
      }).flat(),
    );
    const image = jimp.fromBitmap({ width, height, data });

    image.pixelate({ size: 2, x: 2, y: 1, w: 3 });

    const getChannel = (channel: number) =>
      Array.from({ length: height }, (_, y) =>
        Array.from(
          { length: width },
          (__, x) => image.bitmap.data[image.getPixelIndex(x, y) + channel]!,
        ),
      );
    // Red is weighted by alpha, which is lower where red is higher
    expect(getChannel(0)).toEqual([
      [0, 10, 20, 30, 40, 50],
      [40, 50, 28, 28, 48, 90],
      [80, 90, 95, 95, 114, 130],
      [120, 130, 95, 95, 114, 170],
    ]);
    expect(getChannel(3)).toEqual([
      [255, 245, 235, 225, 215, 205],
      [215, 205, 225, 225, 205, 165],
      [175, 165, 155, 155, 135, 125],
      [135, 125, 155, 155, 135, 85],
    ]);
  });

  test.each([0x00000000, 0xff000000, 0xffffff00])(
    "doesn't mix in the hidden color of transparent pixels (%i)",
    (hidden) => {
      const image = new jimp({ width: 9, height: 3, color: hidden });

      for (let y = 0; y < 3; y++) {
        for (let x = 3; x < 9; x++) {
          image.setPixelColor(0xffffffff, x, y);
        }
      }

      image.pixelate(3);

      // A quarter of the middle block's sample is transparent
      expect([0, 3, 6].map((x) => image.getPixelColor(x, 0))).toEqual([
        0x00000000, 0xffffffbf, 0xffffffff,
      ]);
    },
  );

  test("smooths three neighbors when the size is a fraction", () => {
    const width = 130;
    const data = Buffer.from(
      Array.from({ length: width }, (_, x) => [255 - x, 0, 0, 255]).flat(),
    );
    const image = jimp.fromBitmap({ width, height: 1, data });

    // The block starts at 2.3 * 55 = 126.49999999999999
    image.pixelate(2.3);

    expect(image.bitmap.data[image.getPixelIndex(127, 0)]).toBe(129);
  });
});

describe("Convolution rounding", () => {
  const box = Array.from({ length: 3 }, () => Array(3).fill(1 / 9));
  /** A 16x16 image with every grey level once */
  const greys = () => {
    const image = new jimp({ width: 16, height: 16, color: 0x000000ff });
    image.scan((_, __, idx) => image.bitmap.data.fill(idx / 4, idx, idx + 3));
    return image;
  };

  test.each(["convolution", "convolute"] as const)(
    "%s rounds to the nearest level",
    (method) => {
      // [1, 2] / 3 at (x, y): (p + 2 (p + 1)) / 3 = p + 0.67 rounds up, and
      // [2, 1] / 3: (2 p + p + 1) / 3 = p + 0.33 rounds down
      const up = greys()[method]({ kernel: [[1, 2]], divisor: 3 });
      const down = greys()[method]({ kernel: [[2, 1]], divisor: 3 });

      for (let x = 0; x < 15; x++) {
        expect(up.bitmap.data[(16 * 5 + x) * 4]).toBe(16 * 5 + x + 1);
        expect(down.bitmap.data[(16 * 5 + x) * 4]).toBe(16 * 5 + x);
      }
    },
  );

  test.each(["convolution", "convolute"] as const)(
    "%s with a box blur leaves flat images alone",
    (method) => {
      // 9 * (5 * (1 / 9)) is a little under 5
      for (let grey = 0; grey < 256; grey++) {
        const image = new jimp({ width: 3, height: 3 });
        image.bitmap.data.fill(grey);

        expect([...image[method](box).bitmap.data]).toEqual(
          Array(36).fill(grey),
        );
      }
    },
  );

  test("pixelate rounds to the nearest level", () => {
    // The block at (15, 3) has grey 63. It is averaged with its neighbors,
    // and the column past the right edge repeats 63 instead of adding 1:
    // 63 - 1 / 4 = 62.75
    const image = greys().pixelate(3);

    expect(image.bitmap.data[(16 * 3 + 15) * 4]).toBe(63);
  });
});
