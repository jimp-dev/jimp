/**
 * @preserve
 * Copyright 2015-2018 Igor Bezkrovnyi
 * All rights reserved. (MIT Licensed)
 *
 * iq.ts - Image Quantization Library
 */
import * as constants from "./constants/index.js";
import * as conversion from "./conversion/index.js";
import * as distance from "./distance/index.js";
import * as palette from "./palette/index.js";
import * as image from "./image/index.js";
import * as quality from "./quality/index.js";
import * as utils from "./utils/index.js";

export {
  buildPalette,
  buildPaletteSync,
  applyPalette,
  applyPaletteSync,
} from "./basicAPI.js";

export type {
  ImageQuantization,
  PaletteQuantization,
  ColorDistanceFormula,
} from "./basicAPI.js";

export { constants, conversion, distance, palette, image, quality, utils };
