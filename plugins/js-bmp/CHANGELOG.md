# v2.4.0 (Sat Dec 26 2026)

:tada: This release contains work from new contributors! :tada:

Thanks for all your work!

:heart: Likheet Shetty ([@likheetshetty](https://github.com/likheetshetty))

:heart: Mohammed Kaif ([@smkaif392](https://github.com/smkaif392))

#### 🚀 Enhancement

- fix(core): flatten partly transparent pixels in JPEG and BMP output [#1604](https://github.com/jimp-dev/jimp/pull/1604) ([@likheetshetty](https://github.com/likheetshetty))

#### 🐛 Bug Fix

- fix(js-bmp): decode 16-bit BMP endpoints as 0 and 255 (#1592) [#1601](https://github.com/jimp-dev/jimp/pull/1601) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-bmp): don't change the caller's pixels when writing a BMP [#1616](https://github.com/jimp-dev/jimp/pull/1616) ([@smkaif392](https://github.com/smkaif392))

#### ⚠️ Pushed to `main`

- Add the v2.3.1 release commits to main, which weren't pushed when it was published ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 3

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Likheet Shetty ([@likheetshetty](https://github.com/likheetshetty))
- Mohammed Kaif ([@smkaif392](https://github.com/smkaif392))

---

# v2.3.1 (Sun Dec 13 2026)

#### 🐛 Bug Fix

- Cut the install size in half [#1583](https://github.com/jimp-dev/jimp/pull/1583) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v2.1.0 (Tue Nov 24 2026)

#### 📝 Documentation

- docs: brand the READMEs with Jimpy and the JIMP wordmark [#1547](https://github.com/jimp-dev/jimp/pull/1547) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

---

# v2.0.0 (Mon Nov 23 2026)

#### 💥 Breaking Change

- refactor!: remove options that have no effect, interpolate rotate's resize modes, add BMP bitPP [#1508](https://github.com/jimp-dev/jimp/pull/1508) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- chore!: require Node.js 22 or later [#1504](https://github.com/jimp-dev/jimp/pull/1504) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🚀 Enhancement

- feat(js-bmp): write 1-, 4- and 8-bit BMPs [#1518](https://github.com/jimp-dev/jimp/pull/1518) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🐛 Bug Fix

- chore(deps): upgrade all dependencies [#1541](https://github.com/jimp-dev/jimp/pull/1541) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- chore: make the repo build and test on Windows [#1524](https://github.com/jimp-dev/jimp/pull/1524) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-bmp): read BMP pixel data from the offset in the header [#1495](https://github.com/jimp-dev/jimp/pull/1495) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-bmp): update bmp-ts to 1.1.2 for RLE and odd width BMPs [#1479](https://github.com/jimp-dev/jimp/pull/1479) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- fix(js-bmp): keep alpha from BMPs with an alpha mask [#1467](https://github.com/jimp-dev/jimp/pull/1467) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Only publish dist from each package [#1468](https://github.com/jimp-dev/jimp/pull/1468) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- docs: remove v0 leftovers from the jimp and plugin READMEs [#1447](https://github.com/jimp-dev/jimp/pull/1447) ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Update bmp-ts to 1.1.0 to bound BMP decode dimensions [#1435](https://github.com/jimp-dev/jimp/pull/1435) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### 📝 Documentation

- docs: add share image and favicon for the docs site [#1426](https://github.com/jimp-dev/jimp/pull/1426) ([@crutchcorn](https://github.com/crutchcorn) [@hipstersmoothie](https://github.com/hipstersmoothie))

#### 🔩 Dependency Updates

- chore(deps): upgrade dev tooling to fix Dependabot alerts [#1525](https://github.com/jimp-dev/jimp/pull/1525) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 2

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))
- Corbin Crutchley ([@crutchcorn](https://github.com/crutchcorn))

---

# v1.5.0 (Sat Sep 07 2024)

### Release Notes

#### Add support for image decoder options ([#1336](https://github.com/jimp-dev/jimp/pull/1336))

Can now have options for the underlying image codecs

![CleanShot 2024-09-07 at 15 26 41](https://github.com/user-attachments/assets/26fa1a48-f463-455c-89f9-9c99f9fcb3d1)

---

#### 🚀 Enhancement

- Add support for image decoder options [#1336](https://github.com/jimp-dev/jimp/pull/1336) ([@hipstersmoothie](https://github.com/hipstersmoothie))

#### Authors: 1

- Andrew Lisowski ([@hipstersmoothie](https://github.com/hipstersmoothie))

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
