# v2.4.0 (Sat Dec 26 2026)

:tada: This release contains work from new contributors! :tada:

Thanks for all your work!

:heart: Rithesh Kumar G K ([@RitheshKumar26](https://github.com/RitheshKumar26))

:heart: P Sai Ramcharan Reddy ([@RandomArtist22](https://github.com/RandomArtist22))

:heart: Shivansh Mishra ([@thebrownhuman](https://github.com/thebrownhuman))

#### 🐛 Bug Fix

- fix(js-tiff): decode grayscale TIFFs with JPEG compression [#1615](https://github.com/jimp-dev/jimp/pull/1615) ([@RitheshKumar26](https://github.com/RitheshKumar26) [@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-tiff): decode TIFFs with separate color planes [#1613](https://github.com/jimp-dev/jimp/pull/1613) ([@RandomArtist22](https://github.com/RandomArtist22) [@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(tiff): decode the alpha of grayscale TIFFs [#1603](https://github.com/jimp-dev/jimp/pull/1603) ([@thebrownhuman](https://github.com/thebrownhuman))
- Un-premultiply the colors of TIFFs with associated alpha [#1591](https://github.com/jimp-dev/jimp/pull/1591) ([@slaymed](https://github.com/slaymed) [@hipstersmoothie](https://github.com/hipstersmoothie))

#### ⚠️ Pushed to `main`

- Add the v2.3.1 release commits to main, which weren't pushed when it was published ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 5

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Mohamed Bedr ([@slaymed](https://github.com/slaymed))
- P Sai Ramcharan Reddy ([@RandomArtist22](https://github.com/RandomArtist22))
- Rithesh Kumar G K ([@RitheshKumar26](https://github.com/RitheshKumar26))
- Shivansh Mishra ([@thebrownhuman](https://github.com/thebrownhuman))

---

# v2.3.1 (Sun Dec 13 2026)

:tada: This release contains work from a new contributor! :tada:

Thank you, Mohamed Bedr ([@slaymed](https://github.com/slaymed)), for all your work!

#### 🐛 Bug Fix

- Mark the alpha of single-image TIFFs as unassociated [#1585](https://github.com/jimp-dev/jimp/pull/1585) ([@slaymed](https://github.com/slaymed))

#### Authors: 1

- Mohamed Bedr ([@slaymed](https://github.com/slaymed))

---

# v2.1.0 (Tue Nov 24 2026)

#### 📝 Documentation

- docs: brand the READMEs with Jimpy and the JIMP wordmark [#1547](https://github.com/jimp-dev/jimp/pull/1547) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v2.0.0 (Mon Nov 23 2026)

#### 💥 Breaking Change

- chore!: require Node.js 22 or later [#1504](https://github.com/jimp-dev/jimp/pull/1504) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🚀 Enhancement

- feat: read and write animated GIFs and multi-page TIFFs [#1529](https://github.com/jimp-dev/jimp/pull/1529) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🐛 Bug Fix

- chore(deps): upgrade all dependencies [#1541](https://github.com/jimp-dev/jimp/pull/1541) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- chore: make the repo build and test on Windows [#1524](https://github.com/jimp-dev/jimp/pull/1524) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Only publish dist from each package [#1468](https://github.com/jimp-dev/jimp/pull/1468) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-tiff): decode CMYK TIFFs in Node [#1464](https://github.com/jimp-dev/jimp/pull/1464) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Validate GIF and TIFF headers before decoding [#1451](https://github.com/jimp-dev/jimp/pull/1451) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Fix Buffer in Deno, Workers, and browsers without a polyfill [#1444](https://github.com/jimp-dev/jimp/pull/1444) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- docs: remove v0 leftovers from the jimp and plugin READMEs [#1447](https://github.com/jimp-dev/jimp/pull/1447) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 📝 Documentation

- docs: add share image and favicon for the docs site [#1426](https://github.com/jimp-dev/jimp/pull/1426) ([@crutchcorn](https://github.com/crutchcorn) [@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🔩 Dependency Updates

- chore(deps): upgrade dev tooling to fix Dependabot alerts [#1525](https://github.com/jimp-dev/jimp/pull/1525) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 2

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Corbin Crutchley ([@crutchcorn](https://github.com/crutchcorn))

---

# v1.1.3 (Mon Sep 02 2024)

#### 🐛 Bug Fix

- Update deps [#1319](https://github.com/jimp-dev/jimp/pull/1319) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v1.1.0 (Sun Sep 01 2024)

#### ⚠️ Pushed to `main`

- upgrade tshy ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v1.0.3 (Sat Aug 31 2024)

#### 🐛 Bug Fix

- Fix build [#1303](https://github.com/jimp-dev/jimp/pull/1303) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### ⚠️ Pushed to `main`

- add clean script ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v1.0.2 (Sat Aug 31 2024)

#### ⚠️ Pushed to `main`

- set side effects ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix versions ([@hipstersmoothie](https://github.com/hipstersmoothie))
- add publish config ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))
