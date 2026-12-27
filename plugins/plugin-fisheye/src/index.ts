import { JimpClass } from "@jimp/types";
import { clone } from "@jimp/utils";
import { z } from "zod";

const FisheyeOptionsSchema = z.object({
  /** the radius of the circle */
  radius: z.number().min(0).optional(),
});

export type FisheyeOptions = z.infer<typeof FisheyeOptionsSchema>;

export const methods = {
  /**
   * Adds a fisheye effect to the image.
   * @example
   * ```ts
   * import { Jimp } from "jimp";
   *
   * const image = await Jimp.read("test/image.png");
   *
   * image.fisheye();
   * ```
   */
  fisheye<I extends JimpClass>(image: I, options: FisheyeOptions = {}) {
    const { radius = 2.5 } = FisheyeOptionsSchema.parse(options);
    const source = clone(image);
    const { width, height } = source.bitmap;

    source.scan((x, y) => {
      // Measure from the middle of the pixel, so the lens is centered
      const hx = (x + 0.5) / width;
      const hy = (y + 0.5) / height;
      const rActual = Math.sqrt(Math.pow(hx - 0.5, 2) + Math.pow(hy - 0.5, 2));

      // The center pixel has no direction, and keeps its color
      if (rActual === 0) {
        return;
      }

      const rn = 2 * Math.pow(rActual, radius);
      const cosA = (hx - 0.5) / rActual;
      const sinA = (hy - 0.5) / rActual;
      const newX = Math.round((rn * cosA + 0.5) * width - 0.5);
      const newY = Math.round((rn * sinA + 0.5) * height - 0.5);
      const color = source.getPixelColor(newX, newY);

      image.setPixelColor(color, x, y);
    });

    return image;
  },
};
