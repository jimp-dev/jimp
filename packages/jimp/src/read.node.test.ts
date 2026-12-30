import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { getTestImagePath } from "@jimp/test-utils";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { Jimp } from "./index.js";

describe("read", () => {
  test("reports a missing file instead of fetching the path", async () => {
    // Node on Windows reports the absolute path
    await expect(Jimp.read("./does-not-exist.png")).rejects.toThrow(
      /ENOENT: no such file or directory, open '.*does-not-exist\.png'/,
    );
  });

  test("fetches data URLs", async () => {
    const image = new Jimp({ width: 2, height: 1, color: 0xff0000ff });
    const read = await Jimp.read(await image.getBase64("image/png"));

    expect(read.width).toBe(2);
    expect(read.getPixelColor(1, 0)).toBe(0xff0000ff);
  });
});

describe("read from a URL", () => {
  const MB = 1024 * 1024;
  /** How long the server leaves a response unfinished, in milliseconds */
  const STALL = 3000;
  let png: Buffer;
  /** Just over 1 MB */
  let bmp: Buffer;
  let server: Server;
  let origin: string;
  /** How much of the last /endless response was sent when it closed */
  let endless: Promise<number>;
  /** Whether Jimp closed the last unfinished response, and not the server */
  let stopped: Promise<boolean>;

  /** Leave a response unfinished, but not for so long that a test hangs */
  function stall(res: ServerResponse) {
    let isStopped = true;
    const timer = setTimeout(() => {
      isStopped = false;
      res.destroy();
    }, STALL);

    stopped = new Promise((resolve) =>
      res.on("close", () => {
        clearTimeout(timer);
        resolve(isStopped);
      }),
    );
  }

  /** The parts of a `Response` with a one chunk body that Jimp uses */
  function streamed(
    value: Uint8Array | { byteLength: number },
    { headers = new Headers(), cancel = async () => {} } = {},
  ) {
    const chunks = [{ done: false, value }];
    const read = async () => chunks.pop() ?? { done: true };

    return {
      ok: true,
      headers,
      body: { cancel, getReader: () => ({ read, cancel }) },
    };
  }

  /** The message of the error a read fails with */
  async function failure(read: Promise<unknown>) {
    try {
      await read;
    } catch (error) {
      return (error as Error).message;
    }

    return "no error";
  }

  const routes: Record<string, (res: ServerResponse) => void> = {
    // Node sends a Content-Length for end() without write()
    "/sized": (res) => res.end(png),
    // The pause keeps the parts apart
    "/streamed": (res) => {
      res.write(png.subarray(0, 10));
      setTimeout(() => res.end(png.subarray(10)), 20);
    },
    "/gzipped": (res) => {
      res.setHeader("Content-Encoding", "gzip");
      res.end(gzipSync(bmp));
    },
    // Ends after 64 MB, so a read without a limit does too
    "/endless": (res) => {
      let sent = 0;

      endless = new Promise((resolve) => res.on("close", () => resolve(sent)));

      const write = () => {
        while (sent < 64 * MB) {
          sent += MB;

          if (!res.write(Buffer.alloc(MB))) {
            res.once("drain", write);
            return;
          }
        }

        res.end();
      };

      write();
    },
    // Says it's 1 GB, and sends nothing
    "/huge": (res) => {
      res.setHeader("Content-Length", 1024 * MB);
      res.flushHeaders();
      stall(res);
    },
    "/silent": (res) => stall(res),
    "/stalled": (res) => {
      res.write(png.subarray(0, 10));
      stall(res);
    },
    "/trickle": (res) => {
      const timer = setInterval(() => res.write("."), 50);

      stall(res);
      res.on("close", () => clearInterval(timer));
    },
    "/broken": (res) => {
      res.write(png.subarray(0, 10));
      setTimeout(() => res.destroy(), 20);
    },
  };

  beforeAll(async () => {
    png = await new Jimp({ width: 2, height: 1, color: 0xff0000ff }).getBuffer(
      "image/png",
    );
    bmp = await new Jimp({ width: 600, height: 600 }).getBuffer("image/bmp");
    server = createServer((req, res) => {
      const route = routes[req.url!];

      if (route) {
        route(res);
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  test.each(["/sized", "/streamed"])(
    "%s: reads a file of maxBytes, but not a larger one",
    async (path) => {
      const image = await Jimp.read(origin + path, { maxBytes: png.length });

      expect(image.width).toBe(2);
      expect(image.getPixelColor(1, 0)).toBe(0xff0000ff);

      expect(
        await failure(Jimp.read(origin + path, { maxBytes: png.length - 1 })),
      ).toBe(
        `The file at ${origin}${path} is over the limit of ${png.length - 1} bytes set by maxBytes`,
      );
    },
  );

  test("stops the download at maxBytes", async () => {
    expect(
      await failure(Jimp.read(`${origin}/endless`, { maxBytes: MB })),
    ).toContain("bytes set by maxBytes");
    expect(await endless).toBeLessThan(64 * MB);
  });

  test("counts the bytes after decompression", async () => {
    expect(
      await failure(Jimp.read(`${origin}/gzipped`, { maxBytes: MB })),
    ).toContain("bytes set by maxBytes");
  });

  test("a Content-Length over maxBytes stops the download at once", async () => {
    expect(
      await failure(Jimp.read(`${origin}/huge`, { maxBytes: MB })),
    ).toContain(`over the limit of ${MB} bytes set by maxBytes`);
    // The server sent no body, so only the Content-Length can have stopped it
    expect(await stopped).toBe(true);
  });

  test("has no limit by default", async () => {
    vi.stubGlobal("fetch", async () => ({
      ...streamed(png, {
        headers: new Headers({ "Content-Length": `${1024 * MB}` }),
      }),
      arrayBuffer: async () => new Uint8Array(png).buffer,
    }));

    expect((await Jimp.read(`${origin}/sized`)).width).toBe(2);
    expect((await Jimp.readFrames(`${origin}/sized`)).frames).toHaveLength(1);
    // The same response is over a limit
    expect(
      await failure(Jimp.read(`${origin}/sized`, { maxBytes: 512 * MB })),
    ).toContain("bytes set by maxBytes");
  });

  test.each([
    ["fails", () => Promise.reject(new Error("can't cancel"))],
    ["never ends", () => new Promise<void>(() => {})],
  ])("reports the limit if cancelling %s", async (_, cancel) => {
    const chunk = new Uint8Array(20);

    for (const headers of [
      new Headers(),
      new Headers({ "Content-Length": "20" }),
    ]) {
      vi.stubGlobal("fetch", async () => streamed(chunk, { headers, cancel }));

      expect(
        await failure(Jimp.read(`${origin}/sized`, { maxBytes: 10 })),
      ).toContain("over the limit of 10 bytes set by maxBytes");
    }
  });

  test("maxBytes covers data URLs, which the error shortens", async () => {
    const url = `data:image/bmp;base64,${bmp.toString("base64")}`;
    const message = await failure(Jimp.read(url, { maxBytes: MB }));

    expect(message.length).toBeLessThan(400);
    expect(message).toContain("bytes set by maxBytes");
    expect((await Jimp.read(url, { maxBytes: 2 * MB })).width).toBe(600);
  });

  test.each(["/silent", "/stalled", "/trickle"])(
    "%s: gives up after timeout",
    async (path) => {
      expect(await failure(Jimp.read(origin + path, { timeout: 200 }))).toBe(
        `Fetching ${origin}${path} took longer than the 200 ms set by timeout`,
      );
      expect(await stopped).toBe(true);
    },
  );

  test.each([
    ["a Node.js stream", () => ({ body: Readable.from([png]) })],
    ["no headers or body", () => ({ headers: undefined })],
  ])("reads from a fetch polyfill with %s", async (_, parts) => {
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      headers: new Headers(),
      arrayBuffer: async () => new Uint8Array(png).buffer,
      ...parts(),
    }));

    const url = `${origin}/sized`;

    expect((await Jimp.read(url, { maxBytes: png.length })).width).toBe(2);
    expect(
      await failure(Jimp.read(url, { maxBytes: png.length - 1 })),
    ).toContain("bytes set by maxBytes");
  });

  test("maxBytes is only for URLs", async () => {
    const image = await Jimp.read(getTestImagePath("cops.jpg"), {
      maxBytes: 1,
    });

    expect(image.width).toBe(640);
    expect((await Jimp.read(png, { maxBytes: 1 })).width).toBe(2);
  });

  test("the options can be null in JavaScript", async () => {
    const url = `${origin}/sized`;
    const options = null as unknown as undefined;

    expect((await Jimp.read(url, options)).width).toBe(2);
    expect((await Jimp.readFrames(url, options)).frames).toHaveLength(1);
  });

  test("readFrames has the same limits", async () => {
    expect(
      await failure(Jimp.readFrames(`${origin}/sized`, { maxBytes: 10 })),
    ).toContain("over the limit of 10 bytes set by maxBytes");
    expect(
      await failure(Jimp.readFrames(`${origin}/silent`, { timeout: 200 })),
    ).toContain("200 ms set by timeout");
  });

  test.each(["read", "readFrames"] as const)(
    "%s cancels the body of an HTTP error without waiting for it",
    async (method) => {
      const url = `${origin}/missing`;

      for (const stop of [
        async () => {},
        () => Promise.reject(new Error("can't cancel")),
        () => new Promise<void>(() => {}),
      ]) {
        const cancel = vi.fn(stop);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
          cancel,
        });
        vi.stubGlobal("fetch", async () => new Response(body, { status: 404 }));

        expect(await failure(Jimp[method](url))).toBe(
          `HTTP Status 404 for url ${url}`,
        );
        expect(cancel).toHaveBeenCalledTimes(1);
      }
    },
  );

  test("keeps the HTTP error when there is no response body", async () => {
    const url = `${origin}/missing`;
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));

    expect(await failure(Jimp.read(url))).toBe(
      `HTTP Status 404 for url ${url}`,
    );
  });

  test("keeps the errors for failed requests", async () => {
    const options = { maxBytes: MB, timeout: 10_000 };

    expect(await failure(Jimp.read(`${origin}/missing`, options))).toBe(
      `HTTP Status 404 for url ${origin}/missing`,
    );
    expect(await failure(Jimp.read(`${origin}/broken`, options))).toBe(
      `Could not load Buffer from ${origin}/broken`,
    );
    expect(
      await failure(Jimp.read("http://127.0.0.1:1/refused.png", options)),
    ).toBe("Could not load Buffer from URL: http://127.0.0.1:1/refused.png");
  });

  test("checks the options", async () => {
    const url = `${origin}/sized`;

    for (const maxBytes of [0, -1, NaN]) {
      expect(await failure(Jimp.read(url, { maxBytes }))).toBe(
        "maxBytes must be more than 0",
      );
    }

    // Timers fire at once for a delay over 2 ** 31 - 1
    for (const timeout of [0, -1, 1.5, NaN, Infinity, 2 ** 31]) {
      expect(await failure(Jimp.read(url, { timeout }))).toContain(
        "timeout must be a whole number of milliseconds",
      );
    }

    expect((await Jimp.read(url, { maxBytes: Infinity })).width).toBe(2);
    expect((await Jimp.read(url, { timeout: 2 ** 31 - 1 })).width).toBe(2);
  });
});
