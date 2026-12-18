# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-12-18

### Added

- `blender_anything_ingest` accepts an optional `max_video_frames` integer (1–60) that overrides `maxVideoFrames` for this call, so long videos can be sampled more densely without changing plugin config.
- `renderEngine` plugin config (`workbench` default or `eevee`) and a `blender_anything_run` `engine` parameter for `build` and `render`, forwarded to `scripts/ba_blender.py --engine`.
- EEVEE preview renders: scene materials, image textures, world and light objects are used with an AgX / Medium High Contrast look. A temporary dark blue-grey world is added when the scene has no world, and temporary key/fill/rim sun lights are added when it has no light objects; helpers are removed afterwards and never saved to the `.blend`.
- Tests for `renderEngine` config validation, `max_video_frames` override and validation, EEVEE previews with and without scene lights/world, unknown-engine errors, and an EEVEE step in the end-to-end run.
- Field-tested building [Shuyou Taishan](https://github.com/wangxule/shuyou-taishan), a 3D digital pilgrimage app: a 512×512 SRTM terrain draped with satellite imagery and a 26-stop Hongmen route diorama, both built through the plugin workflow. The case study is in `docs/case-study-shuyou-taishan.md`.

### Changed

- `blender_anything_run` build/render results include `engine` and `engineId`; render reports keep `engine`, `engineRequested` and `views` and add EEVEE `lighting` details (`sceneWorld`, `sceneLightCount`, `temporaryWorld`, `temporaryLights`).
- Docs, READMEs and the bundled skill reference now document EEVEE previews, `renderEngine` and per-call overrides.

### Fixed

- Rounded scene/report numbers now normalize negative zero (`-0.0`) to `0.0`, so build and render results satisfy DSH's lossless-JSON check (for example `views[].camera.rotationEuler`).

## [0.1.0] — 2026-12-18

### Added

- DSH bundle (`dsh.bundle`) with four host tools: `blender_anything_ingest`, `blender_anything_plan`, `blender_anything_run`, `blender_anything_review`.
- Bundled `blender-anything` skill for reference-driven Blender modeling in DSH, plus its plan, build, review and tool reference documents.
- Video ingestion with timecoded keyframes and contact sheets; image ingestion with an overview sheet, high-resolution 2×2 detail crops and perceptual duplicate detection.
- Evidence-backed `plan.json` / `plan.md` validation with measured, estimated and guessed confidence levels.
- Headless Blender build orchestration with `build.py`, automatic scene inspection and Workbench preview renders.
- Reference-vs-render comparison sheets with heuristic pixel diagnostics and a render-gallery fallback.
- GLB / Blender export with `manifest.json`, `REPORT.md` and recorded warnings.
- An original desk-lamp reference bundle (video, high-resolution stills, source `.blend`), an example plan and build, and a repeatable end-to-end test.
- Bilingual README, architecture and usage guides, security policy, contribution guide, code of conduct, issue and PR templates, and CI.

[0.2.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.2.0
[0.1.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.1.0
