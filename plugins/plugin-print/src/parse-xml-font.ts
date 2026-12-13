import type { LoadedFont } from "./load-bitmap-font.js";

// Comments, CDATA and processing instructions are matched so that the tags in
// them are skipped. One that isn't closed runs to the end of the file, so a
// file of unclosed ones isn't searched to the end from each one.
const TAG =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<([a-z]+)\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>/gi;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

function decodeEntities(value: string) {
  return value.replace(
    /&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi,
    (entity, hex?: string, decimal?: string, name?: string) => {
      if (name) {
        return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : entity;
      }

      const codePoint = hex ? parseInt(hex, 16) : parseInt(decimal!, 10);

      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    },
  );
}

function parseAttributes(source: string) {
  const attributes: Record<string, string> = {};

  for (const [, name, double, single] of source.matchAll(ATTRIBUTE)) {
    attributes[name!] = decodeEntities(double ?? single ?? "");
  }

  return attributes;
}

/** Every attribute is a number, apart from a few */
function parseValues(attributes: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => {
      switch (name) {
        case "face":
        case "charset":
          return [name, value];
        // A typo in some versions of Glyph Designer
        case "chasrset":
          return ["charset", value];
        case "padding":
        case "spacing":
          return [name, value.split(",").map((part) => parseInt(part, 10))];
        default:
          return [name, parseInt(value, 10)];
      }
    }),
  );
}

/**
 * Parse a BMFont in the XML format. Everything in these is an attribute, so it
 * only looks at the tags rather than being a full XML parser.
 */
export function parseXMLFont(data: string): LoadedFont {
  const font: Pick<LoadedFont, "pages" | "chars" | "kernings"> &
    Partial<LoadedFont> = { pages: [], chars: [], kernings: [] };
  let hasRoot = false;

  for (const [, tag, source = ""] of data.matchAll(TAG)) {
    if (!tag) {
      continue;
    }

    const attributes = parseAttributes(source);

    if (!hasRoot) {
      if (tag !== "font") {
        break;
      }

      hasRoot = true;
    } else if (tag === "info") {
      font.info ??= parseValues(attributes);
    } else if (tag === "common") {
      font.common ??= parseValues(
        attributes,
      ) as unknown as LoadedFont["common"];
    } else if (tag === "page") {
      const id = parseInt(attributes.id ?? "", 10);

      if (Number.isNaN(id) || attributes.file === undefined) {
        throw new Error(
          'XML bitmap font is malformed: every <page> needs id="N" and file="path"',
        );
      }

      font.pages[id] = attributes.file;
    } else if (tag === "char") {
      font.chars.push(
        parseValues(attributes) as unknown as LoadedFont["chars"][number],
      );
    } else if (tag === "kerning") {
      font.kernings.push(
        parseValues(attributes) as unknown as LoadedFont["kernings"][number],
      );
    }
  }

  if (!hasRoot) {
    throw new Error("XML bitmap font doesn't have a <font> root");
  }

  const { info, common, ...rest } = font;

  if (!info || !common) {
    throw new Error("XML bitmap font is malformed: needs <info> and <common>");
  }

  return { ...rest, info, common };
}
