import { afterEach, describe, expect, test, vi } from "vitest";
import path from "path";
import { fileURLToPath } from "url";

const fixture = (name: string) =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures", name);

// Bun and Deno define `self` on their main thread, without a `document`,
// which used to look like a web worker: the loaders fetched paths instead of
// reading them, and fetch can't load a path.
describe("in a runtime with a global self, like Bun and Deno", () => {
  async function load() {
    vi.stubGlobal("self", globalThis);
    vi.resetModules();

    return {
      runtime: await import("./runtime.js"),
      ttf: await import("./load-ttf.js"),
      bitmap: await import("./load-font.js"),
      fonts: await import("./fonts.js"),
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  test("isn't a web worker", async () => {
    const { runtime } = await load();

    expect(runtime.isWebWorker).toBe(false);
  });

  test("loadTTF reads a path from disk", async () => {
    const { ttf } = await load();
    const font = await ttf.loadTTF(fixture("Inter-Regular.otf"));

    expect(font.opentype.unitsPerEm).toBeGreaterThan(0);
  });

  test("loadFont reads a path from disk", async () => {
    const { bitmap, fonts } = await load();
    const font = await bitmap.loadFont(fonts.SANS_16_BLACK);

    expect(font.chars.A).toBeDefined();
  });
});
