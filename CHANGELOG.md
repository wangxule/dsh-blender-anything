# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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

[0.1.0]: https://github.com/wangxule/dsh-blender-anything/releases/tag/v0.1.0
