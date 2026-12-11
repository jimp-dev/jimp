# @jimp/image-q

Color quantization in pure JavaScript: building a palette for an image, and
drawing the image with it.

This is the source of [image-q](https://github.com/ibezkrovnyi/image-quantization)
4.0.0 by Igor Bezkrovnyi, with the same API. Jimp has its own copy because
image-q depends on `@types/node`, so that and its source maps made up 2.5 MB of
Jimp's install.

It's what [`quantize`](https://jimp-dev.github.io/jimp/methods/quantize/) and
[`palette`](https://jimp-dev.github.io/jimp/methods/palette/) use.

## License

MIT, see [LICENSE](./LICENSE).
