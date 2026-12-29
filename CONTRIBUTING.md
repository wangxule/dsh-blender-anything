# Contributing

Thank you for improving dsh-blender-anything. Bug reports, focused pull requests, new reference examples and documentation fixes are welcome.

## Before opening an issue

- Search existing issues first.
- Run `blender_anything_run` `{action: "doctor"}` (or read the `doctor` section of the README) and include its output in environment-related reports.
- For a failed build, include the `logPath` content and the relevant part of `build.py`.
- Do not attach private reference photos, videos or `.blend` files. Reproduce with synthetic media or the bundled desk-lamp example.

## Development setup

Requirements for the development environment:

- Node.js 24 or newer (tests use `node:test`; no build step is required).
- Python 3.10+ with `pillow` and `numpy`; video tests also use `opencv-python-headless` to build fixtures and the OpenCV fallback path.
- `ffmpeg` and `ffprobe` for the ffmpeg-backend tests (the preferred decoder); the tests that need them skip when they are absent. Set `FFMPEG_PATH` / `FFPROBE_PATH` if they are not on PATH.
- Blender 5.2.x or 5.3.x for the Blender tests and the end-to-end test. Set `BLENDER_PATH` to its executable if it is not on PATH or auto-discovered.
- Optional: DSH 0.3.0-rc.3 through 0.4.x (verified on 0.3.0-rc.3 and 0.4.0-rc.1) for installing the bundle manually.

```sh
git clone https://github.com/wangxule/dsh-blender-anything.git
cd dsh-blender-anything
python -m pip install pillow numpy opencv-python-headless
# ffmpeg + ffprobe on PATH (or FFMPEG_PATH / FFPROBE_PATH) enable the preferred backend tests
npm test
node scripts/validate-package.mjs
```

`npm test` runs the Node unit tests and Python unit tests. The Blender scripts self-test with the real Blender executable when one is available; otherwise those tests skip with a clear message. The end-to-end test builds the bundled example in a temporary project:

```sh
node tests/e2e/run-e2e.mjs
```

To validate a plugin bundle in DSH, install the local directory from DSH's Plugins page (or with `plugin_manager`), or use `dsh plugin --profile <profile> add <absolute path>` where supported. The plugin has no build step and no runtime npm dependencies.

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/` | DSH host plugin (plain ESM JavaScript): entry, config, tool definitions, orchestration, plan validation, review. |
| `scripts/ba_media.py` | Reference ingestion: image/video metadata, keyframes, contact sheets, detail crops, duplicate detection. |
| `scripts/ba_blender.py` | Blender-side helper: clean build, scene inspection, Workbench/EEVEE previews, GLB export. |
| `scripts/ba_compare.py` | Comparison sheets and render galleries. |
| `skills/blender-anything/` | Bundled skill and references. |
| `tests/` | Node, Python and end-to-end tests. |
| `examples/desk-lamp/` | Original reference bundle and example solution. |
| `docs/` | Architecture, usage, prior art, market submission notes and detail-page artwork. |
| `locale/`, `assets/` | Plugin Manager display metadata and icon. |

## Guidelines

- Keep tool names, actions and documented fields truthful. If you change a tool's input/output, update `skills/blender-anything/references/tool-reference.md`, the README tables and affected tests in the same change.
- Add a regression test for every behaviour change. Use temporary directories and generated media; never commit real user photos, videos, `.blend` files or derived frames from private spaces.
- Do not add network access to the plugin. Media stays in the project directory; reading images is done through DSH's existing `read_image` mechanism.
- Keep the package installable without a build step: `src/` is shipped as plain ESM and must not require transpilation.
- Use conventional commit subjects (`feat:`, `fix:`, `docs:`, `test:`, `chore:`). One logical change per pull request.
- New reference examples must be original or clearly licensed; include a `BRIEF.md` and the source script.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Pull request checklist

- [ ] `npm test` passes locally (and `node tests/e2e/run-e2e.mjs` when Blender is available).
- [ ] `node scripts/validate-package.mjs` passes.
- [ ] Tool descriptions and docs match the implementation.
- [ ] No private media, secrets, or machine-specific paths are committed.
- [ ] The change has a clear user-visible outcome or a tested internal improvement.

By contributing, you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)).
