import { describe, expect, test } from "vitest";
import { createJimp } from "@jimp/core";
import type { BmFont } from "@jimp/plugin-print";

import {
  distribute,
  hasWidthDependency,
  layOut,
  resolveTree,
  type ResolvedNode,
} from "./layout.js";
import {
  Box,
  Image,
  layout,
  render,
  Text,
  type ComputedLayout,
  type LayoutNode,
} from "./index.js";

const Jimp = createJimp();

/**
 * A monospace bitmap font with no glyph images: every printable ASCII
 * character is 10px wide and lines are 20px high, so text is easy to measure
 */
const mono: BmFont = {
  chars: Object.fromEntries(
    Array.from({ length: 95 }, (_, i) => [
      String.fromCharCode(32 + i),
      {
        id: 32 + i,
        xadvance: 10,
        width: 0,
        height: 0,
        xoffset: 0,
        yoffset: 0,
        page: 0,
        x: 0,
        y: 0,
      },
    ]),
  ),
  kernings: {},
  common: { lineHeight: 20 },
  info: {},
  pages: [],
};

/** The x, y, width and height of each node, and the same for its children */
function boxes(result: ComputedLayout): unknown {
  const { x, y, width, height, children } = result;

  return children.length > 0
    ? { x, y, width, height, children: children.map(boxes) }
    : { x, y, width, height };
}

/** The boxes of the root's children */
async function childBoxes(tree: LayoutNode, width = 200, height = 100) {
  const result = await layout(tree, { width, height });

  return result.children.map(boxes);
}

const block = (props: Partial<LayoutNode> = {}): LayoutNode =>
  ({ type: "box", ...props }) as LayoutNode;

describe("sizing", () => {
  test("the root fills the image", async () => {
    const result = await layout(block(), { width: 300, height: 200 });

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    });
  });

  test("the root's margin is kept inside the image", async () => {
    const result = await layout(block({ margin: [10, 20] }), {
      width: 300,
      height: 200,
    });

    expect(boxes(result)).toStrictEqual({
      x: 20,
      y: 10,
      width: 260,
      height: 180,
    });
  });

  test("without a size the image is the size of the tree", async () => {
    const tree = block({
      padding: 5,
      children: [block({ width: 40, height: 30 })],
    });
    const result = await layout(tree);
    const image = await render(tree, { Jimp });

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 50,
      height: 40,
      children: [{ x: 5, y: 5, width: 40, height: 30 }],
    });
    expect(image.width).toBe(50);
    expect(image.height).toBe(40);
  });

  test("an auto root hugs its content in a fixed size image", async () => {
    const result = await layout(
      block({ width: "auto", height: "auto", padding: 10 }),
      { width: 300, height: 200 },
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
    });
  });

  test("percentages are of the parent's content box", async () => {
    expect(
      await childBoxes(
        block({
          padding: 10,
          direction: "row",
          children: [block({ width: "25%", height: "50%" })],
        }),
      ),
    ).toStrictEqual([{ x: 10, y: 10, width: 45, height: 40 }]);
  });

  // Checked against Chromium
  test("percentage widths in an auto-sized box are of the width it ends up with", async () => {
    const underlined = (width: LayoutNode["width"]) =>
      block({
        font: mono,
        padding: 10,
        children: [Text({ children: "Title" }), block({ width, height: 2 })],
      });
    const [full, half] = await childBoxes(
      block({
        align: "start",
        children: [underlined("100%"), underlined("50%")],
      }),
    );

    expect(full).toMatchObject({
      width: 70,
      children: [
        { x: 10, width: 50 },
        { x: 10, width: 50, height: 2 },
      ],
    });
    expect(half).toMatchObject({
      width: 70,
      children: [{ width: 50 }, { x: 10, width: 25, height: 2 }],
    });
  });

  test("percentages of an auto-sized box's width limit its children", async () => {
    expect(
      await childBoxes(
        block({
          align: "start",
          children: [
            block({
              children: [
                block({ width: 80, height: 10 }),
                block({ minWidth: "25%", alignSelf: "end", height: 10 }),
                block({ width: 60, maxWidth: "50%", height: 10 }),
              ],
            }),
          ],
        }),
      ),
    ).toMatchObject([
      {
        width: 80,
        height: 30,
        children: [
          { x: 0, width: 80 },
          { x: 60, width: 20 },
          { x: 0, width: 40 },
        ],
      },
    ]);
  });

  test("an auto-sized box fits a stretched child with an aspect ratio", async () => {
    expect(
      await childBoxes(
        block({
          align: "start",
          children: [
            block({
              children: [
                block({ width: 120, height: 20 }),
                block({ aspectRatio: 2 }),
              ],
            }),
          ],
        }),
        200,
        200,
      ),
    ).toStrictEqual([
      {
        x: 0,
        y: 0,
        width: 120,
        height: 80,
        children: [
          { x: 0, y: 0, width: 120, height: 20 },
          { x: 0, y: 20, width: 120, height: 60 },
        ],
      },
    ]);
  });

  test("nested width dependencies in an auto-sized column need a second pass", async () => {
    const result = await layout(
      block({
        children: [
          block({ width: 200, height: 50 }),
          block({ children: [block({ aspectRatio: 1 })] }),
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 250,
      children: [
        { x: 0, y: 0, width: 200, height: 50 },
        {
          x: 0,
          y: 50,
          width: 200,
          height: 200,
          children: [{ x: 0, y: 50, width: 200, height: 200 }],
        },
      ],
    });
  });

  test("only children whose width depends on the box need a second layout pass", () => {
    const child = (
      props: Record<string, unknown>,
      children: ResolvedNode[] = [],
      type: "box" | "text" | "image" = "box",
    ) =>
      ({
        node: { type, ...props },
        children,
      }) as unknown as ResolvedNode;

    expect(hasWidthDependency(child({}))).toBe(false);
    expect(hasWidthDependency(child({ width: 80 }))).toBe(false);
    expect(hasWidthDependency(child({ width: "auto" }))).toBe(false);
    expect(hasWidthDependency(child({ width: "50%" }))).toBe(true);
    expect(hasWidthDependency(child({ minWidth: "25%" }))).toBe(true);
    expect(hasWidthDependency(child({ maxWidth: "50%" }))).toBe(true);
    expect(hasWidthDependency(child({ aspectRatio: 2 }))).toBe(true);
    expect(hasWidthDependency(child({}, [child({ width: "50%" })]))).toBe(true);
    expect(hasWidthDependency(child({}, [child({ aspectRatio: 2 })]))).toBe(
      true,
    );
    expect(hasWidthDependency(child({}, [child({ minWidth: "25%" })]))).toBe(
      true,
    );
    expect(hasWidthDependency(child({}, [child({ maxWidth: "50%" })]))).toBe(
      true,
    );
    expect(hasWidthDependency(child({}, [], "image"))).toBe(true);
    expect(hasWidthDependency(child({ height: 20 }, [], "image"))).toBe(true);
    expect(hasWidthDependency(child({ width: 40 }, [], "image"))).toBe(false);
    expect(hasWidthDependency(child({ width: "50%" }, [], "image"))).toBe(true);
    expect(hasWidthDependency(child({}, [child({}, [], "image")]))).toBe(true);
    expect(hasWidthDependency(child({}, [], "text"))).toBe(true);
    expect(hasWidthDependency(child({ height: 20 }, [], "text"))).toBe(true);
    expect(hasWidthDependency(child({ width: 80 }, [], "text"))).toBe(false);
    expect(hasWidthDependency(child({}, [child({}, [], "text")]))).toBe(true);
    expect(hasWidthDependency(child({ direction: "row", wrap: true }))).toBe(
      true,
    );
    expect(
      hasWidthDependency(child({ direction: "row", wrap: true, height: 20 })),
    ).toBe(true);
    expect(hasWidthDependency(child({ direction: "row" }))).toBe(false);
    expect(hasWidthDependency(child({ wrap: true }))).toBe(false);
    expect(
      hasWidthDependency(child({}, [child({ direction: "row", wrap: true })])),
    ).toBe(true);
    expect(
      hasWidthDependency(child({ position: "absolute", width: "100%" })),
    ).toBe(false);
    expect(
      hasWidthDependency(child({ position: "absolute", aspectRatio: 2 })),
    ).toBe(false);
    expect(
      hasWidthDependency(child({ position: "absolute" }, [], "image")),
    ).toBe(false);
    expect(
      hasWidthDependency(child({ position: "absolute" }, [], "text")),
    ).toBe(false);
    expect(
      hasWidthDependency(
        child({ position: "absolute" }, [
          child({ direction: "row", wrap: true }),
        ]),
      ),
    ).toBe(false);
    expect(
      hasWidthDependency(
        child({ position: "absolute" }, [child({ aspectRatio: 2 })]),
      ),
    ).toBe(false);
    expect(
      hasWidthDependency(
        child({}, [child({ position: "absolute" }, [child({ width: "50%" })])]),
      ),
    ).toBe(false);
  });

  test("nested percentage widths and aspect ratios use an auto-sized column's final width", async () => {
    const result = await layout(
      block({
        children: [
          block({ width: 200, height: 50 }),
          block({
            children: [
              block({ width: "50%", height: 10 }),
              block({ width: 150, maxWidth: "50%", height: 10 }),
              block({ minWidth: "50%", alignSelf: "end", height: 10 }),
              block({ width: "50%", aspectRatio: 1 }),
            ],
          }),
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 180,
      children: [
        { x: 0, y: 0, width: 200, height: 50 },
        {
          x: 0,
          y: 50,
          width: 200,
          height: 130,
          children: [
            { x: 0, y: 50, width: 100, height: 10 },
            { x: 0, y: 60, width: 100, height: 10 },
            { x: 100, y: 70, width: 100, height: 10 },
            { x: 0, y: 80, width: 100, height: 100 },
          ],
        },
      ],
    });
  });

  test("nested absolute subtrees don't trigger a second pass", async () => {
    const tree = block({
      children: [
        block({ width: 200, height: 50 }),
        block({
          children: [
            block({
              position: "absolute",
              width: "50%",
              aspectRatio: 1,
            }),
          ],
        }),
      ],
    });
    const root = await resolveTree(tree, {}, () => {
      throw new Error("no images");
    });
    const result = boxes(await layout(tree));

    layOut(root, {});
    expect(root.children[1]!.hasWidthDependency).toBe(false);
    expect(hasWidthDependency(root)).toBe(false);
    expect(result).toStrictEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 50,
      children: [
        { x: 0, y: 0, width: 200, height: 50 },
        {
          x: 0,
          y: 50,
          width: 200,
          height: 0,
          children: [{ x: 0, y: 50, width: 100, height: 100 }],
        },
      ],
    });
  });

  test("an auto-sized column wraps text at a constrained width", async () => {
    const result = await layout(
      block({
        font: mono,
        children: [
          block({
            height: 80,
            minWidth: 80,
            maxWidth: 120,
            padding: [2, 6],
            justify: "end",
            alignSelf: "end",
            children: [
              Text({
                children: "a b c d e f g h i j",
                maxLines: 2,
                alignSelf: "stretch",
              }),
            ],
          }),
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      children: [
        {
          x: 0,
          y: 0,
          width: 120,
          height: 80,
          children: [{ x: 6, y: 38, width: 108, height: 40 }],
        },
      ],
    });
  });

  test("an auto-sized column wraps a row at the column's final width", async () => {
    const result = await layout(
      block({
        maxWidth: 100,
        children: [
          block({
            direction: "row",
            wrap: true,
            children: [
              block({ width: 80, height: 20 }),
              block({ width: 80, height: 20 }),
            ],
          }),
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 40,
      children: [
        {
          x: 0,
          y: 0,
          width: 100,
          height: 40,
          children: [
            { x: 0, y: 0, width: 80, height: 20 },
            { x: 0, y: 20, width: 80, height: 20 },
          ],
        },
      ],
    });
  });

  test("a plain auto-sized column skips the second layout pass", async () => {
    const root = await resolveTree(
      block({ children: [block({ width: 200, height: 50 })] }),
      {},
      () => {
        throw new Error("no images");
      },
    );

    layOut(root, {});
    // First pass asks for the flex basis and the final frame; a second pass
    // would lay the child out again with the box's width as its baseWidth.
    expect(root.children[0]!.cache.size).toBe(2);
  });

  test("min and max sizes win over the size", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [
            block({ width: 10, minWidth: 30, height: 10 }),
            block({ width: 100, maxWidth: 50, height: 300, maxHeight: "50%" }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 30, height: 10 },
      { x: 30, y: 0, width: 50, height: 50 },
    ]);
  });

  test("a box is never smaller than its padding and border", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [
            block({ width: 4, height: 4, padding: 5, borderWidth: 2 }),
          ],
        }),
      ),
    ).toStrictEqual([{ x: 0, y: 0, width: 14, height: 14 }]);
  });
});

describe("columns and rows", () => {
  test("a column stacks its children and stretches them across", async () => {
    expect(
      await childBoxes(
        block({
          padding: 10,
          gap: 5,
          children: [block({ height: 20 }), block({ height: 30 })],
        }),
      ),
    ).toStrictEqual([
      { x: 10, y: 10, width: 180, height: 20 },
      { x: 10, y: 35, width: 180, height: 30 },
    ]);
  });

  test("a row puts its children side by side and stretches them down", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          padding: [10, 20],
          gap: 5,
          children: [block({ width: 20 }), block({ width: 30 })],
        }),
      ),
    ).toStrictEqual([
      { x: 20, y: 10, width: 20, height: 80 },
      { x: 45, y: 10, width: 30, height: 80 },
    ]);
  });

  test("margins push children apart and in from the edges", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [
            block({ width: 20, margin: [5, 10] }),
            block({ width: 20, margin: [0, 0, 10, 5] }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 10, y: 5, width: 20, height: 90 },
      { x: 45, y: 0, width: 20, height: 90 },
    ]);
  });

  test("an auto-sized box hugs its children", async () => {
    const result = await layout(
      block({
        direction: "row",
        align: "start",
        children: [
          block({
            direction: "row",
            padding: 4,
            gap: 2,
            children: [
              block({ width: 10, height: 10 }),
              block({ width: 20, height: 16 }),
            ],
          }),
        ],
      }),
      { width: 200, height: 100 },
    );

    expect(boxes(result.children[0]!)).toStrictEqual({
      x: 0,
      y: 0,
      width: 40,
      height: 24,
      children: [
        { x: 4, y: 4, width: 10, height: 10 },
        { x: 16, y: 4, width: 20, height: 16 },
      ],
    });
  });

  test("nested boxes are positioned on the image, not their parent", async () => {
    const result = await layout(
      block({
        padding: 10,
        children: [block({ padding: 7, children: [block({ height: 5 })] })],
      }),
      { width: 100, height: 100 },
    );

    expect(boxes(result.children[0]!.children[0]!)).toStrictEqual({
      x: 17,
      y: 17,
      width: 66,
      height: 5,
    });
  });
});

describe("justify", () => {
  const row = (justify: string, count = 3) =>
    childBoxes(
      block({
        direction: "row",
        justify,
        children: Array.from({ length: count }, () =>
          block({ width: 20, height: 10 }),
        ),
      } as Partial<LayoutNode>),
      200,
      10,
    ).then((result) => result.map((box) => (box as { x: number }).x));

  test.each([
    ["start", [0, 20, 40]],
    ["center", [70, 90, 110]],
    ["end", [140, 160, 180]],
    ["space-between", [0, 90, 180]],
    ["space-around", [23, 90, 157]],
    ["space-evenly", [35, 90, 145]],
  ])("%s", async (justify, xs) => {
    expect(await row(justify)).toStrictEqual(xs);
  });

  test("space-between with one child puts it at the start", async () => {
    expect(await row("space-between", 1)).toStrictEqual([0]);
  });

  test("children that don't fit overflow on both sides when centered", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          justify: "center",
          children: [block({ width: 300, height: 10, shrink: 0 })],
        }),
      ),
    ).toStrictEqual([{ x: -50, y: 0, width: 300, height: 10 }]);
  });

  test.each(["space-between", "space-around", "space-evenly"] as const)(
    "children that don't fit start at the start with %s",
    async (justify) => {
      const children = [
        block({ width: 20, height: 150, shrink: 0 }),
        block({ width: 20, height: 100, shrink: 0 }),
      ];

      expect(
        await childBoxes(block({ justify, gap: 10, children })),
      ).toStrictEqual([
        { x: 0, y: 0, width: 20, height: 150 },
        { x: 0, y: 160, width: 20, height: 100 },
      ]);
    },
  );
});

describe("align", () => {
  const column = (align: string, alignSelf?: "start" | "center" | "end") =>
    childBoxes(
      block({
        align,
        children: [block({ width: 50, height: 10, alignSelf })],
      } as Partial<LayoutNode>),
    );

  test.each([
    ["start", 0],
    ["center", 75],
    ["end", 150],
  ])("%s", async (align, x) => {
    expect(await column(align)).toStrictEqual([
      { x, y: 0, width: 50, height: 10 },
    ]);
  });

  test("stretch doesn't change a set size", async () => {
    expect(await column("stretch")).toStrictEqual([
      { x: 0, y: 0, width: 50, height: 10 },
    ]);
  });

  test("alignSelf overrides the parent's align", async () => {
    expect(await column("start", "end")).toStrictEqual([
      { x: 150, y: 0, width: 50, height: 10 },
    ]);
  });

  test("end and center leave room for the margins", async () => {
    expect(
      await childBoxes(
        block({
          align: "end",
          children: [block({ width: 50, height: 10, margin: [0, 10] })],
        }),
      ),
    ).toStrictEqual([{ x: 140, y: 0, width: 50, height: 10 }]);
  });
});

describe("grow and shrink", () => {
  test("grow shares out the spare space", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          gap: 10,
          children: [
            block({ width: 20 }),
            block({ grow: 1 }),
            block({ width: 30, grow: 2 }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 20, height: 100 },
      { x: 30, y: 0, width: 43, height: 100 },
      { x: 83, y: 0, width: 117, height: 100 },
    ]);
  });

  test("grow below 1 takes only that share of the spare space", async () => {
    // The filled part of a progress bar at 70%
    expect(
      await childBoxes(
        block({ direction: "row", children: [block({ grow: 0.7 })] }),
      ),
    ).toStrictEqual([{ x: 0, y: 0, width: 140, height: 100 }]);

    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [
            block({ width: 40, grow: 0.25 }),
            block({ width: 60, grow: 0.5 }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 65, height: 100 },
      { x: 65, y: 0, width: 110, height: 100 },
    ]);
  });

  test("justify places the space a grow below 1 leaves", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          justify: "center",
          children: [block({ width: 40 }), block({ grow: 0.5 })],
        }),
      ),
    ).toStrictEqual([
      { x: 40, y: 0, width: 40, height: 100 },
      { x: 80, y: 0, width: 80, height: 100 },
    ]);
  });

  test("grow below 1 takes only that share of a column's spare space", async () => {
    expect(
      await childBoxes(
        block({
          children: [block({ height: 20, grow: 0.25 }), block({ grow: 0.25 })],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 200, height: 40 },
      { x: 0, y: 40, width: 200, height: 20 },
    ]);
  });

  test("a child that hits its min while shrink adds up to less than 1", async () => {
    // The second takes back its share of all the missing space, as in CSS
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [
            block({ width: 150, minWidth: 130, shrink: 0.25 }),
            block({ width: 150, shrink: 0.25 }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 130, height: 100 },
      { x: 130, y: 0, width: 125, height: 100 },
    ]);
  });

  test("a child that hits its max gives the rest to the others", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [block({ grow: 1, maxWidth: 50 }), block({ grow: 1 })],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 50, height: 100 },
      { x: 50, y: 0, width: 150, height: 100 },
    ]);
  });

  test("shrink takes space from bigger children first", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [block({ width: 100 }), block({ width: 200 })],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 67, height: 100 },
      { x: 67, y: 0, width: 133, height: 100 },
    ]);
  });

  test("shrink: 0 keeps a child's size", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [block({ width: 150, shrink: 0 }), block({ width: 150 })],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 150, height: 100 },
      { x: 150, y: 0, width: 50, height: 100 },
    ]);
  });

  test("shrink below 1 takes back only that share of the missing space", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [
            block({ width: 200, shrink: 0.5 }),
            block({ width: 100, shrink: 0 }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 150, height: 100 },
      { x: 150, y: 0, width: 100, height: 100 },
    ]);
  });

  describe("min and max apply when flexing, not to the basis", () => {
    // CSS Flexbox §9.2 step 3 measures the flex base size without the min
    // and max; only the hypothetical main size is clamped. §9.7 then clamps
    // targets inside its loop and freezes the items that hit a limit.
    const sizes = async (tree: LayoutNode, along: "width" | "height") =>
      (await childBoxes(tree, 100, 100)).map(
        (box) => (box as Record<string, number>)[along],
      );

    test("a min doesn't take space from the others before it's needed", async () => {
      // Flex base sizes 0 and 0, hypothetical sizes 80 and 0, so they grow.
      // §9.7 step 3: initial free space 100 - 0 - 0 = 100. Step 4c: targets
      // 50 and 50. Step 4d: the first is clamped to 80, a min violation of
      // +30, so it's frozen. Again: 100 - 80 - 0 = 20 goes to the second.
      expect(
        await sizes(
          block({
            direction: "row",
            children: [block({ minWidth: 80, grow: 1 }), block({ grow: 1 })],
          }),
          "width",
        ),
      ).toStrictEqual([80, 20]);

      // Factors add up to 0.5, so step 4b uses 100 * 0.5 = 50: targets 25
      // and 25. The first is clamped to 80 and frozen. Again: the free space
      // is 20, and 0.25 of the initial 100 is 25, which is more, so the
      // second gets the 20.
      expect(
        await sizes(
          block({
            direction: "row",
            children: [
              block({ minWidth: 80, grow: 0.25 }),
              block({ grow: 0.25 }),
            ],
          }),
          "width",
        ),
      ).toStrictEqual([80, 20]);
    });

    test("in a column", async () => {
      // The same as the first row above, along the height
      expect(
        await sizes(
          block({
            children: [block({ minHeight: 80, grow: 1 }), block({ grow: 1 })],
          }),
          "height",
        ),
      ).toStrictEqual([80, 20]);
    });

    test("with a basis from the content", async () => {
      // "abc" is 30 wide: flex base size 30, hypothetical size 80. Initial
      // free space 100 - 30 - 0 = 70, so targets 65 and 35. The first is
      // clamped to 80 and frozen, and the second gets 100 - 80 = 20.
      expect(
        await sizes(
          block({
            direction: "row",
            align: "start",
            children: [
              { type: "text", text: "abc", font: mono, minWidth: 80, grow: 1 },
              block({ grow: 1 }),
            ],
          }),
          "width",
        ),
      ).toStrictEqual([80, 20]);
    });

    test("a max while shrinking", async () => {
      // Flex base sizes 150 and 100, hypothetical sizes 40 and 100: 140 is
      // more than 100, so they shrink. Initial free space 100 - 150 - 100 =
      // -150, shared by shrink times the base size, 150 : 100: targets 60
      // and 40. The first is clamped to 40, a max violation of -20, so it's
      // frozen. Again: 100 - 40 - 100 = -60 comes off the second, which is 40
      // wide after all. (Clamping the basis first gave 29 and 71.)
      expect(
        await sizes(
          block({
            direction: "row",
            children: [
              block({ width: 150, maxWidth: 40 }),
              block({ width: 100 }),
            ],
          }),
          "width",
        ),
      ).toStrictEqual([40, 60]);

      expect(
        await sizes(
          block({
            children: [
              block({ height: 150, maxHeight: 40 }),
              block({ height: 100 }),
            ],
          }),
          "height",
        ),
      ).toStrictEqual([40, 60]);
    });
  });

  test("shrink is by the size inside the padding", async () => {
    // §9.7 step 4c: the scaled flex shrink factor is the shrink times the
    // inner flex base size, 100 - 40 = 60 for the first and 100 for the
    // second. 100 is missing, so the first loses 100 * 60 / 160 = 37.5 and
    // is 62.5 wide, and the second loses 62.5 and is 37.5 wide. The edge at
    // 62.5 is rounded to 63.
    expect(
      await childBoxes(
        block({
          direction: "row",
          children: [
            block({ width: 100, padding: [0, 20] }),
            block({ width: 100 }),
          ],
        }),
        100,
        100,
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 63, height: 100 },
      { x: 63, y: 0, width: 37, height: 100 },
    ]);
  });

  test("distribute shares out what's left when a child with a grow below 1 hits its max", () => {
    const item = { basis: 0, shrink: 1, min: 0, max: Infinity };

    // The second takes its share of all the space, as in CSS
    expect(
      distribute(
        [
          { ...item, grow: 0.5, max: 10 },
          { ...item, grow: 0.25 },
        ],
        100,
      ),
    ).toStrictEqual([10, 25]);
  });

  test("distribute shares out what's left when a child with a grow below 1 hits its min", () => {
    const item = { basis: 0, shrink: 1, min: 0, max: Infinity };

    expect(
      distribute(
        [
          { ...item, grow: 0.25, min: 80 },
          { ...item, grow: 0.25 },
        ],
        100,
      ),
    ).toStrictEqual([80, 20]);
  });

  test("distribute freezes items whose basis is already past their limit", () => {
    const item = { basis: 0, grow: 0, shrink: 0, min: 0, max: Infinity };

    // Growing, the first is held at its max and the second takes its share
    // of the space left beside that, not beside the basis
    expect(
      distribute(
        [
          { ...item, basis: 100, max: 50, grow: 0.5 },
          { ...item, grow: 0.25 },
        ],
        200,
      ),
    ).toStrictEqual([50, 37.5]);

    // Shrinking, the first is held at its min
    expect(
      distribute(
        [
          { ...item, min: 50, shrink: 0.5 },
          { ...item, basis: 200, shrink: 0.5 },
        ],
        100,
      ),
    ).toStrictEqual([50, 125]);
  });

  test("distribute freezes items at their limits", () => {
    const item = { basis: 0, grow: 1, shrink: 1, min: 0, max: Infinity };

    expect(
      distribute([{ ...item, max: 10 }, { ...item, min: 80 }, item], 120),
    ).toStrictEqual([10, 80, 30]);
  });
});

describe("minimum sizes", () => {
  const text = (content: string, props: object = {}): LayoutNode => ({
    type: "text",
    text: content,
    font: mono,
    ...props,
  });

  test("text doesn't shrink narrower than its longest word", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [block({ width: 150 }), text("one three")],
        }),
      ),
    ).toStrictEqual([
      // Both shrink, by their size
      { x: 0, y: 0, width: 125, height: 0 },
      { x: 125, y: 0, width: 75, height: 40 },
    ]);
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [block({ width: 160, shrink: 0 }), text("one three")],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 160, height: 0 },
      // "three" is 50 wide
      { x: 160, y: 0, width: 50, height: 40 },
    ]);
  });

  test("text that can't fit overflows rather than breaking words", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [block({ width: 190, shrink: 0 }), text("one three")],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 190, height: 0 },
      { x: 190, y: 0, width: 50, height: 40 },
    ]);
  });

  test("minWidth: 0 lets text shrink and break words", async () => {
    expect(
      (
        await childBoxes(
          block({
            direction: "row",
            align: "start",
            children: [
              block({ width: 180, shrink: 0 }),
              text("one three", { minWidth: 0 }),
            ],
          }),
        )
      )[1],
    ).toStrictEqual({ x: 180, y: 0, width: 20, height: 100 });
  });

  test("a box doesn't shrink narrower than what's in it", async () => {
    const chip = block({ padding: 5, children: [text("tag")] });

    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [block({ width: 300 }), chip, chip],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 120, height: 0 },
      {
        x: 120,
        y: 0,
        width: 40,
        height: 30,
        children: [{ x: 125, y: 5, width: 30, height: 20 }],
      },
      {
        x: 160,
        y: 0,
        width: 40,
        height: 30,
        children: [{ x: 165, y: 5, width: 30, height: 20 }],
      },
    ]);
  });

  test("a box with overflow: hidden can shrink, clipping its content", async () => {
    expect(
      (
        await childBoxes(
          block({
            direction: "row",
            align: "start",
            children: [
              block({ width: 180, shrink: 0 }),
              block({ overflow: "hidden", children: [text("three")] }),
            ],
          }),
        )
      )[1],
    ).toMatchObject({ x: 180, y: 0, width: 20 });
  });

  test("children of a column don't shrink shorter than their content", async () => {
    expect(
      await childBoxes(
        block({
          children: [block({ height: 80 }), text("one two three four")],
        }),
        100,
        100,
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 100, height: 60 },
      { x: 0, y: 60, width: 100, height: 40 },
    ]);
  });

  test("text in a row starts from its unwrapped width when sharing space", async () => {
    // CSS Flexbox §9.2 step 3: a flex base size from the content is the
    // max-content size, not capped at the space there is. The texts are 300
    // and 100 wide unwrapped, 400 in a 200 row, so 200 is missing. It's
    // taken by shrink times the base size, 300 : 100, so the first loses
    // 150 and the second 50: widths 150 and 50. Neither goes below its
    // longest word (60 and 50). (Capping the first at 200 gave 133 and 67.)
    const widths = (
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [
            text("abcde abcde abcde abcde abcdef"),
            text("abcd abcde"),
          ],
        }),
      )
    ).map((box) => (box as { x: number; width: number }).width);

    expect(widths).toStrictEqual([150, 50]);
  });

  test("text with shrink: 0 in a row keeps its unwrapped width", async () => {
    // Its flex base size is its max-content width, 300, and it can't
    // shrink, so it overflows the 200 row like CSS rather than wrapping
    expect(
      (
        await childBoxes(
          block({
            direction: "row",
            align: "start",
            children: [text("abcde abcde abcde abcde abcdef", { shrink: 0 })],
          }),
        )
      )[0],
    ).toStrictEqual({ x: 0, y: 0, width: 300, height: 20 });
  });
});

describe("aspectRatio", () => {
  test("gives the height from the width", async () => {
    expect(
      await childBoxes(block({ children: [block({ aspectRatio: 4 })] })),
    ).toStrictEqual([{ x: 0, y: 0, width: 200, height: 50 }]);
  });

  test("gives the width from the height, e.g. when a row stretches it", async () => {
    expect(
      await childBoxes(
        block({ direction: "row", children: [block({ aspectRatio: 0.5 })] }),
      ),
    ).toStrictEqual([{ x: 0, y: 0, width: 50, height: 100 }]);
  });

  test("sizes a box from its content's width", async () => {
    expect(
      await childBoxes(
        block({
          align: "start",
          children: [
            block({ aspectRatio: 2, children: [block({ width: 60 })] }),
          ],
        }),
      ),
    ).toStrictEqual([
      {
        x: 0,
        y: 0,
        width: 60,
        height: 30,
        children: [{ x: 0, y: 0, width: 60, height: 0 }],
      },
    ]);
  });

  describe("when space is short", () => {
    /** The sizes of `node` and a sibling that takes the rest of 200x100 */
    const sizes = async (
      direction: "row" | "column",
      node: LayoutNode,
      align: "start" | "stretch" = "start",
    ) => {
      const result = await layout(
        block({
          direction,
          align,
          children: [node, block({ width: 400, height: 400 })],
        }),
        { width: 200, height: 100 },
      );

      return result.children.map(({ width, height }) => [width, height]);
    };

    test("a box with a height keeps its width in a row", async () => {
      const square = block({ height: 90, aspectRatio: 1 });

      expect((await sizes("row", square))[0]).toStrictEqual([90, 90]);
      // also inside another box
      expect(
        (await sizes("row", block({ children: [square] })))[0],
      ).toStrictEqual([90, 90]);
    });

    test("a stretched box keeps its width in a row", async () => {
      expect(
        await sizes("row", block({ aspectRatio: 1 }), "stretch"),
      ).toStrictEqual([
        [100, 100],
        [100, 400],
      ]);
    });

    test("a box keeps its height in a column", async () => {
      expect(
        await sizes("column", block({ width: 60, aspectRatio: 1 })),
      ).toStrictEqual([
        [60, 60],
        [400, 40],
      ]);
      expect(
        (await sizes("column", block({ aspectRatio: 4 }), "stretch"))[0],
      ).toStrictEqual([200, 50]);
    });

    test.each([{ minWidth: 0 }, { overflow: "hidden" as const }])(
      "a box with %o can still shrink",
      async (props) => {
        // The two shrink by 290 in proportion to 90 and 400: 90 * 200 / 490
        expect(
          (
            await sizes("row", block({ height: 90, aspectRatio: 1, ...props }))
          )[0],
        ).toStrictEqual([37, 90]);
      },
    );
  });

  test("throws for a ratio that isn't positive", async () => {
    await expect(
      layout(block({ aspectRatio: 0 }), { width: 10, height: 10 }),
    ).rejects.toThrow();
  });
});

describe("wrap", () => {
  const tile = (props: Partial<LayoutNode> = {}) =>
    block({ width: 50, height: 20, ...props });

  test("starts a new line when a child doesn't fit", async () => {
    const result = await layout(
      block({
        direction: "row",
        wrap: true,
        gap: 10,
        children: Array.from({ length: 5 }, () => tile()),
      }),
      { width: 200, height: 100 },
    );

    expect(result.children.map((child) => [child.x, child.y])).toStrictEqual([
      [0, 0],
      [60, 0],
      [120, 0],
      [0, 30],
      [60, 30],
    ]);
  });

  test("an auto-sized box is as tall as its lines", async () => {
    expect(
      (
        await childBoxes(
          block({
            children: [
              block({
                direction: "row",
                wrap: true,
                gap: 10,
                children: [tile(), tile({ height: 30 }), tile(), tile()],
              }),
            ],
          }),
          180,
          200,
        )
      )[0],
    ).toMatchObject({ y: 0, width: 180, height: 60 });
  });

  test("lines are justified and stretched on their own", async () => {
    const result = await layout(
      block({
        direction: "row",
        wrap: true,
        justify: "center",
        align: "stretch",
        children: [
          tile({ width: 80 }),
          tile({ width: 80, height: 40 }),
          tile({ width: 80, height: "auto" }),
        ],
      }),
      { width: 200, height: 200 },
    );

    expect(result.children.map(boxes)).toStrictEqual([
      { x: 20, y: 0, width: 80, height: 20 },
      { x: 100, y: 0, width: 80, height: 40 },
      // Alone on its line, centered, and as tall as the line
      { x: 60, y: 40, width: 80, height: 0 },
    ]);
  });

  test("children grow to fill their own line", async () => {
    const result = await layout(
      block({
        direction: "row",
        wrap: true,
        children: [
          tile({ width: 120, grow: 1 }),
          tile({ width: 120, grow: 1 }),
        ],
      }),
      { width: 200, height: 100 },
    );

    expect(result.children.map(boxes)).toStrictEqual([
      { x: 0, y: 0, width: 200, height: 20 },
      { x: 0, y: 20, width: 200, height: 20 },
    ]);
  });

  test("wraps a column into more columns", async () => {
    const result = await layout(
      block({
        wrap: true,
        align: "start",
        children: [tile(), tile(), tile()],
      }),
      { width: 200, height: 50 },
    );

    expect(result.children.map((child) => [child.x, child.y])).toStrictEqual([
      [0, 0],
      [0, 20],
      [50, 0],
    ]);
  });

  test("text wraps inside a wrapped line", async () => {
    const result = await layout(
      block({
        direction: "row",
        wrap: true,
        gap: 10,
        children: [
          { type: "text", text: "alpha", font: mono },
          { type: "text", text: "beta", font: mono },
          { type: "text", text: "gamma", font: mono },
        ],
      }),
      { width: 120, height: 100 },
    );

    expect(result.children.map(boxes)).toStrictEqual([
      { x: 0, y: 0, width: 50, height: 20 },
      { x: 60, y: 0, width: 40, height: 20 },
      { x: 0, y: 30, width: 50, height: 20 },
    ]);
  });
});

describe("absolute positioning", () => {
  test("places children in the padding box", async () => {
    const result = await layout(
      block({
        padding: 20,
        borderWidth: 5,
        children: [
          block({ height: 10 }),
          block({
            position: "absolute",
            top: 0,
            right: 10,
            width: 30,
            height: 30,
          }),
          block({ position: "absolute", left: "50%", bottom: 0, width: 10 }),
          block({ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }),
        ],
      }),
      { width: 200, height: 100 },
    );

    expect(result.children.map(boxes)).toStrictEqual([
      { x: 25, y: 25, width: 150, height: 10 },
      { x: 155, y: 5, width: 30, height: 30 },
      { x: 100, y: 95, width: 10, height: 0 },
      { x: 5, y: 5, width: 190, height: 90 },
    ]);
  });

  test("without insets, a child stays where it would have started", async () => {
    expect(
      await childBoxes(
        block({
          padding: 15,
          children: [block({ position: "absolute", width: 10, height: 10 })],
        }),
      ),
    ).toStrictEqual([{ x: 15, y: 15, width: 10, height: 10 }]);
  });

  test("without insets, justify and align place a child as if it were the only one", async () => {
    // CSS Flexbox §4.1: the static position of an absolute child is where
    // it would be as the sole flex item. In a 200x100 column, justify
    // center puts it (100 - 10) / 2 = 45 down and align end puts it
    // 200 - 20 = 180 across.
    expect(
      await childBoxes(
        block({
          justify: "center",
          align: "end",
          children: [block({ position: "absolute", width: 20, height: 10 })],
        }),
      ),
    ).toStrictEqual([{ x: 180, y: 45, width: 20, height: 10 }]);

    // In a row with padding 10 the content box is 180x80 at (10, 10). With
    // margins of 5 the child takes 30x20 of it. Justify end: x = 10 + 5 +
    // (180 - 30) = 165. Align center: y = 10 + 5 + (80 - 20) / 2 = 45.
    expect(
      await childBoxes(
        block({
          direction: "row",
          padding: 10,
          justify: "end",
          align: "center",
          children: [
            block({ position: "absolute", width: 20, height: 10, margin: 5 }),
          ],
        }),
      ),
    ).toStrictEqual([{ x: 165, y: 45, width: 20, height: 10 }]);

    // An inset on one axis wins on that axis only, and alignSelf overrides
    // align. space-around centers a sole item, like CSS.
    expect(
      await childBoxes(
        block({
          direction: "row",
          justify: "space-around",
          align: "start",
          children: [
            block({ position: "absolute", width: 20, height: 10, top: 5 }),
            block({
              position: "absolute",
              width: 20,
              height: 10,
              left: 5,
              alignSelf: "end",
            }),
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 90, y: 5, width: 20, height: 10 },
      { x: 5, y: 90, width: 20, height: 10 },
    ]);
  });
});

describe("text", () => {
  const text = (content: string, props: object = {}): LayoutNode => ({
    type: "text",
    text: content,
    font: mono,
    ...props,
  });

  test("is as wide as its text, and as high as its lines", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [text("hello"), text("a\nbc")],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 50, height: 20 },
      { x: 50, y: 0, width: 20, height: 40 },
    ]);
  });

  test("wraps at the width of a column", async () => {
    const result = await layout(
      block({ padding: 10, children: [text("one two three four five")] }),
      { width: 120, height: 200 },
    );

    expect(boxes(result.children[0]!)).toStrictEqual({
      x: 10,
      y: 10,
      width: 100,
      height: 60,
    });
  });

  test("wraps when a row shrinks it", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [block({ width: 100, shrink: 0 }), text("one two three")],
        }),
        180,
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 100, height: 0 },
      { x: 100, y: 0, width: 80, height: 40 },
    ]);
  });

  test("maxLines cuts the text short with an ellipsis", async () => {
    const result = await layout(
      block({ children: [text("one two three four five", { maxLines: 2 })] }),
      { width: 100, height: 200 },
    );

    expect(result.children[0]!.height).toBe(40);
    expect(result.children[0]!.text).toBe("one two three f...");
  });

  test("maxLines leaves text that fits alone", async () => {
    const result = await layout(
      block({ children: [text("one two", { maxLines: 1 })] }),
      { width: 100, height: 200 },
    );

    expect(result.children[0]!.text).toBe("one two");
  });

  test("inherits its font from the boxes around it", async () => {
    const result = await layout(
      block({
        font: mono,
        children: [block({ children: [{ type: "text", text: "hi" }] })],
      }),
      { width: 100, height: 100 },
    );

    expect(result.children[0]!.children[0]!.height).toBe(20);
  });

  test("throws without a font", async () => {
    await expect(
      layout({ type: "text", text: "hi" }, { width: 10, height: 10 }),
    ).rejects.toThrow("layout: text needs a font");
  });

  test("throws for props bitmap fonts can't use", async () => {
    await expect(
      layout(text("hi", { color: "red", fontSize: 12 }), {
        width: 10,
        height: 10,
      }),
    ).rejects.toThrow(
      "layout: fontSize, color can only be used with fonts loaded with loadTTF",
    );
  });

  test("ignores inherited props bitmap fonts can't use", async () => {
    await expect(
      layout(block({ color: "red", children: [text("hi")] }), {
        width: 10,
        height: 10,
      }),
    ).resolves.toBeDefined();
  });
});

describe("images", () => {
  const picture = new Jimp({ width: 40, height: 20, color: 0xff0000ff });

  test("are their natural size, or keep their aspect ratio", async () => {
    expect(
      await childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [
            { type: "image", src: picture },
            { type: "image", src: picture, width: 20 },
            { type: "image", src: picture, height: 30 },
          ],
        }),
      ),
    ).toStrictEqual([
      { x: 0, y: 0, width: 40, height: 20 },
      { x: 40, y: 0, width: 20, height: 10 },
      { x: 60, y: 0, width: 60, height: 30 },
    ]);
  });

  test("don't shrink smaller than their size unless you let them", async () => {
    const row = (minWidth?: number) =>
      childBoxes(
        block({
          direction: "row",
          align: "start",
          children: [
            { type: "image", src: picture, width: 40, height: 20, minWidth },
            block({ width: 200, height: 10 }),
          ],
        }),
      );

    expect(await row()).toStrictEqual([
      { x: 0, y: 0, width: 40, height: 20 },
      { x: 40, y: 0, width: 160, height: 10 },
    ]);
    expect((await row(0))[0]).toStrictEqual({
      x: 0,
      y: 0,
      width: 33,
      height: 20,
    });
  });

  test("aspectRatio overrides the image's own", async () => {
    expect(
      await childBoxes(
        block({
          align: "start",
          children: [
            { type: "image", src: picture, width: 30, aspectRatio: 1 },
          ],
        }),
      ),
    ).toStrictEqual([{ x: 0, y: 0, width: 30, height: 30 }]);
  });

  test("stretch across a column, keeping their aspect ratio", async () => {
    expect(
      await childBoxes(block({ children: [{ type: "image", src: picture }] })),
    ).toStrictEqual([{ x: 0, y: 0, width: 200, height: 100 }]);
  });

  test("use the width of an auto-sized column's sibling", async () => {
    const result = await layout(
      block({
        children: [
          block({ width: 200, height: 50 }),
          { type: "image", src: picture },
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 150,
      children: [
        { x: 0, y: 0, width: 200, height: 50 },
        { x: 0, y: 50, width: 200, height: 100 },
      ],
    });
  });

  test("use the width of an auto-sized column's sibling when nested", async () => {
    const result = await layout(
      block({
        children: [
          block({ width: 200, height: 50 }),
          block({ children: [{ type: "image", src: picture }] }),
        ],
      }),
    );

    expect(boxes(result)).toStrictEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 150,
      children: [
        { x: 0, y: 0, width: 200, height: 50 },
        {
          x: 0,
          y: 50,
          width: 200,
          height: 100,
          children: [{ x: 0, y: 50, width: 200, height: 100 }],
        },
      ],
    });
  });

  test("are read with the Jimp class", async () => {
    const reads: unknown[] = [];
    const result = await layout(
      { type: "image", src: "picture.png", width: "auto", height: "auto" },
      {
        width: 100,
        height: 100,
        Jimp: {
          read: async (src) => {
            reads.push(src);
            return picture;
          },
        },
      },
    );

    expect(reads).toStrictEqual(["picture.png"]);
    expect(result.width).toBe(40);
  });

  test("throw for a path without a Jimp class to read it", async () => {
    await expect(
      layout({ type: "image", src: "picture.png" }, { width: 10, height: 10 }),
    ).rejects.toThrow("pass a Jimp class with a `read` method");
  });
});

describe("validation", () => {
  test("throws for unknown props", async () => {
    await expect(
      layout(
        // @ts-expect-error testing an invalid prop
        { type: "box", justifyContent: "center" },
        { width: 10, height: 10 },
      ),
    ).rejects.toThrow("justifyContent");
  });

  test("throws for invalid values deep in the tree", async () => {
    await expect(
      layout(
        block({
          children: [block({ children: [block({ width: "wide" as "auto" })] })],
        }),
        { width: 10, height: 10 },
      ),
    ).rejects.toThrow(/children[\s\S]*width/);
  });

  test("throws for something that isn't a font", async () => {
    await expect(
      layout(
        // @ts-expect-error testing an invalid font
        { type: "text", text: "hi", font: "Inter" },
        { width: 10, height: 10 },
      ),
    ).rejects.toThrow("Expected a font from loadFont or loadTTF");
  });
});

describe("components", () => {
  test("build the same tree as objects", () => {
    const picture = new Jimp({ width: 1, height: 1 });

    expect(
      Box({
        direction: "row",
        children: [
          Text({ font: mono, children: ["Hello ", 42, null, false] }),
          [Image({ src: picture, width: 10 })],
          "plain",
          undefined,
          "",
        ],
      }),
    ).toStrictEqual({
      type: "box",
      direction: "row",
      children: [
        { type: "text", font: mono, text: "Hello 42" },
        { type: "image", src: picture, width: 10 },
        { type: "text", text: "plain" },
      ],
    });
  });

  test("Text can't contain other nodes", () => {
    expect(() => Text({ children: [Box()] })).toThrow(
      "Text can only contain strings and numbers",
    );
  });
});
