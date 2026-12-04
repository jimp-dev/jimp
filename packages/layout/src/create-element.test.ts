import { describe, expect, test } from "vitest";
import { createJimp } from "@jimp/core";
import type { VectorFont } from "@jimp/plugin-print";

import {
  Box,
  createElement as h,
  type BoxNode,
  type BoxProps,
  type LayoutChildren,
  type TextNode,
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

  test("ignores key, like React", () => {
    const tag = ({ label }: { label: string }) => h("text", null, label);

    expect(h("box", { key: "a", width: 1 })).toStrictEqual({
      type: "box",
      width: 1,
      children: [],
    });
    expect(h(tag, { key: 1, label: "a" })).toStrictEqual({
      type: "text",
      text: "a",
    });
  });

  test("checks node types", () => {
    // @ts-expect-error not a node type
    expect(() => h("div")).toThrow(
      'layout: createElement takes "box", "text", "image" or a component, not "div"',
    );
    // @ts-expect-error not a justify value
    h("box", { justify: "middle" });
    // @ts-expect-error an image needs a src
    expect(() => h("image", { width: 10 })).not.toThrow();
  });

  test("checks component types", () => {
    const tag = ({ label }: { label: string }) => h("text", null, label);
    const panel = (props: { title?: string; children?: LayoutChildren }) =>
      h("box", null, props.title, props.children);
    const label = ({ children }: { children: string }) =>
      h("text", null, children);
    function list<T>(props: {
      items: T[];
      render: (item: T) => LayoutChildren;
    }) {
      return h("box", null, props.items.map(props.render));
    }

    // Returns what the component returns
    const node: TextNode = h(tag, { label: "a" });
    // @ts-expect-error tag returns a text node
    const box: BoxNode = h(tag, { label: "a" });

    // Props
    // @ts-expect-error tag needs a label, so its props can't be null
    h(tag, null);
    // @ts-expect-error or left out
    h(tag);
    // @ts-expect-error tag's label is a string
    h(tag, { label: 1 });
    // @ts-expect-error tag has no size prop
    h(tag, { label: "a", size: 1 });
    // All optional, so they can be null or left out
    h(panel, null);
    h(panel);

    // Children
    // @ts-expect-error tag takes no children
    h(tag, { label: "a" }, "b");
    h(panel, null, h("box"), "two", ["three"]);
    h(label, null, "one");
    // @ts-expect-error label's children are required
    h(label, null);
    // @ts-expect-error label takes one string, not a node
    expect(() => h(label, null, h("box"))).toThrow();
    // @ts-expect-error or two strings
    h(label, null, "a", "b");

    // A generic component, with an instantiation expression
    h(list<number>, { items: [1], render: (n) => n.toFixed(1) });

    expect([node, box]).toHaveLength(2);
  });
});
