import { describe, expect, test } from "vitest";
import { createJimp } from "@jimp/core";
import type { VectorFont } from "@jimp/plugin-print";

import {
  Box,
  createElement as h,
  type BoxProps,
  type LayoutChildren,
} from "./index.js";

const Jimp = createJimp();

// createElement doesn't check fonts, so any object will do
const regular = {} as VectorFont;

describe("createElement", () => {
  test("builds the same tree as objects", () => {
    const picture = new Jimp({ width: 1, height: 1 });
    const name = "Jimp";

    expect(
      h(
        "box",
        { direction: "row", gap: 8 },
        h("text", { font: regular, fontSize: 12 }, "Hello ", name),
        h("image", { src: picture, width: 10 }),
        false,
        null,
        [1, 2].map((n) => h("box", { width: n })),
      ),
    ).toStrictEqual({
      type: "box",
      direction: "row",
      gap: 8,
      children: [
        { type: "text", font: regular, fontSize: 12, text: "Hello Jimp" },
        { type: "image", src: picture, width: 10 },
        { type: "box", width: 1, children: [] },
        { type: "box", width: 2, children: [] },
      ],
    });
  });

  test("props can be left out or null", () => {
    expect(h("box")).toStrictEqual({ type: "box", children: [] });
    expect(h("box", null, "Hi")).toStrictEqual({
      type: "box",
      children: [{ type: "text", text: "Hi" }],
    });
    expect(h("text", null, 4, 2)).toStrictEqual({ type: "text", text: "42" });
  });

  test("calls components with their props and children", () => {
    const tag = ({ label }: { label: string }) =>
      h("text", { font: regular }, "#", label);
    const panel = ({
      title,
      children,
    }: {
      title: string;
      children?: LayoutChildren;
    }) => h("box", { padding: 10 }, h("text", null, title), children);

    expect(h(tag, { label: "new" })).toStrictEqual({
      type: "text",
      font: regular,
      text: "#new",
    });
    expect(
      h(panel, { title: "Hi" }, h("box", { width: 1 }), h("box", { width: 2 })),
    ).toStrictEqual({
      type: "box",
      padding: 10,
      children: [
        { type: "text", text: "Hi" },
        { type: "box", width: 1, children: [] },
        { type: "box", width: 2, children: [] },
      ],
    });
    // The built-in components work too
    expect(h(Box, null, "Hi")).toStrictEqual(h("box", null, "Hi"));
  });

  test("passes one child as is and more as an array, like React", () => {
    const seen: unknown[] = [];
    const spy = (props: BoxProps & { children?: LayoutChildren }) => {
      seen.push(props.children);
      return Box(props);
    };

    h(spy, null);
    h(spy, null, "a");
    h(spy, null, "a", "b");

    expect(seen).toStrictEqual([undefined, "a", ["a", "b"]]);
  });

  test("checks types", () => {
    const tag = ({ label }: { label: string }) => h("text", null, label);

    // @ts-expect-error not a node type
    expect(() => h("div")).toThrow(
      'layout: createElement takes "box", "text", "image" or a component, not "div"',
    );
    // @ts-expect-error not a justify value
    h("box", { justify: "middle" });
    // @ts-expect-error an image needs a src
    expect(() => h("image", { width: 10 })).not.toThrow();
    // @ts-expect-error tag needs a label, so its props can't be null
    h(tag, null);
    // @ts-expect-error tag's label is a string
    h(tag, { label: 1 });
  });
});
