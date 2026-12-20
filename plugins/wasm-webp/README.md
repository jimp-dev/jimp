<div align="center">
  <img width="140" alt=""
    src="https://raw.githubusercontent.com/jimp-dev/jimp/main/.github/assets/jimpy.png">
  <h1>@jimp/wasm-webp</h1>
</div>

A format plugin for Jimp that adds support for WebP images.

> NOTE: Only works in esm environments.

## Usage

```sh
npm install jimp @jimp/core @jimp/wasm-webp
```

```ts
import { createJimp } from "@jimp/core";
import { defaultFormats, defaultPlugins } from "jimp";
import webp from "@jimp/wasm-webp";

// A custom jimp that supports webp
const Jimp = createJimp({
  formats: [...defaultFormats, webp],
  plugins: defaultPlugins,
});
```

## Decoding options

`maxResolutionInMP` (default `100`) rejects larger images, in megapixels, before decoding them. The size is read from the file's header. Pass `Infinity` for no limit.

If the size can't be read from the header (a bare WebP bitstream, without the RIFF container), a limit you pass refuses the file. With the default, it's decoded, in the codec's 2 GB of memory, and the decoded size is checked.

```ts
const image = await Jimp.read("upload.webp", {
  "image/webp": { maxResolutionInMP: 24 },
});
```

## Bundler Setup

Using this plugin in the browser with Vite 7 or earlier needs some extra config.
See the [Vite section of the WASM plugins guide](https://jimp-dev.github.io/jimp/guides/webp/#vite).
