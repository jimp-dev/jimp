import { JimpClassSchema, type JimpClass } from "@jimp/types";

import {
  isVectorFont,
  type BoxNode,
  type Fill,
  type ImageSource,
  type LayoutNode,
  type Spacing,
  type TextProps,
} from "./schema.js";
import { clampLines, textHeight, textWidth, type TextStyle } from "./text.js";

/** The four sides of a box */
export interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Text props a box passes down to the text inside it */
const INHERITED = [
  "font",
  "fontSize",
  "color",
  "lineHeight",
  "letterSpacing",
  "textAlign",
] as const;

type Inherited = Pick<TextProps, (typeof INHERITED)[number]>;

/** Text props that do nothing with bitmap fonts */
const VECTOR_ONLY = [
  "fontSize",
  "color",
  "lineHeight",
  "letterSpacing",
] as const;

/**
 * A node with its inherited props, spacing and image worked out, ready to lay
 * out. There's one for each place a node appears in the tree.
 */
export interface ResolvedNode {
  node: LayoutNode;
  children: ResolvedNode[];
  padding: Edges;
  margin: Edges;
  border: number;
  text?: {
    style: TextStyle;
    content: string;
    color?: Fill;
    align: "left" | "center" | "right";
    maxLines?: number;
  };
  image?: JimpClass;
  /** Frames already laid out, by their constraints */
  cache: Map<string, Frame>;
  /** See {@link minContentWidth} */
  minContentWidth?: number;
  /** See {@link hasWidthDependency} */
  hasWidthDependency?: boolean;
}

/** A child placed in its parent, relative to the parent's top left corner */
export interface Placement {
  node: ResolvedNode;
  x: number;
  y: number;
  frame: Frame;
}

/** The size of a node and where its children are */
export interface Frame {
  width: number;
  height: number;
  children: Placement[];
  /** for text: what to draw, after `maxLines`, and the width to wrap it at */
  text?: string;
  wrapWidth?: number;
}

/** Reads an image source that isn't an image yet */
export type ReadImage = (
  src: Exclude<ImageSource, JimpClass>,
) => Promise<JimpClass>;

export function edges(spacing: Spacing = 0): Edges {
  if (typeof spacing === "number") {
    return { top: spacing, right: spacing, bottom: spacing, left: spacing };
  }

  if (spacing.length === 2) {
    const [vertical, horizontal] = spacing;

    return {
      top: vertical,
      right: horizontal,
      bottom: vertical,
      left: horizontal,
    };
  }

  const [top, right, bottom, left] = spacing;

  return { top, right, bottom, left };
}

function inherit(inherited: Inherited, node: Inherited): Inherited {
  const next: Inherited = { ...inherited };

  for (const key of INHERITED) {
    if (node[key] !== undefined) {
      // Each key copies its own type
      (next as Record<string, unknown>)[key] = node[key];
    }
  }

  return next;
}

/**
 * Resolve inherited text props and read images, so the tree can be laid out
 * without waiting for anything
 */
export async function resolveTree(
  node: LayoutNode,
  inherited: Inherited,
  read: ReadImage,
): Promise<ResolvedNode> {
  const resolved: ResolvedNode = {
    node,
    children: [],
    padding: edges(node.padding),
    margin: edges(node.margin),
    border: node.borderWidth ?? 0,
    cache: new Map(),
  };

  if (node.type === "box") {
    const next = inherit(inherited, node);

    resolved.children = await Promise.all(
      (node.children ?? []).map((child) => resolveTree(child, next, read)),
    );
  } else if (node.type === "text") {
    const props = inherit(inherited, node);
    const { font } = props;

    if (!font) {
      throw new Error(
        "layout: text needs a font. Set `font` on the text or on a box around it.",
      );
    }

    if (isVectorFont(font)) {
      if (props.fontSize === undefined) {
        throw new Error(
          "layout: text with a font from loadTTF needs a `fontSize`. Set it on the text or on a box around it.",
        );
      }
    } else {
      // Inherited ones are ignored, so a bitmap font can be used inside a
      // box styled for loadTTF fonts
      const vectorOnly = VECTOR_ONLY.filter((key) => node[key] !== undefined);

      if (vectorOnly.length > 0) {
        throw new Error(
          `layout: ${vectorOnly.join(", ")} can only be used with fonts loaded with loadTTF. Bitmap fonts from loadFont are drawn at the size and in the color they were made with.`,
        );
      }
    }

    const vector = isVectorFont(font);

    resolved.text = {
      style: {
        font,
        size: vector ? props.fontSize : undefined,
        lineHeight: vector ? props.lineHeight : undefined,
        letterSpacing: vector ? props.letterSpacing : undefined,
      },
      content: node.text,
      color: vector ? props.color : undefined,
      align: props.textAlign ?? "left",
      maxLines: node.maxLines,
    };
  } else {
    resolved.image = JimpClassSchema.safeParse(node.src).success
      ? (node.src as JimpClass)
      : await read(node.src as Exclude<ImageSource, JimpClass>);
  }

  return resolved;
}

/** What a node's parent tells it about its size */
interface Constraints {
  /** the width, set by the parent, e.g. by stretching or growing it */
  width?: number;
  height?: number;
  /** the most width there is for the node, when its width is auto */
  availableWidth?: number;
  availableHeight?: number;
  /** what percentages of the node's width and height are of */
  baseWidth?: number;
  baseHeight?: number;
  /**
   * measure the height of the content, ignoring the node's own height and
   * aspect ratio, for its minimum size in a column
   */
  contentHeight?: boolean;
  /**
   * measure the node for its flex base size along this axis, which ignores
   * its min and max on it like CSS (they're applied when it's flexed)
   */
  flexBasis?: "width" | "height";
}

type Length = number | `${number}%` | "auto" | undefined;

/** A length in pixels, or undefined for auto */
function resolveLength(length: Length, base: number | undefined) {
  if (length === undefined || length === "auto") {
    return undefined;
  }

  if (typeof length === "number") {
    return length;
  }

  return base === undefined ? undefined : (parseFloat(length) / 100) * base;
}

/**
 * The node's own limits on its width and height. `ignore` drops the min and
 * max on one axis, leaving only the padding and border.
 */
function limits(
  r: ResolvedNode,
  baseWidth?: number,
  baseHeight?: number,
  ignore?: "width" | "height",
) {
  const { node, padding, border } = r;
  const insetX = padding.left + padding.right + border * 2;
  const insetY = padding.top + padding.bottom + border * 2;
  // Like CSS, a min beats a max, and the box is never smaller than its
  // padding and border
  const clamp = (value: number, min: number, max: number, inset: number) =>
    Math.max(inset, min, Math.min(max, value));
  const length = (
    value: Length | undefined,
    base: number | undefined,
    axis: string,
  ) => (ignore === axis ? undefined : resolveLength(value, base));
  const minWidth = length(node.minWidth, baseWidth, "width") ?? 0;
  const maxWidth = length(node.maxWidth, baseWidth, "width") ?? Infinity;
  const minHeight = length(node.minHeight, baseHeight, "height") ?? 0;
  const maxHeight = length(node.maxHeight, baseHeight, "height") ?? Infinity;

  return {
    insetX,
    insetY,
    minWidth: Math.max(insetX, minWidth),
    maxWidth,
    minHeight: Math.max(insetY, minHeight),
    maxHeight,
    clampWidth: (width: number) => clamp(width, minWidth, maxWidth, insetX),
    clampHeight: (height: number) =>
      clamp(height, minHeight, maxHeight, insetY),
  };
}

interface FlexItem {
  basis: number;
  grow: number;
  shrink: number;
  min: number;
  max: number;
  /** the padding and border along the axis, which shrinking leaves alone */
  inset?: number;
}

/**
 * Grow or shrink the items to fill `space`, like CSS's flexible lengths: free
 * space is shared by `grow`, missing space is taken by `shrink` times the
 * size inside the padding and border, and items that hit their min or max
 * are frozen there.
 *
 * As in CSS, when the factors of the items still flexing add up to less than
 * 1, they take only that share of the free space at the start (e.g. a lone
 * `grow: 0.5` takes half of it) and the rest is left over, for `justify` to
 * place. An item whose basis is already past its max when growing, or below
 * its min when shrinking, is frozen at its clamped size from the start.
 */
export function distribute(items: FlexItem[], space: number) {
  // Items that don't flex stay at their basis, within their min and max
  const sizes = items.map((item) =>
    Math.max(item.min, Math.min(item.max, item.basis)),
  );
  const growing = space > sizes.reduce((total, size) => total + size, 0);
  const factor = (item: FlexItem) => (growing ? item.grow : item.shrink);
  // Like CSS, shrinking is by the size inside the padding and border, so a
  // box with only padding doesn't shrink
  const weight = (item: FlexItem) =>
    growing
      ? item.grow
      : item.shrink * Math.max(0, item.basis - (item.inset ?? 0));
  // Items that can't flex, and those whose basis is already past the limit
  // they'd flex towards, stay at their clamped size from the start
  const frozen = items.map(
    (item, i) =>
      factor(item) === 0 ||
      (growing ? item.basis > sizes[i]! : item.basis < sizes[i]!),
  );
  let initialFree: number | undefined;

  for (let pass = 0; pass <= items.length; pass++) {
    let free = space;
    let weights = 0;
    let factors = 0;

    items.forEach((item, i) => {
      if (frozen[i]) {
        free -= sizes[i]!;
      } else {
        free -= item.basis;
        weights += weight(item);
        factors += factor(item);
      }
    });

    if (frozen.every(Boolean)) {
      break;
    }

    initialFree ??= free;

    // Like CSS, factors that add up to less than 1 only take that share of
    // the space, e.g. `grow: 0.5` on its own takes half of it
    if (factors < 1 && Math.abs(initialFree * factors) < Math.abs(free)) {
      free = initialFree * factors;
    }

    const targets: number[] = [];
    let violation = 0;

    items.forEach((item, i) => {
      if (frozen[i]) {
        return;
      }

      const target =
        item.basis + (weights > 0 ? (free * weight(item)) / weights : 0);
      const size = Math.max(item.min, Math.min(item.max, target));

      targets[i] = target;
      sizes[i] = size;
      violation += size - target;
    });

    if (violation === 0) {
      break;
    }

    // Freeze the items that hit a min (if the clamping added space overall)
    // or a max (if it took space away), and share out the rest again
    items.forEach((_, i) => {
      if (
        !frozen[i] &&
        (violation > 0 ? sizes[i]! > targets[i]! : sizes[i]! < targets[i]!)
      ) {
        frozen[i] = true;
      }
    });
  }

  return sizes;
}

/** Lay out a node and its children for the given constraints */
export function layOut(r: ResolvedNode, c: Constraints): Frame {
  const key = [
    c.width,
    c.height,
    c.availableWidth,
    c.availableHeight,
    c.baseWidth,
    c.baseHeight,
    c.contentHeight,
    c.flexBasis,
  ].join();
  const cached = r.cache.get(key);

  if (cached) {
    return cached;
  }

  const frame = layOutUncached(r, c);

  r.cache.set(key, frame);

  return frame;
}

/** The width of the longest word, the narrowest text can be without breaking one */
function longestWord(style: TextStyle, content: string) {
  const words = new Set(content.split(/\s+/));

  return Math.max(0, ...[...words].map((word) => textWidth(style, word)));
}

/**
 * The narrowest the node can be without its content overflowing, like CSS's
 * `min-content` width: the longest word of text, the width of an image, and
 * for a box, its children side by side in a row or the widest of them in a
 * column. The node's own `width` doesn't count.
 */
export function minContentWidth(r: ResolvedNode): number {
  if (r.minContentWidth !== undefined) {
    return r.minContentWidth;
  }

  const { node } = r;
  const { insetX, insetY, clampHeight } = limits(r);
  let content = 0;

  if (r.text) {
    content = longestWord(r.text.style, r.text.content);
  } else if (r.image) {
    const { width, height } = r.image.bitmap;
    const ratio = node.aspectRatio ?? width / height;

    content =
      typeof node.height === "number"
        ? Math.max(0, node.height - insetY) * ratio
        : width;
  } else {
    const box = node as BoxNode;

    // Children of a clipping box can overflow it
    if (box.overflow !== "hidden") {
      const contributions = r.children
        .filter((child) => child.node.position !== "absolute")
        .map(
          (child) =>
            minContentContribution(child) +
            child.margin.left +
            child.margin.right,
        );

      content =
        box.direction === "row" && !box.wrap
          ? contributions.reduce((total, width) => total + width, 0) +
            (box.gap ?? 0) * Math.max(0, contributions.length - 1)
          : Math.max(0, ...contributions);
    }
  }

  r.minContentWidth = content + insetX;

  // With a height, the aspect ratio gives a box its width
  if (!r.image && node.aspectRatio && typeof node.height === "number") {
    r.minContentWidth = Math.max(
      r.minContentWidth,
      clampHeight(node.height) * node.aspectRatio,
    );
  }

  return r.minContentWidth;
}

/** How wide a node is at its narrowest: its own width if it has one */
function minContentContribution(r: ResolvedNode) {
  const { node } = r;
  const { clampWidth } = limits(r);

  return clampWidth(
    typeof node.width === "number" ? node.width : minContentWidth(r),
  );
}

function layOutUncached(r: ResolvedNode, c: Constraints): Frame {
  const { node } = r;
  const { insetX, insetY, clampWidth, clampHeight } = limits(
    r,
    c.baseWidth,
    c.baseHeight,
    c.flexBasis,
  );
  const ratio = node.aspectRatio;
  let width = c.width ?? resolveLength(node.width, c.baseWidth);
  let height =
    c.height ??
    (c.contentHeight ? undefined : resolveLength(node.height, c.baseHeight));

  width = width === undefined ? undefined : clampWidth(width);
  height = height === undefined ? undefined : clampHeight(height);

  // With one side known, the aspect ratio gives the other
  if (ratio !== undefined && !c.contentHeight) {
    if (width !== undefined && height === undefined) {
      height = clampHeight(width / ratio);
    } else if (height !== undefined && width === undefined) {
      width = clampWidth(height * ratio);
    }
  }

  // The most the content can take up, when the size is auto
  const availableWidth =
    width ??
    (c.availableWidth === undefined ? undefined : clampWidth(c.availableWidth));
  const availableHeight =
    height ??
    (c.availableHeight === undefined
      ? undefined
      : clampHeight(c.availableHeight));

  if (r.text) {
    const { style, content, maxLines } = r.text;

    if (width === undefined) {
      const maxContent = textWidth(style, content);

      width = clampWidth(
        availableWidth === undefined
          ? maxContent + insetX
          : Math.min(maxContent + insetX, availableWidth),
      );
    }

    const wrapWidth = width - insetX;
    const text = clampLines(style, content, wrapWidth, maxLines);

    height ??=
      ratio !== undefined && !c.contentHeight
        ? clampHeight(width / ratio)
        : clampHeight(textHeight(style, text, wrapWidth) + insetY);

    return { width, height, children: [], text, wrapWidth };
  }

  if (r.image) {
    const natural = r.image.bitmap;
    const aspect = ratio ?? natural.width / natural.height;

    if (width === undefined && height === undefined) {
      width = clampWidth(natural.width + insetX);
      height = clampHeight(
        ratio === undefined
          ? natural.height + insetY
          : (width - insetX) / aspect + insetY,
      );
    } else if (width === undefined) {
      width = clampWidth((height! - insetY) * aspect + insetX);
    } else if (height === undefined) {
      height = clampHeight((width - insetX) / aspect + insetY);
    }

    return { width, height: height!, children: [] };
  }

  const sizing = {
    width,
    height,
    availableWidth,
    availableHeight,
    insetX,
    insetY,
    clampWidth,
    clampHeight,
  };
  const frame = layOutBox(r, node as BoxNode, sizing);

  // Sized by its content, then the aspect ratio gives the height
  if (
    ratio !== undefined &&
    !c.contentHeight &&
    width === undefined &&
    height === undefined
  ) {
    return layOutBox(r, node as BoxNode, {
      ...sizing,
      width: frame.width,
      height: clampHeight(frame.width / ratio),
    });
  }

  return frame;
}

interface BoxSizing {
  width?: number;
  height?: number;
  availableWidth?: number;
  availableHeight?: number;
  insetX: number;
  insetY: number;
  clampWidth: (width: number) => number;
  clampHeight: (height: number) => number;
}

/**
 * How much of the spare space goes before a child placed as the only one on
 * its line, for `justify` and `align`. As in CSS, `space-between` places a
 * single child at the start and `space-around` and `space-evenly` center it,
 * and the static position of an absolute child is the start for `stretch`.
 */
const staticShare: Record<
  NonNullable<BoxNode["justify"] | BoxNode["align"]>,
  number
> = {
  start: 0,
  stretch: 0,
  "space-between": 0,
  center: 0.5,
  "space-around": 0.5,
  "space-evenly": 0.5,
  end: 1,
};

/** Widths are sums of floats, so allow for rounding when checking a fit */
const EPSILON = 1e-6;

const isPercent = (length: Length) =>
  typeof length === "string" && length !== "auto";

/** Whether a child in the row has a percentage width */
const hasPercentWidth = ({ node }: ResolvedNode) =>
  node.position !== "absolute" &&
  [node.width, node.minWidth, node.maxWidth].some(isPercent);

/**
 * Whether an in-flow node or any of its in-flow children depends on the width
 * of the box around it: a percentage width or min/max width, an aspect ratio
 * that turns width into height, an image's natural ratio, text that wraps, or
 * a wrapping row. Absolute children are laid out separately and don't affect
 * the size of the box.
 */
export const hasWidthDependency = (r: ResolvedNode): boolean => {
  if (r.node.position === "absolute") {
    return false;
  }

  if (r.hasWidthDependency !== undefined) {
    return r.hasWidthDependency;
  }

  const { node } = r;
  const autoWidth = node.width === undefined || node.width === "auto";

  return (r.hasWidthDependency =
    node.aspectRatio !== undefined ||
    [node.width, node.minWidth, node.maxWidth].some(isPercent) ||
    (autoWidth &&
      (node.type === "image" ||
        node.type === "text" ||
        (node.type === "box" &&
          node.direction === "row" &&
          node.wrap === true))) ||
    r.children.some(hasWidthDependency));
};

/**
 * Lay out a box's children in a row or column, like a CSS flex container.
 *
 * Percentage widths count as auto, and children aren't stretched, while the
 * box sizes to its content. Like CSS, they then use the width that gives,
 * which can also change the height of a column, e.g. by an aspect ratio.
 */
function layOutBox(r: ResolvedNode, node: BoxNode, sizing: BoxSizing): Frame {
  const frame = layOutChildren(r, node, sizing);

  if (sizing.width !== undefined) {
    return frame;
  }

  const needsSecondPass =
    node.direction === "row"
      ? r.children.some(hasPercentWidth)
      : r.children.some(hasWidthDependency);

  return needsSecondPass
    ? layOutChildren(r, node, { ...sizing, width: frame.width })
    : frame;
}

function layOutChildren(
  r: ResolvedNode,
  node: BoxNode,
  sizing: BoxSizing,
): Frame {
  const { padding, border } = r;
  const { insetX, insetY } = sizing;
  const isRow = node.direction === "row";
  const wrap = node.wrap === true;
  const gap = node.gap ?? 0;
  const align = node.align ?? "stretch";
  const contentWidth =
    sizing.width === undefined ? undefined : sizing.width - insetX;
  const contentHeight =
    sizing.height === undefined ? undefined : sizing.height - insetY;
  const availableContentWidth =
    sizing.availableWidth === undefined
      ? undefined
      : Math.max(0, sizing.availableWidth - insetX);
  const availableContentHeight =
    sizing.availableHeight === undefined
      ? undefined
      : Math.max(0, sizing.availableHeight - insetY);

  // Everything below is along the main axis (the direction) or the cross axis
  const mainSize = isRow ? contentWidth : contentHeight;
  const crossSize = isRow ? contentHeight : contentWidth;
  const availableMain = isRow ? availableContentWidth : availableContentHeight;
  const availableCross = isRow ? availableContentHeight : availableContentWidth;
  const insetMain = isRow ? insetX : insetY;
  const insetCross = isRow ? insetY : insetX;
  const clampMain = isRow ? sizing.clampWidth : sizing.clampHeight;
  const clampCross = isRow ? sizing.clampHeight : sizing.clampWidth;
  const mainOf = (frame: Frame) => (isRow ? frame.width : frame.height);
  const crossOf = (frame: Frame) => (isRow ? frame.height : frame.width);
  const lay = (
    child: ResolvedNode,
    main: number | undefined,
    cross: number | undefined,
    availableChildMain?: number,
    availableChildCross?: number,
    contentMain = false,
    flexBasis = false,
  ) =>
    layOut(
      child,
      isRow
        ? {
            width: main,
            height: cross,
            availableWidth: availableChildMain,
            availableHeight: availableChildCross,
            baseWidth: contentWidth,
            baseHeight: contentHeight,
            flexBasis: flexBasis ? "width" : undefined,
          }
        : {
            width: cross,
            height: main,
            availableWidth: availableChildCross,
            availableHeight: availableChildMain,
            baseWidth: contentWidth,
            baseHeight: contentHeight,
            contentHeight: contentMain,
            flexBasis: flexBasis ? "height" : undefined,
          },
    );
  const minus = (a: number | undefined, b: number) =>
    a === undefined ? undefined : Math.max(0, a - b);

  const inFlow = r.children.filter(
    (child) => child.node.position !== "absolute",
  );
  const items = inFlow.map((child) => {
    const { margin } = child;
    const marginMainStart = isRow ? margin.left : margin.top;
    const marginMainEnd = isRow ? margin.right : margin.bottom;
    const marginCrossStart = isRow ? margin.top : margin.left;
    const marginCrossEnd = isRow ? margin.bottom : margin.right;
    const marginMain = marginMainStart + marginMainEnd;
    const marginCross = marginCrossStart + marginCrossEnd;
    const selfAlign = child.node.alignSelf ?? align;
    const crossLength = isRow ? child.node.height : child.node.width;
    const stretch =
      selfAlign === "stretch" &&
      (crossLength === undefined || crossLength === "auto");
    const availableChildMain = minus(mainSize ?? availableMain, marginMain);
    const availableChildCross = minus(crossSize ?? availableCross, marginCross);
    // With a known cross size, stretched children of a single line are that
    // size from the start, e.g. so text in a column wraps at its width
    const stretchedCross =
      stretch && !wrap ? minus(crossSize, marginCross) : undefined;
    const childLimits = limits(child, contentWidth, contentHeight);
    const max = isRow ? childLimits.maxWidth : childLimits.maxHeight;
    const inset = isRow ? childLimits.insetX : childLimits.insetY;
    const specified = resolveLength(
      isRow ? child.node.width : child.node.height,
      mainSize,
    );
    // Like CSS's flex base size, the basis isn't held to the min and max:
    // `distribute` clamps it, and freezes items that hit their limits
    const basis =
      specified === undefined
        ? mainOf(
            lay(
              child,
              undefined,
              stretchedCross,
              undefined,
              availableChildCross,
              false,
              true,
            ),
          )
        : Math.max(inset, specified);
    const explicitMin = resolveLength(
      isRow ? child.node.minWidth : child.node.minHeight,
      isRow ? contentWidth : contentHeight,
    );
    let min = inset;

    if (explicitMin !== undefined) {
      min = Math.max(inset, explicitMin);
    } else if (
      child.node.type !== "box" ||
      (child.node as BoxNode).overflow !== "hidden"
    ) {
      // Like CSS's automatic minimum size, a child doesn't shrink smaller
      // than its content: the longest word of text, an image, or what's in
      // a box. A clipping box can shrink, since its content is cut off.
      let content: number;
      let cross: number | undefined;

      if (isRow) {
        content = minContentWidth(child);
        cross =
          stretchedCross ?? resolveLength(child.node.height, contentHeight);
        cross =
          cross === undefined ? undefined : childLimits.clampHeight(cross);
      } else {
        const frame = lay(
          child,
          undefined,
          stretchedCross,
          availableChildMain,
          availableChildCross,
          true,
        );

        content = frame.height;
        cross = frame.width;
      }

      // An aspect ratio also counts as content, so a square stays square
      const ratio = child.node.aspectRatio;

      if (ratio !== undefined && cross !== undefined && !child.image) {
        content = Math.max(content, isRow ? cross * ratio : cross / ratio);
      }

      min = Math.max(
        inset,
        Math.min(max, specified === undefined ? content : specified, content),
      );
    }

    return {
      child,
      basis,
      inset,
      grow: child.node.grow ?? 0,
      shrink: child.node.shrink ?? 1,
      min,
      max,
      marginMainStart,
      marginMainEnd,
      marginCrossStart,
      marginCrossEnd,
      marginMain,
      marginCross,
      selfAlign,
      stretch,
      stretchedCross,
      availableChildCross,
    };
  });

  type Item = (typeof items)[number];

  // The space each item takes on its line before growing or shrinking
  const outer = (item: Item) =>
    Math.max(item.min, Math.min(item.max, item.basis)) + item.marginMain;
  const lineLength = (line: Item[]) =>
    line.reduce((total, item) => total + outer(item), 0) +
    gap * Math.max(0, line.length - 1);
  const lines: Item[][] = [];

  if (wrap) {
    // Start a new line when the next item doesn't fit
    const limit = mainSize ?? availableMain ?? Infinity;
    let line: Item[] = [];

    for (const item of items) {
      if (
        line.length > 0 &&
        lineLength(line) + gap + outer(item) > limit + EPSILON
      ) {
        lines.push(line);
        line = [];
      }

      line.push(item);
    }

    lines.push(line);
  } else {
    lines.push(items);
  }

  // An auto-sized box is as long as its longest line
  const lineMain =
    mainSize ??
    clampMain(Math.max(0, ...lines.map(lineLength)) + insetMain) - insetMain;
  const laidOut = lines.map((line) => {
    const margins =
      line.reduce((total, item) => total + item.marginMain, 0) +
      gap * Math.max(0, line.length - 1);
    const sizes = distribute(line, lineMain - margins);
    const frames = line.map((item, i) =>
      lay(
        item.child,
        sizes[i],
        item.stretchedCross,
        undefined,
        item.availableChildCross,
      ),
    );
    const tallest = frames.reduce(
      (most, frame, i) => Math.max(most, crossOf(frame) + line[i]!.marginCross),
      0,
    );

    return { line, margins, sizes, frames, cross: tallest };
  });

  // A single line is as big as the box across it. Lines that wrap are as big
  // as their biggest child, and packed at the start of the box.
  if (!wrap) {
    laidOut[0]!.cross =
      crossSize ?? clampCross(laidOut[0]!.cross + insetCross) - insetCross;
  }

  const linesCross =
    laidOut.reduce((total, line) => total + line.cross, 0) +
    gap * Math.max(0, laidOut.length - 1);
  const boxCross =
    crossSize ?? clampCross(linesCross + insetCross) - insetCross;
  const width = sizing.width ?? (isRow ? lineMain : boxCross) + insetX;
  const height = sizing.height ?? (isRow ? boxCross : lineMain) + insetY;
  const placements = new Map<ResolvedNode, Placement>();
  let lineStart = border + (isRow ? padding.top : padding.left);

  for (const { line, margins, sizes, frames, cross: lineCross } of laidOut) {
    // Now the line's cross size is known, stretch the children that couldn't
    // be stretched before
    line.forEach((item, i) => {
      if (item.stretch && item.stretchedCross === undefined) {
        frames[i] = lay(
          item.child,
          sizes[i],
          Math.max(0, lineCross - item.marginCross),
        );
      }
    });

    // Place the children along the main axis
    const free =
      lineMain - margins - sizes.reduce((total, size) => total + size, 0);
    const count = line.length;
    let start = 0;
    let between = gap;

    // Like CSS, the `space-` values only share out spare space. Children that
    // overflow go at the start, so only their end is cut off.
    switch (node.justify ?? "start") {
      case "end":
        start = free;
        break;
      case "center":
        start = free / 2;
        break;
      case "space-between":
        if (free > 0 && count > 1) {
          between += free / (count - 1);
        }
        break;
      case "space-around":
        if (free > 0) {
          between += free / count;
          start = free / count / 2;
        }
        break;
      case "space-evenly":
        if (free > 0) {
          between += free / (count + 1);
          start = free / (count + 1);
        }
        break;
      default:
        break;
    }

    let position = border + (isRow ? padding.left : padding.top) + start;

    line.forEach((item, i) => {
      const frame = frames[i]!;
      const main = position + item.marginMainStart;
      let cross = lineStart + item.marginCrossStart;

      if (item.selfAlign === "end") {
        cross = lineStart + lineCross - crossOf(frame) - item.marginCrossEnd;
      } else if (item.selfAlign === "center") {
        cross += (lineCross - item.marginCross - crossOf(frame)) / 2;
      }

      position = main + mainOf(frame) + item.marginMainEnd + between;
      placements.set(item.child, {
        node: item.child,
        x: isRow ? main : cross,
        y: isRow ? cross : main,
        frame,
      });
    });

    lineStart += lineCross + gap;
  }

  // Absolutely positioned children are placed in the padding box
  const paddingBoxWidth = width - border * 2;
  const paddingBoxHeight = height - border * 2;

  for (const child of r.children) {
    if (child.node.position !== "absolute") {
      continue;
    }

    const { margin } = child;
    const left = resolveLength(child.node.left, paddingBoxWidth);
    const right = resolveLength(child.node.right, paddingBoxWidth);
    const top = resolveLength(child.node.top, paddingBoxHeight);
    const bottom = resolveLength(child.node.bottom, paddingBoxHeight);
    const marginX = margin.left + margin.right;
    const marginY = margin.top + margin.bottom;
    let childWidth = resolveLength(child.node.width, paddingBoxWidth);
    let childHeight = resolveLength(child.node.height, paddingBoxHeight);

    if (childWidth === undefined && left !== undefined && right !== undefined) {
      childWidth = Math.max(0, paddingBoxWidth - left - right - marginX);
    }

    if (
      childHeight === undefined &&
      top !== undefined &&
      bottom !== undefined
    ) {
      childHeight = Math.max(0, paddingBoxHeight - top - bottom - marginY);
    }

    const frame = layOut(child, {
      width: childWidth,
      height: childHeight,
      availableWidth: Math.max(
        0,
        paddingBoxWidth - (left ?? 0) - (right ?? 0) - marginX,
      ),
      availableHeight: Math.max(
        0,
        paddingBoxHeight - (top ?? 0) - (bottom ?? 0) - marginY,
      ),
      baseWidth: paddingBoxWidth,
      baseHeight: paddingBoxHeight,
    });
    // Without insets on a side, it goes where it would as the only child,
    // like CSS: `justify` places it along the direction and `align` across
    const selfAlign = child.node.alignSelf ?? align;
    const mainShare = staticShare[node.justify ?? "start"];
    const crossShare = staticShare[selfAlign];
    const spareX = width - insetX - frame.width - marginX;
    const spareY = height - insetY - frame.height - marginY;
    let x =
      border +
      padding.left +
      margin.left +
      spareX * (isRow ? mainShare : crossShare);
    let y =
      border +
      padding.top +
      margin.top +
      spareY * (isRow ? crossShare : mainShare);

    if (left !== undefined) {
      x = border + left + margin.left;
    } else if (right !== undefined) {
      x = border + paddingBoxWidth - right - margin.right - frame.width;
    }

    if (top !== undefined) {
      y = border + top + margin.top;
    } else if (bottom !== undefined) {
      y = border + paddingBoxHeight - bottom - margin.bottom - frame.height;
    }

    placements.set(child, { node: child, x, y, frame });
  }

  // In tree order, which is the order they're drawn in
  return {
    width,
    height,
    children: r.children.map((child) => placements.get(child)!),
  };
}
