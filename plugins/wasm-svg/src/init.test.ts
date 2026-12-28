import { expect, test, vi } from "vitest";

import svg from "./index.js";

test("retries a failed resvg initialization on the next decode", async () => {
  const failure = new WebAssembly.CompileError("failed to compile resvg");
  const compile = vi
    .spyOn(WebAssembly, "compile")
    .mockRejectedValueOnce(failure);
  const format = svg();
  const input = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="red"/></svg>',
  );

  try {
    const first = await Promise.allSettled([
      format.decode(input),
      format.decode(input),
    ]);

    expect(first).toEqual([
      { status: "rejected", reason: failure },
      { status: "rejected", reason: failure },
    ]);
    expect(compile).toHaveBeenCalledTimes(1);

    const image = await format.decode(input);

    expect([...image.data]).toEqual([255, 0, 0, 255]);
    await format.decode(input);
    expect(compile).toHaveBeenCalledTimes(2);
  } finally {
    compile.mockRestore();
  }
});
