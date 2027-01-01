# The converter for LESS skins

`./gradlew skinConvertLess -DskinName={name}` runs it. The README of uPortal-start says how to use it, and
`npm ci && npm run test-converter` in `overlays/uPortal` tests it.

A skin doesn't compile without the variables and mixins that it was written for, so they are here:

* `respondr-5.17` has `variables.less` and `mixins.less` from `media/skins/respondr/common/less` of uPortal
  5.17.2 (Apache License 2.0).
* `bootstrap-3.4.1` has the variables and mixins of Bootstrap 3.4.1, from the npm package `bootstrap` 3.4.1
  (<https://github.com/twbs/bootstrap/tree/v3.4.1/less>). Bootstrap has the MIT License, which is in
  `bootstrap-3.4.1/LICENSE`.

They are copies without changes. Nothing of them is in the portal. A skin that uses a rule of Respondr or
Bootstrap as a mixin, such as `.btn-skin;`, doesn't compile. Replace it with the declarations.
