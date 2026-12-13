import { PointContainer } from "../utils/index.js";

export interface ImageQuantizerYieldValue {
  progress: number;
  pointContainer?: PointContainer;
}
