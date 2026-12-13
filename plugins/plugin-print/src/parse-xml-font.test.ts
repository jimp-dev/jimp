import { describe, expect, test } from "vitest";

import { parseXMLFont } from "./parse-xml-font.js";

const FONT = `<?xml version="1.0"?>
<!-- <char id="1"/> in a comment isn't read -->
<font>
  <info face="Tom &amp; &#x22;Jerry&#34; &gt;" size="32" bold='0' chasrset="" padding="1,2,3,4" spacing="-1,0"/>
  <common lineHeight="36" base="29" scaleW="256" scaleH="256" pages="2"/>
  <pages>
    <page id="0" file="a>b.png"/>
    <page id="1" file="b.png" />
  </pages>
  <chars count="2">
    <char id="60" x="1" y="2" width="3" height="4" xoffset="-5" yoffset="6" xadvance="7" page="0" chnl="15" letter="<"/>
    <char
      id="62" x="0" y="0" width="0" height="0"
      xoffset="0" yoffset="0" xadvance="0" page="1"
    ></char>
  </chars>
  <kernings count="1">
    <kerning first="60" second="62" amount="-2"/>
  </kernings>
</font>`;

describe("parseXMLFont", () => {
  const font = parseXMLFont(FONT);

  test("reads the info, decoding entities", () => {
    expect(font.info).toEqual({
      face: 'Tom & "Jerry" >',
      size: 32,
      bold: 0,
      charset: "",
      padding: [1, 2, 3, 4],
      spacing: [-1, 0],
    });
    expect(font.common).toEqual({
      lineHeight: 36,
      base: 29,
      scaleW: 256,
      scaleH: 256,
      pages: 2,
    });
  });

  test("reads every page", () => {
    expect(font.pages).toEqual(["a>b.png", "b.png"]);
  });

  test("reads characters and kernings", () => {
    expect(font.chars.map(({ id }) => id)).toEqual([60, 62]);
    expect(font.chars[0]).toMatchObject({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      xoffset: -5,
      yoffset: 6,
      xadvance: 7,
      page: 0,
    });
    expect(font.kernings).toEqual([{ first: 60, second: 62, amount: -2 }]);
  });

  test("reads fonts without kernings", () => {
    const { kernings } = parseXMLFont(
      FONT.replace(/<kernings[\s\S]*<\/kernings>/, ""),
    );

    expect(kernings).toEqual([]);
  });

  test("leaves unknown entities as they are", () => {
    const { info } = parseXMLFont(
      FONT.replace('face="Tom', 'face="&constructor; &foo; &#x110000; Tom'),
    );

    expect(info.face).toBe('&constructor; &foo; &#x110000; Tom & "Jerry" >');
  });

  test("throws for other XML", () => {
    expect(() => parseXMLFont("<svg><font/></svg>")).toThrow(
      "XML bitmap font doesn't have a <font> root",
    );
    expect(() => parseXMLFont("<font></font>")).toThrow(
      "needs <info> and <common>",
    );
    expect(() => parseXMLFont(FONT.replace('<page id="1"', "<page"))).toThrow(
      'every <page> needs id="N" and file="path"',
    );
  });

  test("is fast for malformed XML", () => {
    const start = performance.now();

    for (const part of [
      "<",
      "<a",
      '<a "',
      "<a b=",
      "<!--",
      "<![CDATA[",
      "<?",
      "&#",
      "<font ",
    ]) {
      expect(() => parseXMLFont("<" + part.repeat(50_000))).toThrow();
    }

    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
