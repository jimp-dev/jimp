<div align="center">
  <img width="140" alt=""
    src="https://raw.githubusercontent.com/jimp-dev/jimp/main/.github/assets/jimpy.png">
  <h1>@jimp/wasm-png</h1>
</div>

A format plugin for Jimp that adds support for PNG images using the [rust crate](https://docs.rs/png/0.11.0/png/).
It also support optimizing the image using [oxipng](https://github.com/shssoichiro/oxipng).

> NOTE: Only works in esm environments.

## Usage

```sh
npm install jimp @jimp/core @jimp/wasm-png
```

```ts
import { createJimp } from "@jimp/core";
import { defaultPlugins } from "jimp";
import png from "@jimp/wasm-png";

// A custom jimp that uses the wasm png codec
const Jimp = createJimp({
  formats: [png],
  plugins: defaultPlugins,
});
```

## Decoding options

`maxResolutionInMP` (default `100`) rejects larger images, in megapixels, before decoding them. The size is read from the file's header. Pass `Infinity` for no limit.

```ts
const image = await Jimp.read("upload.png", {
  "image/png": { maxResolutionInMP: 24 },
});
```

## Bundler Setup

Using this plugin in the browser with Vite 7 or earlier needs some extra config.
See the [Vite section of the WASM plugins guide](https://jimp-dev.github.io/jimp/guides/webp/#vite).
