"""Tests for scripts/ba_media.py (reference media ingestion).

Run from the repository root:
    python -m unittest tests.python.test_media -v
or:
    python -m unittest discover -s tests/python -p 'test_media.py' -v

Fixtures are generated in a temporary directory (Pillow images plus OpenCV
VideoWriter clips); no network or committed assets are used.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

# This suite only needs small array operations; limit BLAS thread pools so the
# test process stays light when other jobs share the host.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

import numpy as np
from PIL import Image, ImageDraw, ImageStat

try:
    import cv2
except ImportError:  # pragma: no cover - environment dependent
    cv2 = None


REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "scripts" / "ba_media.py"


def _find_media_tool(name, env_name):
    explicit = os.environ.get(env_name)
    if explicit and os.path.isfile(explicit):
        return explicit
    return shutil.which(name)


FFMPEG = _find_media_tool("ffmpeg", "FFMPEG_PATH")
FFPROBE = _find_media_tool("ffprobe", "FFPROBE_PATH")


def _opencv_timing_warning(video_id):
    return (
        "%s: OpenCV video extraction time is not PTS-verified; timeSeconds is only the requested sampling target "
        "and may differ from the actual frame time (especially for variable frame rate)." % video_id
    )


def _env_without_media_tools():
    """Environment that hides ffmpeg/ffprobe while keeping Python and imports usable."""
    env = dict(os.environ)
    for key in ("FFMPEG_PATH", "FFPROBE_PATH", "BLENDER_ANYTHING_FFMPEG", "BLENDER_ANYTHING_FFPROBE"):
        env.pop(key, None)
    env["PATH"] = ""
    return env


def _run_cli(*args, env=None):
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=300,
        env=env,
    )
    stdout = proc.stdout.decode("utf-8", "replace")
    stderr = proc.stderr.decode("utf-8", "replace")
    payload = None
    lines = [line for line in stdout.splitlines() if line.strip()]
    if lines:
        try:
            payload = json.loads(lines[-1])
        except json.JSONDecodeError:
            payload = None
    return proc.returncode, payload, stdout, stderr


def _scene(width, height, seed):
    """Deterministic high-contrast scene: light background with colored shapes."""
    rng = np.random.default_rng(seed)
    image = Image.new("RGB", (width, height), (232, 229, 220))
    draw = ImageDraw.Draw(image)
    for _ in range(14):
        x0 = int(rng.integers(0, max(1, width - 80)))
        y0 = int(rng.integers(0, max(1, height - 80)))
        color = tuple(int(value) for value in rng.integers(20, 240, 3))
        box_w = int(rng.integers(min(60, width), max(61, width // 2)))
        box_h = int(rng.integers(min(60, height), max(61, height // 2)))
        if rng.random() < 0.5:
            draw.ellipse([x0, y0, x0 + box_w, y0 + box_h], fill=color)
        else:
            draw.rectangle([x0, y0, x0 + box_w, y0 + box_h], fill=color)
    return image


def _write_video(path, width, height, fps, frame_count):
    """Write a small deterministic mp4 with cv2.VideoWriter."""
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), float(fps), (width, height))
    if not writer.isOpened():
        raise RuntimeError("cv2.VideoWriter could not open %s" % path)
    try:
        for index in range(frame_count):
            frame = np.zeros((height, width, 3), dtype=np.uint8)
            frame[:, :, 0] = (index * 4) % 256
            frame[:, :, 1] = 70
            frame[:, :, 2] = 120
            left = 40 + (index * 7) % max(1, width - 140)
            top = 40 + (index * 5) % max(1, height - 140)
            frame[top:top + 70, left:left + 70] = (248, 248, 248)
            writer.write(frame)
    finally:
        writer.release()
    capture = cv2.VideoCapture(str(path))
    try:
        if not capture.isOpened():
            raise RuntimeError("cv2.VideoCapture could not reopen generated video %s" % path)
    finally:
        capture.release()


def _write_step_video(path):
    """Four one-second solid-colour steps (red, green, blue, yellow) at 10 fps."""
    colors = [(0, 0, 255), (0, 220, 0), (220, 0, 0), (0, 220, 220)]
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (320, 240))
    if not writer.isOpened():
        raise RuntimeError("cv2.VideoWriter could not open %s" % path)
    try:
        for index in range(40):
            writer.write(np.full((240, 320, 3), colors[index // 10], dtype=np.uint8))
    finally:
        writer.release()


def _write_gradient_video(path, rate=30, seconds=3):
    """A 64x64 clip whose brightness rises by 2 per source frame (timing contract fixture)."""
    count = int(rate * seconds)
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), float(rate), (64, 64))
    if not writer.isOpened():
        raise RuntimeError("cv2.VideoWriter could not open %s" % path)
    try:
        for index in range(count):
            writer.write(np.full((64, 64, 3), 20 + 2 * index, dtype=np.uint8))
    finally:
        writer.release()


def _write_long_audio_video(video, output):
    """Remux video with a 4 s silent audio track so the container outlives the video stream."""
    subprocess.run(
        [
            FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", str(video),
            "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "32k",
            "-t", "4", str(output),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=120,
    )


def _write_vfr_video(ffmpeg, output, workdir):
    """Write a 2 s VFR clip (1 s at 10 fps + 1 s at 30 fps); return True on success."""
    workdir = Path(workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    parts = []
    for name, rate, count in (("vfr-a.mp4", 10.0, 10), ("vfr-b.mp4", 30.0, 30)):
        part = workdir / name
        writer = cv2.VideoWriter(str(part), cv2.VideoWriter_fourcc(*"mp4v"), rate, (320, 240))
        if not writer.isOpened():
            return False
        try:
            for index in range(count):
                frame = np.zeros((240, 320, 3), dtype=np.uint8)
                frame[:, :, 1] = 60 + index * 4
                writer.write(frame)
        finally:
            writer.release()
        parts.append(part)
    graph = "[0:v]setpts=PTS-STARTPTS[v0];[1:v]setpts=PTS-STARTPTS[v1];[v0][v1]concat=n=2:v=1:a=0[v]"
    attempts = (
        ["-fps_mode", "passthrough", "-c:v", "libx264", "-pix_fmt", "yuv420p"],
        ["-vsync", "0", "-c:v", "libx264", "-pix_fmt", "yuv420p"],
        ["-vsync", "0", "-c:v", "mpeg4"],
    )
    for tail in attempts:
        completed = subprocess.run(
            [
                ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(parts[0]), "-i", str(parts[1]), "-filter_complex", graph,
                "-map", "[v]", *tail, str(output),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=120,
        )
        if completed.returncode == 0 and output.is_file() and output.stat().st_size > 0:
            return True
    return False


def _ffprobe_frame_times(path):
    completed = subprocess.run(
        [
            FFPROBE, "-v", "error", "-select_streams", "v:0",
            "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", str(path),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=120,
    )
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.decode("utf-8", "replace"))
    times = []
    for line in completed.stdout.decode("utf-8", "replace").splitlines():
        text = line.strip().strip(",")
        if text:
            times.append(float(text))
    return times


def _write_ffmpeg_proxy(directory, real_ffmpeg, fail_filter_graph=False):
    """Write an executable ffmpeg proxy that logs one line per invocation, then delegates."""
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    log = directory / "ffmpeg-calls.log"
    if os.name == "nt":
        proxy = directory / "ffmpeg-proxy.cmd"
        lines = ["@echo off", 'echo CALL %%*>>"%s"' % log]
        if fail_filter_graph:
            lines.append('echo %* | findstr /C:"filter_complex" >nul')
            lines.append("if not errorlevel 1 exit /b 1")
        lines.append('"%s" %%*' % real_ffmpeg)
        proxy.write_text("\r\n".join(lines) + "\r\n", encoding="utf-8")
    else:
        proxy = directory / "ffmpeg-proxy.sh"
        quoted_log = str(log).replace("'", "'\\''")
        quoted_real = str(real_ffmpeg).replace("'", "'\\''")
        lines = ["#!/bin/sh", "{"]
        lines.append("  printf 'CALL'")
        lines.append("  for arg in \"$@\"; do printf ' %s' \"$arg\"; done")
        lines.append("  printf '\\n'")
        lines.append("} >> '%s'" % quoted_log)
        if fail_filter_graph:
            lines.append('case " $* " in *filter_complex*) exit 1 ;; esac')
        lines.append("exec '%s' \"$@\"" % quoted_real)
        proxy.write_text("\n".join(lines) + "\n", encoding="utf-8")
        proxy.chmod(0o755)
    return proxy, log


def _load_media_module():
    """Import scripts/ba_media.py for white-box checks of internal extraction helpers."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("ba_media_under_test", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class MediaIngestTests(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        if cv2 is None:
            raise unittest.SkipTest("OpenCV (cv2) is required to generate the video fixtures")
        cls._workspace = tempfile.TemporaryDirectory(prefix="ba-media-tests-")
        cls.addClassCleanup(cls._workspace.cleanup)
        cls.root = Path(cls._workspace.name)
        cls.media = cls.root / "media assets"
        cls.media.mkdir(parents=True)

        cls.highres = cls.media / "highres.png"
        cls.dupe_a = cls.media / "dupe-a.jpg"
        cls.dupe_b = cls.media / "dupe-near.jpg"
        cls.small = cls.media / "small.png"
        cls.other = cls.media / "other.jpg"
        cls.clip = cls.media / "clip.mp4"
        cls.short_clip = cls.media / "short.mp4"
        cls.steps = cls.media / "steps.mp4"
        cls.gradient = cls.media / "gradient.mp4"
        cls.long_audio = cls.media / "long-audio.mp4"
        cls.vfr = cls.media / "vfr.mp4"
        cls.vfr_ready = False

        _scene(1600, 1200, 1).save(cls.highres)
        dupe = _scene(800, 600, 2)
        dupe.save(cls.dupe_a, quality=90)

        pixels = np.asarray(dupe).astype(np.int16)
        noise = np.random.default_rng(42).integers(-4, 5, pixels.shape)
        near = Image.fromarray(np.clip(pixels + noise, 0, 255).astype(np.uint8))
        near.save(cls.dupe_b, quality=90)

        _scene(320, 240, 3).save(cls.small)
        _scene(900, 600, 4).save(cls.other, quality=90)
        _write_video(cls.clip, 640, 360, 30.0, 60)
        _write_video(cls.short_clip, 480, 270, 30.0, 10)
        _write_step_video(cls.steps)
        _write_gradient_video(cls.gradient)
        if FFMPEG and FFPROBE:
            _write_long_audio_video(cls.clip, cls.long_audio)
            cls.vfr_ready = _write_vfr_video(FFMPEG, cls.vfr, cls.root / "vfr-source")

    # -- helpers ---------------------------------------------------------

    def _project(self, name):
        return Path(tempfile.mkdtemp(prefix=name + "-", dir=str(self.root)))

    def _ingest(self, project, inputs=None, extra=(), env=None):
        args = ["ingest", "--project-dir", str(project)]
        if inputs is not None:
            args += ["--inputs-json", json.dumps(inputs, ensure_ascii=False)]
        args += list(extra)
        return _run_cli(*args, env=env)

    def _manifest(self, project):
        text = (project / "references" / "reference.json").read_text(encoding="utf-8")
        return json.loads(text)

    def _ok(self, result):
        code, payload, stdout, stderr = result
        self.assertEqual(code, 0, msg="stdout=%r\nstderr=%r" % (stdout[-2000:], stderr[-2000:]))
        lines = stdout.splitlines()
        self.assertEqual(len(lines), 1, msg="expected exactly one stdout JSON line: %r" % stdout[:500])
        self.assertIsInstance(payload, dict)
        self.assertIs(payload.get("ok"), True)
        self.assertEqual(json.loads(lines[0]), payload)
        return payload

    def _fail(self, result):
        code, payload, stdout, stderr = result
        self.assertEqual(code, 2, msg="stdout=%r\nstderr=%r" % (stdout[-2000:], stderr[-2000:]))
        lines = [line for line in stdout.splitlines() if line.strip()]
        self.assertEqual(len(lines), 1, msg="expected exactly one stdout JSON line: %r" % stdout[:500])
        self.assertIsInstance(payload, dict)
        self.assertEqual(list(payload.keys()), ["ok", "error"])
        self.assertIs(payload.get("ok"), False)
        self.assertIsInstance(payload.get("error"), str)
        self.assertTrue(payload["error"].strip())
        self.assertEqual(json.loads(lines[0]), payload)
        return payload

    # -- tests -----------------------------------------------------------

    def test_mixed_ingest_manifest_derived_and_warnings(self):
        project = self._project("mixed")
        inputs = [
            {"path": str(self.highres), "note": "front | hero view"},
            str(self.dupe_a),
            str(self.dupe_b),
            str(self.small),
            str(self.clip),
            str(self.short_clip),
        ]
        doc = self._ok(self._ingest(project, inputs, ["--title", "Desk lamp | study"]))
        self.assertEqual(doc, self._manifest(project))

        raw = (project / "references" / "reference.json").read_bytes()
        self.assertNotIn(b"\r\n", raw)
        self.assertTrue(raw.endswith(b"\n"))
        self.assertFalse(raw.endswith(b"\n\n"))
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"))
        self.assertIn('\n  "schemaVersion": 1,\n', raw.decode("utf-8"))
        self.assertEqual(
            list(doc.keys())[:13],
            [
                "ok",
                "schemaVersion",
                "title",
                "createdAt",
                "updatedAt",
                "projectDir",
                "manifestPath",
                "evidencePath",
                "inputs",
                "sources",
                "derived",
                "duplicates",
                "warnings",
            ],
        )
        self.assertEqual(list(doc.keys())[13:], ["summary"])

        self.assertEqual(doc["schemaVersion"], 1)
        self.assertTrue(doc["ok"])
        self.assertEqual(doc["title"], "Desk lamp | study")
        self.assertEqual(os.path.normcase(str(Path(doc["projectDir"]).resolve())), os.path.normcase(str(project.resolve())))
        self.assertEqual(doc["manifestPath"], "references/reference.json")
        self.assertEqual(doc["evidencePath"], "references/EVIDENCE.md")
        for key in ("createdAt", "updatedAt"):
            self.assertIsNotNone(datetime.fromisoformat(doc[key].replace("Z", "+00:00")))

        self.assertEqual(doc["inputs"][0], {"path": str(self.highres), "note": "front | hero view"})
        self.assertEqual(
            [item["path"] for item in doc["inputs"]],
            [str(self.highres), str(self.dupe_a), str(self.dupe_b), str(self.small), str(self.clip), str(self.short_clip)],
        )
        self.assertNotIn("note", doc["inputs"][1])

        sources = doc["sources"]
        self.assertEqual(
            [source["id"] for source in sources],
            ["image-01", "image-02", "image-03", "image-04", "video-01", "video-02"],
        )
        self.assertEqual(
            [source["type"] for source in sources],
            ["image", "image", "image", "image", "video", "video"],
        )
        self.assertEqual(sources[0]["name"], "highres.png")
        self.assertEqual(sources[0]["note"], "front | hero view")
        self.assertEqual(
            (sources[0]["width"], sources[0]["height"], sources[0]["pixels"]),
            (1600, 1200, 1920000),
        )
        self.assertIs(sources[0]["highResolution"], True)
        self.assertEqual([source["highResolution"] for source in sources[:4]], [True, False, False, False])
        self.assertEqual(
            (sources[3]["width"], sources[3]["height"], sources[3]["pixels"]),
            (320, 240, 76800),
        )
        self.assertEqual(
            list(sources[0].keys()),
            ["id", "type", "path", "name", "width", "height", "pixels", "highResolution", "note"],
        )
        self.assertEqual(
            list(sources[1].keys()),
            ["id", "type", "path", "name", "width", "height", "pixels", "highResolution"],
        )
        for source in sources:
            self.assertTrue(os.path.isabs(source["path"]))
            self.assertEqual(source["path"], os.path.normpath(source["path"]))

        video1 = sources[4]
        video2 = sources[5]
        self.assertEqual(
            list(video1.keys())[:10],
            ["id", "type", "path", "name", "width", "height", "fps", "durationSeconds", "frameCount", "videoBackend"],
        )
        if FFMPEG:
            self.assertEqual(
                list(video1.keys())[10:],
                ["pixelFormat", "containerDurationSeconds", "avgFrameRate", "rFrameRate", "variableFrameRate", "frameExtraction"],
            )
            self.assertEqual(video1["pixelFormat"], "yuv420p")
            self.assertAlmostEqual(video1["containerDurationSeconds"], 2.0, places=2)
            self.assertEqual((video1["avgFrameRate"], video1["rFrameRate"]), (30.0, 30.0))
            self.assertIs(video1["variableFrameRate"], False)
            self.assertEqual(video1["frameExtraction"], "ffmpeg-single-pass")
        else:
            self.assertEqual(list(video1.keys())[10:], ["frameExtraction"])
            self.assertEqual(video1["frameExtraction"], "opencv-sequential")
        self.assertEqual((video1["width"], video1["height"]), (640, 360))
        self.assertAlmostEqual(video1["fps"], 30.0, places=3)
        self.assertAlmostEqual(video1["durationSeconds"], 2.0, places=3)
        self.assertEqual(video1["frameCount"], 60)
        self.assertEqual(video1["videoBackend"], "ffmpeg" if FFMPEG else "opencv")
        self.assertEqual((video2["width"], video2["height"]), (480, 270))
        self.assertAlmostEqual(video2["durationSeconds"], 10 / 30, places=2)
        self.assertEqual(video2["frameCount"], 10)
        self.assertNotIn("note", video1)

        derived = doc["derived"]
        self.assertEqual(list(derived.keys()), ["imageOverview", "videoSheets", "frames", "closeups"])
        self.assertEqual(derived["imageOverview"], "references/contact-sheets/images.jpg")
        self.assertEqual(
            derived["videoSheets"],
            [
                {
                    "videoId": "video-01",
                    "path": "references/contact-sheets/video-01.jpg",
                    "page": 1,
                    "pageCount": 1,
                    "frameIds": ["video-01-frame-01", "video-01-frame-02"],
                },
                {
                    "videoId": "video-02",
                    "path": "references/contact-sheets/video-02.jpg",
                    "page": 1,
                    "pageCount": 1,
                    "frameIds": ["video-02-frame-01"],
                },
            ],
        )
        all_derived = [derived["imageOverview"]]
        all_derived += [sheet["path"] for sheet in derived["videoSheets"]]
        all_derived += [frame["path"] for frame in derived["frames"]]
        all_derived += [closeup["path"] for closeup in derived["closeups"]]
        for relative in all_derived:
            self.assertFalse(os.path.isabs(relative))
            self.assertNotIn("\\", relative)
            self.assertTrue(relative.startswith("references/"), relative)
            self.assertTrue((project / relative).is_file(), relative)

        frames = derived["frames"]
        self.assertEqual(
            [frame["id"] for frame in frames],
            ["video-01-frame-01", "video-01-frame-02", "video-02-frame-01"],
        )
        self.assertEqual([frame["videoId"] for frame in frames], ["video-01", "video-01", "video-02"])
        self.assertEqual([frame["timeSeconds"] for frame in frames[:2]], [0.5, 1.5])
        self.assertGreater(frames[2]["timeSeconds"], 0.0)
        self.assertLess(frames[2]["timeSeconds"], 0.333)
        self.assertEqual((frames[0]["width"], frames[0]["height"]), (640, 360))
        self.assertEqual((frames[2]["width"], frames[2]["height"]), (480, 270))
        for frame in frames:
            expected_keys = ["id", "videoId", "path", "timeSeconds", "timeConfidence"]
            if FFMPEG:
                expected_keys.append("sourceTimeSeconds")
            else:
                expected_keys.append("sourceFrameIndex")
            expected_keys += ["width", "height"]
            self.assertEqual(list(frame.keys()), expected_keys)
            self.assertEqual(frame["timeConfidence"], "pts" if FFMPEG else "opencv-sequential")
            if not FFMPEG:
                self.assertNotIn("sourceTimeSeconds", frame)
            with Image.open(project / frame["path"]) as image:
                self.assertEqual(image.format, "JPEG")
                self.assertEqual(image.size, (frame["width"], frame["height"]))

        closeups = derived["closeups"]
        self.assertEqual(
            [closeup["id"] for closeup in closeups],
            ["image-01-detail-01", "image-01-detail-02", "image-01-detail-03", "image-01-detail-04"],
        )
        self.assertTrue(all(closeup["sourceId"] == "image-01" for closeup in closeups))
        self.assertEqual(
            [closeup["box"] for closeup in closeups],
            [[0, 0, 880, 660], [720, 0, 1600, 660], [0, 540, 880, 1200], [720, 540, 1600, 1200]],
        )
        overlap_x = closeups[0]["box"][2] - closeups[1]["box"][0]
        overlap_y = closeups[0]["box"][3] - closeups[2]["box"][1]
        self.assertAlmostEqual(overlap_x / 1600, 0.10, delta=0.02)
        self.assertAlmostEqual(overlap_y / 1200, 0.10, delta=0.02)
        for closeup in closeups:
            self.assertEqual(list(closeup.keys()), ["id", "sourceId", "path", "box"])
            x0, y0, x1, y1 = closeup["box"]
            self.assertTrue(0 <= x0 < x1 <= 1600)
            self.assertTrue(0 <= y0 < y1 <= 1200)
            with Image.open(project / closeup["path"]) as image:
                self.assertEqual(image.format, "JPEG")
                self.assertEqual(image.size, (x1 - x0, y1 - y0))

        self.assertEqual(doc["duplicates"], [["image-02", "image-03"]])
        warnings = doc["warnings"]
        expected_warnings = ["image-04: low resolution (long edge 320 px < 512 px)."]
        if not FFMPEG:
            expected_warnings.append(_opencv_timing_warning("video-01"))
        expected_warnings.append("video-02: video is shorter than 1 s (0.33 s).")
        if not FFMPEG:
            expected_warnings.append(_opencv_timing_warning("video-02"))
        expected_warnings.append("Duplicate images (dHash Hamming distance <= 6): image-02, image-03.")
        self.assertEqual(warnings, expected_warnings)
        self.assertEqual(
            doc["summary"],
            {
                "images": 4,
                "videos": 2,
                "highResolutionImages": 1,
                "videoFrames": 3,
                "closeups": 4,
                "duplicateGroups": 1,
            },
        )

        evidence = (project / "references" / "EVIDENCE.md").read_bytes()
        self.assertNotIn(b"\r\n", evidence)
        self.assertTrue(evidence.endswith(b"\n"))
        self.assertFalse(evidence.endswith(b"\n\n"))
        evidence_text = evidence.decode("utf-8")
        for token in [
            "Desk lamp | study",
            "image-01",
            "image-02",
            "image-03",
            "image-04",
            "video-01",
            "video-02",
            "video-01-frame-01",
            "video-01-frame-02",
            "video-02-frame-01",
            "image-01-detail-01",
            "image-01-detail-04",
            "references/contact-sheets/images.jpg",
            "references/contact-sheets/video-01.jpg",
            "references/contact-sheets/video-02.jpg",
            "references/frames/video-01/frame-01.jpg",
            "references/closeups/image-01-detail-04.jpg",
            "front \\| hero view",
            "evidence references used by the plan",
            "image-04: low resolution",
            "- image-02, image-03",
        ]:
            self.assertIn(token, evidence_text)
        self.assertNotIn("front | hero view", evidence_text)
        expected_rel = os.path.relpath(self.highres, project).replace("\\", "/")
        self.assertIn(expected_rel, evidence_text)

    def test_high_res_closeups_are_four_overlapping_quadrants(self):
        project = self._project("closeups")
        doc = self._ok(self._ingest(project, [str(self.highres), str(self.dupe_a)]))
        self.assertEqual([source["highResolution"] for source in doc["sources"]], [True, False])
        closeups = doc["derived"]["closeups"]
        self.assertEqual(len(closeups), 4)

        boxes = [closeup["box"] for closeup in closeups]
        top_left, top_right, bottom_left, bottom_right = boxes
        self.assertEqual(top_left[0], 0)
        self.assertEqual(top_left[1], 0)
        self.assertEqual(top_right[2], 1600)
        self.assertEqual(bottom_left[3], 1200)
        self.assertEqual(bottom_right[2], 1600)
        self.assertEqual(bottom_right[3], 1200)
        self.assertEqual(len({tuple(box) for box in boxes}), 4)
        self.assertGreater(top_left[2] - top_right[0], 0)
        self.assertGreater(top_left[3] - bottom_left[1], 0)
        self.assertAlmostEqual((top_left[2] - top_right[0]) / 1600.0, 0.10, delta=0.02)
        self.assertAlmostEqual((top_left[3] - bottom_left[1]) / 1200.0, 0.10, delta=0.02)
        for box in boxes:
            x0, y0, x1, y1 = box
            self.assertGreater(x1 - x0, 1600 * 0.5)
            self.assertGreater(y1 - y0, 1200 * 0.5)

        for closeup in closeups:
            self.assertEqual(closeup["sourceId"], "image-01")
            self.assertTrue(closeup["id"].startswith("image-01-detail-"))
            crop_path = project / closeup["path"]
            self.assertTrue(crop_path.is_file())
            with Image.open(crop_path) as crop:
                self.assertEqual(crop.format, "JPEG")
                self.assertEqual(crop.size, (closeup["box"][2] - closeup["box"][0], closeup["box"][3] - closeup["box"][1]))

        closeup_files = sorted(path.name for path in (project / "references" / "closeups").iterdir())
        self.assertEqual(
            closeup_files,
            [
                "image-01-detail-01.jpg",
                "image-01-detail-02.jpg",
                "image-01-detail-03.jpg",
                "image-01-detail-04.jpg",
            ],
        )

    def test_duplicate_detection_groups_near_identical_images(self):
        project = self._project("dupes")
        doc = self._ok(self._ingest(project, [str(self.dupe_a), str(self.other), str(self.dupe_b)]))
        self.assertEqual(doc["duplicates"], [["image-01", "image-03"]])
        self.assertEqual(
            doc["warnings"],
            ["Duplicate images (dHash Hamming distance <= 6): image-01, image-03."],
        )
        self.assertEqual(doc["summary"]["duplicateGroups"], 1)
        evidence = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        self.assertIn("Duplicate images", evidence)
        self.assertIn("- image-01, image-03", evidence)

        cleared = self._ok(self._ingest(project, [str(self.dupe_a), str(self.other)]))
        self.assertEqual(cleared["duplicates"], [])
        self.assertEqual(cleared["warnings"], [])
        self.assertEqual(cleared["summary"]["duplicateGroups"], 0)

    def test_contact_sheets_exist_and_are_readable(self):
        project = self._project("sheets")
        doc = self._ok(
            self._ingest(project, [str(self.highres), str(self.dupe_a), str(self.dupe_b), str(self.clip)])
        )
        sheet_rels = [doc["derived"]["imageOverview"]] + [sheet["path"] for sheet in doc["derived"]["videoSheets"]]
        self.assertEqual(len(sheet_rels), 2)
        for relative in sheet_rels:
            path = project / relative
            self.assertTrue(path.is_file(), relative)
            with Image.open(path) as sheet:
                sheet.load()
                self.assertEqual(sheet.format, "JPEG")
                self.assertEqual(sheet.mode, "RGB")
                self.assertLessEqual(sheet.width, 1600)
                self.assertGreater(sheet.width, 400)
                self.assertGreater(sheet.height, 100)
                stats = ImageStat.Stat(sheet.convert("L"))
                self.assertGreater(stats.stddev[0], 10.0)
                self.assertGreater(stats.extrema[0][1] - stats.extrema[0][0], 80)
                self.assertLess(max(sheet.getpixel((0, 0))), 80)

    def test_reingest_keeps_ids_and_drops_stale_derived(self):
        project = self._project("reingest")
        inputs = [str(self.highres), str(self.dupe_a), str(self.dupe_b), str(self.clip)]
        first = self._ok(self._ingest(project, inputs))
        self.assertEqual(first["title"], project.name)
        self.assertEqual(
            [source["id"] for source in first["sources"]],
            ["image-01", "image-02", "image-03", "video-01"],
        )
        self.assertEqual(first["duplicates"], [["image-02", "image-03"]])
        self.assertEqual(len(first["derived"]["closeups"]), 4)
        self.assertEqual(len(first["derived"]["frames"]), 2)
        self.assertEqual(len(first["warnings"]), 1 if FFMPEG else 2)

        second = self._ok(self._ingest(project, inputs))
        self.assertEqual([source["id"] for source in second["sources"]], ["image-01", "image-02", "image-03", "video-01"])
        self.assertEqual(second["createdAt"], first["createdAt"])
        self.assertEqual(second["duplicates"], first["duplicates"])
        self.assertEqual(second["derived"], first["derived"])
        self.assertEqual(second["warnings"], first["warnings"])
        self.assertEqual(len(second["derived"]["closeups"]), 4)
        self.assertEqual(len(second["derived"]["frames"]), 2)
        for key in ("closeups", "frames"):
            ids = [
                item["id"]
                for item in second["derived"][key]
            ]
            self.assertEqual(len(ids), len(set(ids)), "derived IDs must not accumulate: %s" % key)

        reordered = [str(self.dupe_b), str(self.clip), str(self.highres), str(self.dupe_a), str(self.small)]
        third = self._ok(self._ingest(project, reordered))
        self.assertEqual(
            [source["id"] for source in third["sources"]],
            ["image-03", "video-01", "image-01", "image-02", "image-04"],
        )
        self.assertEqual(third["duplicates"], [["image-02", "image-03"]])
        self.assertEqual(len(third["derived"]["closeups"]), 4)
        self.assertEqual(len(third["derived"]["frames"]), 2)
        self.assertTrue(any("image-04" in warning and "low resolution" in warning for warning in third["warnings"]))
        self.assertEqual(third["title"], first["title"])

        reused = self._ok(self._ingest(project))
        self.assertEqual(reused["inputs"], third["inputs"])
        self.assertEqual(reused["sources"], third["sources"])
        self.assertEqual(reused["derived"], third["derived"])
        self.assertEqual(reused["duplicates"], third["duplicates"])
        self.assertEqual(reused["warnings"], third["warnings"])

        trimmed = self._ok(self._ingest(project, [str(self.highres)]))
        self.assertEqual([source["id"] for source in trimmed["sources"]], ["image-01"])
        self.assertEqual(trimmed["derived"]["videoSheets"], [])
        self.assertEqual(trimmed["derived"]["frames"], [])
        self.assertEqual(trimmed["duplicates"], [])
        self.assertEqual(len(trimmed["derived"]["closeups"]), 4)
        self.assertEqual(trimmed["warnings"], [])
        for stale in [
            "references/contact-sheets/video-01.jpg",
            "references/frames/video-01/frame-01.jpg",
            "references/frames/video-01/frame-02.jpg",
        ]:
            self.assertFalse((project / stale).exists(), stale)
        self.assertTrue((project / trimmed["derived"]["imageOverview"]).is_file())
        evidence_text = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        self.assertNotIn("video-01", evidence_text)

        readded = self._ok(self._ingest(project, [str(self.dupe_a), str(self.dupe_b)]))
        self.assertEqual([source["id"] for source in readded["sources"]], ["image-02", "image-03"])
        self.assertEqual(readded["duplicates"], [["image-02", "image-03"]])

    def test_no_inputs_fails_with_json_error(self):
        project = self._project("no-inputs")
        payload = self._fail(_run_cli("ingest", "--project-dir", str(project)))
        self.assertIn("no inputs", payload["error"].lower())
        self.assertFalse((project / "references" / "reference.json").exists())
        self.assertFalse((project / "references").exists())

        payload = self._fail(self._ingest(project, []))
        self.assertIn("empty", payload["error"].lower())
        self.assertFalse((project / "references" / "reference.json").exists())

        payload = self._fail(_run_cli("ingest"))
        self.assertIn("project-dir", payload["error"].lower())

    def test_missing_input_fails_and_preserves_existing_manifest(self):
        project = self._project("missing")
        missing = self.media / "does-not-exist.png"
        payload = self._fail(self._ingest(project, [str(self.highres), str(missing)]))
        self.assertIn("not found", payload["error"].lower())
        self.assertIn(str(missing), payload["error"])
        self.assertFalse((project / "references" / "reference.json").exists())

        ok = self._ok(self._ingest(project, [str(self.highres)]))
        manifest_bytes = (project / "references" / "reference.json").read_bytes()
        evidence_bytes = (project / "references" / "EVIDENCE.md").read_bytes()
        payload = self._fail(self._ingest(project, [str(self.highres), str(missing)]))
        self.assertIn("not found", payload["error"].lower())
        self.assertEqual((project / "references" / "reference.json").read_bytes(), manifest_bytes)
        self.assertEqual((project / "references" / "EVIDENCE.md").read_bytes(), evidence_bytes)
        self.assertEqual(self._manifest(project), ok)
        self.assertTrue((project / ok["derived"]["closeups"][0]["path"]).is_file())

        payload = self._fail(self._ingest(project, []))
        self.assertIn("no inputs", payload["error"].lower())
        self.assertEqual((project / "references" / "reference.json").read_bytes(), manifest_bytes)

    def test_invalid_inputs_are_rejected_with_json_errors(self):
        project = self._project("invalid")
        text_file = self.root / "not-media.txt"
        text_file.write_text("hello", encoding="utf-8")
        payload = self._fail(self._ingest(project, [str(text_file)]))
        self.assertIn("unsupported", payload["error"].lower())
        self.assertIn(".txt", payload["error"])

        payload = self._fail(_run_cli("ingest", "--project-dir", str(project), "--inputs-json", "{not json"))
        self.assertIn("json", payload["error"].lower())
        payload = self._fail(
            _run_cli(
                "ingest",
                "--project-dir",
                str(project),
                "--inputs-json",
                json.dumps({"path": str(self.highres)}),
            )
        )
        self.assertIn("array", payload["error"].lower())
        payload = self._fail(self._ingest(project, [42]))
        self.assertIn("inputs[0]", payload["error"])
        payload = self._fail(self._ingest(project, [{"note": "no path"}]))
        self.assertIn("inputs[0]", payload["error"])
        self.assertFalse((project / "references" / "reference.json").exists())

    def test_force_reassigns_ids_and_cleans_old_derived_files(self):
        project = self._project("force-ids")
        first = self._ok(
            self._ingest(project, [str(self.highres), str(self.dupe_a), str(self.dupe_b), str(self.clip)])
        )
        self.assertEqual(
            [source["id"] for source in first["sources"]],
            ["image-01", "image-02", "image-03", "video-01"],
        )
        self.assertEqual(len(first["derived"]["closeups"]), 4)
        self.assertEqual(len(first["derived"]["frames"]), 2)

        forced = self._ok(self._ingest(project, [str(self.dupe_b), str(self.short_clip)], ["--force"]))
        self.assertEqual([source["id"] for source in forced["sources"]], ["image-01", "video-01"])
        self.assertEqual([source["name"] for source in forced["sources"]], ["dupe-near.jpg", "short.mp4"])
        self.assertEqual(forced["derived"]["closeups"], [])
        self.assertEqual(len(forced["derived"]["frames"]), 1)
        self.assertEqual(len(forced["derived"]["videoSheets"]), 1)
        expected_forced_warnings = ["video-01: video is shorter than 1 s (0.33 s)."]
        if not FFMPEG:
            expected_forced_warnings.append(_opencv_timing_warning("video-01"))
        self.assertEqual(forced["warnings"], expected_forced_warnings)
        self.assertFalse((project / "references" / "closeups" / "image-01-detail-01.jpg").exists())
        self.assertFalse((project / "references" / "frames" / "video-01" / "frame-02.jpg").exists())
        self.assertTrue((project / "references" / "frames" / "video-01" / "frame-01.jpg").is_file())
        self.assertTrue((project / "references" / "contact-sheets" / "images.jpg").is_file())

    def test_video_limits_high_res_threshold_and_force_rebuild(self):
        project = self._project("limits")
        first = self._ok(
            self._ingest(
                project,
                [str(self.highres), str(self.clip)],
                ["--max-video-frames", "1", "--high-res-min-edge", "2000"],
            )
        )
        self.assertIs(first["sources"][0]["highResolution"], False)
        self.assertEqual(first["derived"]["closeups"], [])
        self.assertEqual(len(first["derived"]["frames"]), 1)
        self.assertEqual(first["derived"]["frames"][0]["timeSeconds"], 1.0)
        self.assertEqual(first["summary"]["highResolutionImages"], 0)
        self.assertEqual(first["summary"]["videoFrames"], 1)
        self.assertFalse((project / "references" / "closeups").exists())
        self.assertEqual(first["title"], project.name)

        second = self._ok(self._ingest(project, [str(self.highres), str(self.clip)], ["--force"]))
        self.assertEqual(second["title"], first["title"])
        self.assertIs(second["sources"][0]["highResolution"], True)
        self.assertEqual(len(second["derived"]["closeups"]), 4)
        self.assertEqual([frame["timeSeconds"] for frame in second["derived"]["frames"]], [0.5, 1.5])
        self.assertEqual(second["summary"]["closeups"], 4)

        third = self._ok(
            self._ingest(project, [str(self.highres), str(self.clip)], ["--force", "--max-video-frames", "1"])
        )
        self.assertEqual(len(third["derived"]["frames"]), 1)
        self.assertEqual(third["derived"]["frames"][0]["timeSeconds"], 1.0)
        self.assertFalse((project / "references" / "frames" / "video-01" / "frame-02.jpg").exists())
        self.assertTrue((project / "references" / "frames" / "video-01" / "frame-01.jpg").is_file())

        boundary = self._ok(
            self._ingest(project, [str(self.highres)], ["--force", "--high-res-min-edge", "1601"])
        )
        self.assertIs(boundary["sources"][0]["highResolution"], False)
        self.assertEqual(boundary["derived"]["closeups"], [])
        self.assertEqual(boundary["derived"]["frames"], [])
        self.assertEqual(boundary["derived"]["videoSheets"], [])
        self.assertFalse((project / "references" / "closeups" / "image-01-detail-01.jpg").exists())
        self.assertFalse((project / "references" / "contact-sheets" / "video-01.jpg").exists())

        exact = self._ok(self._ingest(project, [str(self.highres)], ["--force"]))
        self.assertIs(exact["sources"][0]["highResolution"], True)
        self.assertEqual(len(exact["derived"]["closeups"]), 4)

    def test_corrupt_video_fails_without_replacing_manifest(self):
        project = self._project("corrupt")
        good = self._ok(self._ingest(project, [str(self.highres)]))
        manifest_bytes = (project / "references" / "reference.json").read_bytes()
        evidence_bytes = (project / "references" / "EVIDENCE.md").read_bytes()
        broken = self.media / "broken.mp4"
        broken.write_bytes(b"this is not a video" * 20)

        payload = self._fail(self._ingest(project, [str(self.highres), str(broken)]))
        self.assertIn("cannot decode video", payload["error"].lower())
        self.assertIn("broken.mp4", payload["error"])
        self.assertEqual((project / "references" / "reference.json").read_bytes(), manifest_bytes)
        self.assertEqual((project / "references" / "EVIDENCE.md").read_bytes(), evidence_bytes)
        self.assertEqual(self._manifest(project), good)
        self.assertEqual(list(project.glob("references/.ba-media-staging-*")), [])

    def test_invalid_limit_options_are_rejected(self):
        project = self._project("limits-invalid")
        payload = self._fail(self._ingest(project, [str(self.clip)], ["--max-video-frames", "0"]))
        self.assertIn("max-video-frames", payload["error"])
        payload = self._fail(self._ingest(project, [str(self.highres)], ["--high-res-min-edge", "0"]))
        self.assertIn("high-res-min-edge", payload["error"])
        self.assertFalse((project / "references" / "reference.json").exists())


    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_auto_backend_prefers_ffmpeg_when_available(self):
        project = self._project("auto-ffmpeg")
        doc = self._ok(self._ingest(project, [str(self.clip)]))
        source = doc["sources"][0]
        self.assertEqual(source["videoBackend"], "ffmpeg")
        self.assertEqual(source["width"], 640)
        self.assertEqual(source["height"], 360)
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        for frame in doc["derived"]["frames"]:
            self.assertTrue((project / frame["path"]).is_file())

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_ffmpeg_backend_extracts_expected_frames_at_times(self):
        project = self._project("ffmpeg-steps")
        doc = self._ok(
            self._ingest(
                project,
                [str(self.steps)],
                ["--video-backend", "ffmpeg", "--max-video-frames", "4"],
            )
        )
        source = doc["sources"][0]
        self.assertEqual(source["videoBackend"], "ffmpeg")
        self.assertEqual((source["width"], source["height"]), (320, 240))
        self.assertAlmostEqual(source["fps"], 10.0, places=2)
        self.assertAlmostEqual(source["durationSeconds"], 4.0, places=1)
        frames = doc["derived"]["frames"]
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.5, 1.5, 2.5, 3.5])
        expected_rgb = [(255, 0, 0), (0, 220, 0), (0, 0, 220), (220, 220, 0)]
        for frame, expected in zip(frames, expected_rgb):
            with Image.open(project / frame["path"]) as image:
                image.load()
                self.assertEqual(image.size, (320, 240))
                actual = image.convert("RGB").getpixel((160, 120))
            self.assertLessEqual(max(abs(actual[index] - expected[index]) for index in range(3)), 45,
                                 "frame %s sampled %s, expected ~%s" % (frame["id"], actual, expected))
        for frame in frames:
            self.assertEqual(frame["timeConfidence"], "pts")
            self.assertAlmostEqual(frame["sourceTimeSeconds"], frame["timeSeconds"], places=3)

    def test_opencv_backend_can_be_forced(self):
        project = self._project("force-opencv")
        doc = self._ok(self._ingest(project, [str(self.clip)], ["--video-backend", "opencv"]))
        self.assertEqual(doc["sources"][0]["videoBackend"], "opencv")
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        self.assertEqual(doc["sources"][0]["frameExtraction"], "opencv-sequential")
        frames = doc["derived"]["frames"]
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["opencv-sequential", "opencv-sequential"])
        self.assertEqual([frame["sourceFrameIndex"] for frame in frames], [15, 45])
        self.assertTrue(all("sourceTimeSeconds" not in frame for frame in frames))
        self.assertTrue(any("not PTS-verified" in warning for warning in doc["warnings"]), doc["warnings"])

    def test_auto_falls_back_to_opencv_when_ffmpeg_is_missing(self):
        project = self._project("auto-opencv-fallback")
        doc = self._ok(self._ingest(project, [str(self.clip)], env=_env_without_media_tools()))
        self.assertEqual(doc["sources"][0]["videoBackend"], "opencv")
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        self.assertEqual(doc["sources"][0]["frameExtraction"], "opencv-sequential")
        self.assertTrue(any("not PTS-verified" in warning for warning in doc["warnings"]), doc["warnings"])

    def test_forced_ffmpeg_without_tools_is_a_clear_error(self):
        project = self._project("ffmpeg-missing")
        payload = self._fail(
            self._ingest(project, [str(self.clip)], ["--video-backend", "ffmpeg"], env=_env_without_media_tools())
        )
        self.assertIn("ffmpeg", payload["error"].lower())
        self.assertFalse((project / "references" / "reference.json").exists())

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_ffmpeg_metadata_fallback_without_ffprobe(self):
        project = self._project("ffmpeg-no-ffprobe")
        env = _env_without_media_tools()
        env["FFMPEG_PATH"] = FFMPEG
        doc = self._ok(self._ingest(project, [str(self.clip)], ["--video-backend", "ffmpeg"], env=env))
        source = doc["sources"][0]
        self.assertEqual(source["videoBackend"], "ffmpeg")
        self.assertEqual((source["width"], source["height"]), (640, 360))
        self.assertAlmostEqual(source["fps"], 30.0, places=2)
        self.assertAlmostEqual(source["durationSeconds"], 2.0, places=1)
        self.assertEqual(source["frameCount"], 60)
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        self.assertEqual(source["frameExtraction"], "ffmpeg-single-pass")
        self.assertIs(source["variableFrameRate"], False)
        self.assertAlmostEqual(source["avgFrameRate"], 30.0, places=2)
        self.assertAlmostEqual(source["rFrameRate"], 30.0, places=2)
        self.assertEqual(doc["derived"]["frames"][0]["timeConfidence"], "pts")
        self.assertTrue(any("estimated as 60" in warning for warning in doc["warnings"]), doc["warnings"])

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_ffmpeg_backend_accepts_explicit_tool_paths(self):
        project = self._project("ffmpeg-explicit")
        args = ["--video-backend", "ffmpeg", "--ffmpeg", FFMPEG, "--ffprobe", FFPROBE]
        doc = self._ok(self._ingest(project, [str(self.clip)], args))
        source = doc["sources"][0]
        self.assertEqual(source["videoBackend"], "ffmpeg")
        self.assertEqual(source["frameCount"], 60)
        self.assertEqual(doc["warnings"], [])

    def test_invalid_video_backend_and_missing_explicit_ffmpeg_are_rejected(self):
        project = self._project("bad-backend")
        payload = self._fail(self._ingest(project, [str(self.clip)], ["--video-backend", "nope"]))
        self.assertIn("--video-backend", payload["error"])
        payload = self._fail(
            self._ingest(project, [str(self.clip)], ["--video-backend", "ffmpeg", "--ffmpeg", str(self.media / "no-ffmpeg.exe")])
        )
        self.assertIn("ffmpeg", payload["error"].lower())


    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_ffprobe_rotation_swaps_width_and_height(self):
        rotated = self.media / "rotated-steps.mp4"
        completed = subprocess.run(
            [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-display_rotation", "90", "-i", str(self.steps), "-c", "copy", str(rotated)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=120,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr.decode("utf-8", "replace"))
        project = self._project("ffmpeg-rotated")
        doc = self._ok(self._ingest(project, [str(rotated)], ["--video-backend", "ffmpeg", "--max-video-frames", "2"]))
        source = doc["sources"][0]
        self.assertEqual((source["width"], source["height"]), (240, 320))
        for frame in doc["derived"]["frames"]:
            with Image.open(project / frame["path"]) as image:
                self.assertEqual(image.size, (240, 320))
            self.assertEqual((frame["width"], frame["height"]), (240, 320))


    def test_video_sample_fps_increases_density_before_max_cap(self):
        project = self._project("sample-fps")
        doc = self._ok(
            self._ingest(
                project,
                [str(self.clip)],
                ["--video-sample-fps", "2", "--max-video-frames", "4"],
            )
        )
        self.assertEqual(doc["sources"][0]["frameCount"], 60)
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 4)
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.25, 0.75, 1.25, 1.75])
        for frame in frames:
            self.assertTrue((project / frame["path"]).is_file())

    def test_invalid_video_sample_fps_is_rejected(self):
        project = self._project("sample-fps-invalid")
        payload = self._fail(self._ingest(project, [str(self.clip)], ["--video-sample-fps", "0"]))
        self.assertIn("video-sample-fps", payload["error"])
        payload = self._fail(self._ingest(project, [str(self.clip)], ["--video-sample-fps", "30.1"]))
        self.assertIn("video-sample-fps", payload["error"])
        self.assertFalse((project / "references" / "reference.json").exists())

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_ffmpeg_sample_times_land_within_one_source_frame(self):
        project = self._project("ffmpeg-timing")
        doc = self._ok(self._ingest(project, [str(self.gradient)], ["--video-backend", "ffmpeg"]))
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 3)
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.5, 1.5, 2.5])
        for frame in frames:
            with Image.open(project / frame["path"]) as image:
                level = float(np.asarray(image.convert("L"), dtype=float).mean())
            estimated_index = (level - 20.0) / 2.0
            expected_index = frame["timeSeconds"] * 30.0
            self.assertLessEqual(
                abs(estimated_index - expected_index),
                1.0,
                "frame %s at %.2fs decoded near source frame %.2f (expected %.2f)"
                % (frame["id"], frame["timeSeconds"], estimated_index, expected_index),
            )


    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_stream_duration_wins_over_longer_audio_track(self):
        project = self._project("long-audio")
        doc = self._ok(self._ingest(project, [str(self.long_audio)], ["--video-backend", "ffmpeg", "--max-video-frames", "4"]))
        source = doc["sources"][0]
        self.assertAlmostEqual(source["durationSeconds"], 2.0, places=1)
        self.assertAlmostEqual(source["containerDurationSeconds"], 4.0, places=1)
        self.assertEqual([frame["timeSeconds"] for frame in doc["derived"]["frames"]], [0.5, 1.5])
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        for frame in doc["derived"]["frames"]:
            self.assertTrue((project / frame["path"]).is_file())

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_rotation_metadata_is_recorded_and_source_matches_frames(self):
        rotated = self.media / "rotated-steps-270.mp4"
        completed = subprocess.run(
            [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-display_rotation", "270", "-i", str(self.steps), "-c", "copy", str(rotated)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=120,
        )
        if completed.returncode != 0:
            self.skipTest("this ffmpeg cannot write display rotation metadata")
        project = self._project("ffmpeg-rotated-270")
        doc = self._ok(self._ingest(project, [str(rotated)], ["--video-backend", "ffmpeg", "--max-video-frames", "2"]))
        source = doc["sources"][0]
        self.assertEqual((source["width"], source["height"]), (240, 320))
        self.assertIn("rotation", source)
        # ffprobe uses a signed display-matrix angle; 270° can be reported as -90°.
        self.assertEqual(abs(int(source["rotation"])) % 180, 90)
        for frame in doc["derived"]["frames"]:
            self.assertEqual((frame["width"], frame["height"]), (240, 320))

    def test_auto_falls_back_to_opencv_when_ffmpeg_fails_at_runtime(self):
        project = self._project("auto-runtime-fallback")
        # A real executable that is not ffmpeg: ffprobe may succeed, but frame extraction fails.
        args = ["--video-backend", "auto", "--ffmpeg", sys.executable]
        if FFPROBE:
            args += ["--ffprobe", FFPROBE]
        doc = self._ok(self._ingest(project, [str(self.clip)], args))
        source = doc["sources"][0]
        self.assertEqual(source["videoBackend"], "opencv")
        self.assertEqual(len(doc["derived"]["frames"]), 2)
        self.assertEqual(source["frameExtraction"], "opencv-sequential")
        self.assertEqual(doc["derived"]["frames"][0]["timeConfidence"], "opencv-sequential")
        self.assertTrue(any("ffmpeg" in warning.lower() and "opencv" in warning.lower() for warning in doc["warnings"]), doc["warnings"])
        self.assertTrue(any("not PTS-verified" in warning for warning in doc["warnings"]), doc["warnings"])

    def test_forced_ffmpeg_still_fails_when_ffmpeg_cannot_extract(self):
        project = self._project("forced-ffmpeg-runtime-failure")
        args = ["--video-backend", "ffmpeg", "--ffmpeg", sys.executable]
        if FFPROBE:
            args += ["--ffprobe", FFPROBE]
        payload = self._fail(self._ingest(project, [str(self.clip)], args))
        self.assertIn("cannot decode video", payload["error"].lower())
        self.assertFalse((project / "references" / "reference.json").exists())

    # -- FFmpeg/media P2 coverage ------------------------------------------

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_ffmpeg_single_pass_extraction_uses_one_invocation(self):
        project = self._project("single-pass")
        proxy, log = _write_ffmpeg_proxy(self.media / "ffmpeg-proxy-single", FFMPEG)
        doc = self._ok(
            self._ingest(
                project,
                [str(self.clip)],
                ["--video-backend", "ffmpeg", "--ffmpeg", str(proxy), "--ffprobe", FFPROBE, "--max-video-frames", "4"],
            )
        )
        calls = [line for line in log.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip()]
        self.assertEqual(len(calls), 1, "expected exactly one ffmpeg invocation, got %d: %s" % (len(calls), calls))
        self.assertIn("filter_complex", calls[0])
        source = doc["sources"][0]
        self.assertEqual(source["frameExtraction"], "ffmpeg-single-pass")
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 2)
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["pts", "pts"])
        self.assertTrue(all("sourceTimeSeconds" in frame for frame in frames))

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_ffmpeg_single_pass_failure_uses_per_target_seek_fallback(self):
        project = self._project("single-pass-fallback")
        proxy, log = _write_ffmpeg_proxy(self.media / "ffmpeg-proxy-fallback", FFMPEG, fail_filter_graph=True)
        doc = self._ok(
            self._ingest(
                project,
                [str(self.steps)],
                ["--video-backend", "ffmpeg", "--ffmpeg", str(proxy), "--ffprobe", FFPROBE, "--max-video-frames", "4"],
            )
        )
        calls = [line for line in log.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip()]
        self.assertEqual(len(calls), 5, "one failed single pass + four per-target seeks: %s" % calls)
        self.assertIn("filter_complex", calls[0])
        source = doc["sources"][0]
        self.assertEqual(source["frameExtraction"], "ffmpeg-per-target-fallback")
        frames = doc["derived"]["frames"]
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.5, 1.5, 2.5, 3.5])
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["seek", "seek", "seek", "seek"])
        for frame in frames:
            self.assertNotIn("sourceTimeSeconds", frame)
            self.assertNotIn("seekSeconds", frame)

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_source_time_seconds_are_actual_frame_pts(self):
        project = self._project("source-pts")
        doc = self._ok(
            self._ingest(
                project,
                [str(self.clip)],
                ["--video-backend", "ffmpeg", "--video-sample-fps", "2", "--max-video-frames", "4"],
            )
        )
        frames = doc["derived"]["frames"]
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.25, 0.75, 1.25, 1.75])
        self.assertEqual([frame["sourceTimeSeconds"] for frame in frames], [0.267, 0.767, 1.267, 1.767])
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["pts"] * 4)
        self.assertTrue(any(abs(frame["sourceTimeSeconds"] - frame["timeSeconds"]) > 0.01 for frame in frames))
        evidence_text = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        self.assertIn("Source PTS (s)", evidence_text)
        self.assertIn("0.267", evidence_text)

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_vfr_metadata_warning_and_source_time_seconds(self):
        if not self.vfr_ready:
            self.skipTest("could not generate the VFR fixture with this ffmpeg build")
        project = self._project("vfr")
        doc = self._ok(
            self._ingest(
                project,
                [str(self.vfr)],
                ["--video-backend", "ffmpeg", "--video-sample-fps", "2", "--max-video-frames", "8"],
            )
        )
        source = doc["sources"][0]
        # Container timestamp rounding differs between ffmpeg builds (18.75 vs 19.048 on the
        # Ubuntu runner): assert the VFR band and the relationship, not a build-specific average.
        self.assertGreater(source["avgFrameRate"], 15.0)
        self.assertLess(source["avgFrameRate"], 25.0)
        self.assertAlmostEqual(source["rFrameRate"], 30.0, places=2)
        self.assertIs(source["variableFrameRate"], True)
        self.assertEqual(source["frameExtraction"], "ffmpeg-single-pass")
        vfr_warnings = [warning for warning in doc["warnings"] if "variable frame rate" in warning]
        self.assertEqual(len(vfr_warnings), 1, doc["warnings"])
        self.assertIn("avgFrameRate=" + str(source["avgFrameRate"]), vfr_warnings[0])
        self.assertIn("rFrameRate=30", vfr_warnings[0])
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 4)
        duration = float(source["durationSeconds"])
        # The VFR fixture's reported stream duration varies slightly with the ffmpeg build
        # (2.0 s on Windows, ~1.967 s on Ubuntu), so derive the midpoint targets from it.
        for index, frame in enumerate(frames):
            self.assertAlmostEqual(frame["timeSeconds"], round((index + 0.5) * duration / len(frames), 3), places=3)
        targets = [frame["timeSeconds"] for frame in frames]
        self.assertEqual(targets, sorted(targets))
        self.assertEqual(len(set(targets)), len(targets))
        described = _ffprobe_frame_times(self.vfr)
        expected = [round(next(value for value in described if value >= target - 1e-6), 3) for target in targets]
        self.assertEqual([frame["sourceTimeSeconds"] for frame in frames], expected)
        for target, actual in zip(targets, expected):
            self.assertGreaterEqual(actual, target - 1e-3)
            self.assertLess(actual, target + 0.5)
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["pts"] * 4)
        evidence_text = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        self.assertIn("variable frame rate", evidence_text)

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg and ffprobe are not both available")
    def test_vfr_is_detected_from_ffmpeg_banner_without_ffprobe(self):
        if not self.vfr_ready:
            self.skipTest("could not generate the VFR fixture with this ffmpeg build")
        project = self._project("vfr-banner")
        env = _env_without_media_tools()
        env["FFMPEG_PATH"] = FFMPEG
        doc = self._ok(self._ingest(project, [str(self.vfr)], ["--video-backend", "ffmpeg"], env=env))
        source = doc["sources"][0]
        self.assertGreater(source["avgFrameRate"], 15.0)
        self.assertLess(source["avgFrameRate"], 25.0)
        self.assertAlmostEqual(source["rFrameRate"], 30.0, places=2)
        self.assertIs(source["variableFrameRate"], True)
        self.assertEqual(source["frameExtraction"], "ffmpeg-single-pass")
        self.assertTrue(any("variable frame rate" in warning for warning in doc["warnings"]), doc["warnings"])
        self.assertTrue(any("frame count was estimated as " in warning for warning in doc["warnings"]), doc["warnings"])

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_contact_sheet_pagination_and_stale_page_cleanup(self):
        project = self._project("pagination")
        args = ["--video-backend", "ffmpeg", "--video-sample-fps", "13", "--max-video-frames", "60"]
        doc = self._ok(self._ingest(project, [str(self.gradient)], args))
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 39)
        self.assertEqual(doc["sources"][0]["frameExtraction"], "ffmpeg-single-pass")
        sheets = doc["derived"]["videoSheets"]
        self.assertEqual([sheet["page"] for sheet in sheets], [1, 2, 3])
        self.assertEqual([sheet["pageCount"] for sheet in sheets], [3, 3, 3])
        self.assertEqual(
            [sheet["path"] for sheet in sheets],
            [
                "references/contact-sheets/video-01.jpg",
                "references/contact-sheets/video-01-02.jpg",
                "references/contact-sheets/video-01-03.jpg",
            ],
        )
        self.assertEqual(sheets[0]["frameIds"], [frame["id"] for frame in frames[:18]])
        self.assertEqual(sheets[1]["frameIds"], [frame["id"] for frame in frames[18:36]])
        self.assertEqual(sheets[2]["frameIds"], [frame["id"] for frame in frames[36:]])
        for sheet in sheets:
            with Image.open(project / sheet["path"]) as image:
                image.load()
                self.assertEqual(image.format, "JPEG")
                self.assertLessEqual(image.width, 1600)
        evidence = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        for sheet in sheets:
            self.assertIn(sheet["path"], evidence)
        self.assertIn("| video-01 keyframes | 1/3 |", evidence)
        self.assertIn("| video-01 keyframes | 3/3 |", evidence)

        cleared = self._ok(self._ingest(project, [str(self.gradient)], ["--video-backend", "ffmpeg"]))
        self.assertEqual(len(cleared["derived"]["frames"]), 3)
        self.assertEqual(len(cleared["derived"]["videoSheets"]), 1)
        only = cleared["derived"]["videoSheets"][0]
        self.assertEqual(only["path"], "references/contact-sheets/video-01.jpg")
        self.assertEqual((only["page"], only["pageCount"]), (1, 1))
        self.assertEqual(only["frameIds"], [frame["id"] for frame in cleared["derived"]["frames"]])
        self.assertTrue((project / "references" / "contact-sheets" / "video-01.jpg").is_file())
        for stale in ("video-01-02.jpg", "video-01-03.jpg"):
            self.assertFalse((project / "references" / "contact-sheets" / stale).exists(), stale)

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_include_video_edges_adds_first_and_last_frames(self):
        project = self._project("include-edges")
        doc = self._ok(
            self._ingest(project, [str(self.steps)], ["--video-backend", "ffmpeg", "--include-video-edges"])
        )
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 6)
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.0, 0.5, 1.5, 2.5, 3.5, 3.9])
        self.assertEqual([frame["sourceTimeSeconds"] for frame in frames], [0.0, 0.5, 1.5, 2.5, 3.5, 3.9])
        self.assertEqual(doc["summary"]["videoFrames"], 6)
        self.assertEqual(doc["sources"][0]["frameExtraction"], "ffmpeg-single-pass")
        self.assertEqual(doc["derived"]["videoSheets"][0]["frameIds"], [frame["id"] for frame in frames])
        for index, expected in ((0, (255, 0, 0)), (5, (220, 220, 0))):
            with Image.open(project / frames[index]["path"]) as image:
                actual = image.convert("RGB").getpixel((160, 120))
            self.assertLessEqual(
                max(abs(actual[channel] - expected[channel]) for channel in range(3)),
                45,
                "edge frame %d sampled %s, expected ~%s" % (index, actual, expected),
            )
        default = self._ok(self._ingest(project, [str(self.steps)], ["--video-backend", "ffmpeg"]))
        self.assertEqual(
            [frame["timeSeconds"] for frame in default["derived"]["frames"]], [0.5, 1.5, 2.5, 3.5]
        )

    def test_include_video_edges_with_opencv_sequential_sampling(self):
        project = self._project("include-edges-opencv")
        doc = self._ok(
            self._ingest(project, [str(self.steps)], ["--video-backend", "opencv", "--include-edges"])
        )
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 6)
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.0, 0.5, 1.5, 2.5, 3.5, 3.9])
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["opencv-sequential"] * 6)
        self.assertEqual([frame["sourceFrameIndex"] for frame in frames], [0, 5, 15, 25, 35, 39])
        self.assertEqual(doc["sources"][0]["frameExtraction"], "opencv-sequential")
        self.assertTrue(any("not PTS-verified" in warning for warning in doc["warnings"]), doc["warnings"])
        for index, expected in ((0, (255, 0, 0)), (5, (220, 220, 0))):
            with Image.open(project / frames[index]["path"]) as image:
                actual = image.convert("RGB").getpixel((160, 120))
            self.assertLessEqual(max(abs(actual[channel] - expected[channel]) for channel in range(3)), 45)

    @unittest.skipUnless(FFMPEG, "ffmpeg is not available")
    def test_tail_fallback_keeps_requested_target_and_records_step_back(self):
        project = self._project("stepped-tail")
        doc = self._ok(
            self._ingest(
                project,
                [str(self.steps)],
                ["--video-backend", "ffmpeg", "--video-sample-fps", "6", "--max-video-frames", "60"],
            )
        )
        frames = doc["derived"]["frames"]
        self.assertEqual(len(frames), 24)
        self.assertEqual(doc["sources"][0]["frameExtraction"], "ffmpeg-per-target-fallback")
        last = frames[-1]
        self.assertAlmostEqual(last["timeSeconds"], 3.917, places=3)
        self.assertEqual(last["timeConfidence"], "stepped")
        self.assertAlmostEqual(last["seekSeconds"], 3.817, places=3)
        self.assertNotIn("sourceTimeSeconds", last)
        self.assertTrue(all(frame["timeConfidence"] == "seek" for frame in frames[:-1]))
        for frame in frames[:-1]:
            self.assertNotIn("seekSeconds", frame)
        sheets = doc["derived"]["videoSheets"]
        self.assertEqual([sheet["pageCount"] for sheet in sheets], [2, 2])
        self.assertEqual([len(sheet["frameIds"]) for sheet in sheets], [18, 6])

    def test_opencv_seek_records_requested_time_confidence(self):
        module = _load_media_module()
        frames = module._extract_by_seek(cv2, str(self.clip), [0.5, 1.5])
        self.assertIsNotNone(frames)
        self.assertEqual([frame["timeConfidence"] for frame in frames], ["opencv-seek", "opencv-seek"])
        self.assertEqual([frame["timeSeconds"] for frame in frames], [0.5, 1.5])
        self.assertEqual([frame["sourceFrameIndex"] for frame in frames], [None, None])
        self.assertTrue(all(frame["sourceTimeSeconds"] is None for frame in frames))
        self.assertEqual([frame["frameExtraction"] for frame in frames], ["opencv-seek", "opencv-seek"])

    def test_measurement_grid_is_opt_in_and_cleaned_up(self):
        project = self._project("measurement-grid")
        baseline = self._ok(self._ingest(project, [str(self.highres)]))
        self.assertNotIn("grids", baseline["derived"])
        self.assertNotIn("grids", baseline["summary"])
        self.assertFalse((project / "references" / "grids").exists())

        doc = self._ok(self._ingest(project, [str(self.highres)], ["--measurement-grid"]))
        grids = doc["derived"]["grids"]
        self.assertEqual(
            [grid["id"] for grid in grids],
            [
                "image-01-grid",
                "image-01-detail-01-grid",
                "image-01-detail-02-grid",
                "image-01-detail-03-grid",
                "image-01-detail-04-grid",
            ],
        )
        self.assertEqual(doc["summary"]["grids"], 5)
        self.assertEqual(doc["derived"]["closeups"], baseline["derived"]["closeups"])
        self.assertEqual([grid["gridStepPx"] for grid in grids], [100] * 5)
        self.assertTrue(all(grid["coordinateSpace"] == "source-pixels" for grid in grids))
        self.assertEqual(grids[0]["kind"], "source")
        self.assertEqual(grids[0]["box"], [0, 0, 1600, 1200])
        self.assertEqual((grids[0]["width"], grids[0]["height"]), (1600, 1200))
        self.assertEqual(grids[2]["kind"], "closeup")
        self.assertEqual(grids[2]["box"], [720, 0, 1600, 660])
        self.assertEqual((grids[2]["width"], grids[2]["height"]), (880, 660))
        for grid in grids:
            path = project / grid["path"]
            self.assertTrue(path.is_file(), grid["path"])
            self.assertTrue(grid["path"].startswith("references/grids/"))
            with Image.open(path) as image:
                image.load()
                self.assertEqual(image.format, "JPEG")
                self.assertEqual(image.size, (grid["width"], grid["height"]))
        # The crop grid is drawn in source coordinates: its first vertical line is at source x=800.
        with Image.open(project / grids[2]["path"]) as grid_image, Image.open(
            project / "references" / "closeups" / "image-01-detail-02.jpg"
        ) as crop_image:
            grid_rgb = grid_image.convert("RGB")
            crop_rgb = crop_image.convert("RGB")
            self.assertNotEqual(grid_rgb.tobytes(), crop_rgb.tobytes())
            line_difference = 0.0
            for y in range(grid_rgb.height):
                line_pixel = grid_rgb.getpixel((800 - 720, y))
                crop_pixel = crop_rgb.getpixel((800 - 720, y))
                line_difference += sum(abs(line_pixel[channel] - crop_pixel[channel]) for channel in range(3))
            self.assertGreater(line_difference / grid_rgb.height, 40.0)
        evidence = (project / "references" / "EVIDENCE.md").read_text(encoding="utf-8")
        self.assertIn("### Measurement grids", evidence)
        self.assertIn("references/grids/image-01-grid.jpg", evidence)
        self.assertIn("references/grids/image-01-detail-02-grid.jpg", evidence)

        cleared = self._ok(self._ingest(project, [str(self.highres)]))
        self.assertNotIn("grids", cleared["derived"])
        self.assertFalse((project / "references" / "grids").exists())

    def test_measurement_grid_skips_non_high_resolution_images(self):
        project = self._project("measurement-grid-small")
        doc = self._ok(self._ingest(project, [str(self.small)], ["--measurement-grid"]))
        self.assertEqual(doc["derived"]["grids"], [])
        self.assertEqual(doc["summary"]["grids"], 0)
        self.assertFalse((project / "references" / "grids").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
