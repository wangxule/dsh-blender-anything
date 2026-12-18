# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| < 0.1 | No |

## Reporting a vulnerability

Please do **not** open a public issue for a suspected vulnerability. Use GitHub's [private vulnerability reporting](https://github.com/wangxule/dsh-blender-anything/security/advisories/new) in this repository (Security → Report a vulnerability). Include the affected version, a minimal reproduction, and the impact you believe is possible. Reports are handled on a best-effort basis; this is a volunteer project with no bug bounty.

## What this plugin does and does not do

- The plugin runs **local** child processes: Blender, a Python interpreter and the bundled Python scripts. It makes no network requests of its own and collects no telemetry.
- `build.py` is arbitrary Python that you or your AI agent write. It runs inside Blender with the same operating-system permissions as the DSH process. Treat model-written build scripts as untrusted code: review them, keep the project directory separate from valuable files, and run DSH in an appropriately restricted environment when the source media is untrusted.
- The plugin restricts `build.py` and reported file paths to the chosen project directory. This is a correctness guard, not an operating-system sandbox: Python code in `build.py` can still perform any action your user can. Use OS sandboxing or a VM for hostile media.
- Reference images are read by the DSH model through DSH's own `read_image` path, and generated sheets/stills are stored locally inside the project's `references/` directory. Review your DSH provider's data-handling terms before giving it private photos or video. The plugin does not upload media anywhere else.
- The plugin does not read credentials, modify DSH profiles, or install software. Requirements (Blender, Python packages) are installed by the user or their package manager.
- The build, render and export operations write only inside the selected project directory (plus process log output under `runs/` and artifacts under `renders/`, `reviews/`, `deliverables/`).

## Supply-chain notes

- Runtime dependencies in `src/` are the host-provided DSH packages only: `@deepseek-ai/dsh-tools` (through DSH's module resolution) and, when available, `@deepseek-ai/schemastery` for the config schema. There are no npm runtime dependencies to install.
- The Python scripts use the interpreter and packages already available to the user; the plugin does not install packages at runtime.
- Verify the release tarball and source against the published checksum and GitHub release when installing an archive from outside the npm registry.
