import shared from "@jimp/config-eslint/base.js";

export default [
  ...shared,
  {
    // From image-q
    rules: { "no-case-declarations": "off" },
  },
];
