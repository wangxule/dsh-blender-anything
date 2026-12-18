#!/usr/bin/env python3
"""ba_media.py - reference media ingestion for dsh-blender-anything.

Usage:
    python scripts/ba_media.py ingest --project-dir <abs dir>
        [--inputs-json '<json array>'] [--title '<title>']
        [--max-video-frames 12] [--video-sample-fps 1] [--high-res-min-edge 1600]
        [--video-backend auto] [--ffmpeg PATH] [--ffprobe PATH] [--force]

Reads reference images and videos and writes only inside
<project>/references/:

    reference.json      manifest of sources, derived evidence and warnings
    EVIDENCE.md         human-readable evidence reference
    contact-sheets/     image overview and per-video keyframe sheets
    frames/<video-id>/  extracted video keyframes
    closeups/           four overlapping detail crops per high-resolution image

The CLI prints exactly one JSON document on stdout. Success exits 0; any error
prints {"ok": false, "error": "..."} and exits 2. Warnings are recorded in the
manifest and in EVIDENCE.md; diagnostics, if any, go to stderr.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from datetime import datetime, timezone
from typing import Any, Optional

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError as exc:  # pragma: no cover - environment failure
    sys.stdout.write(json.dumps({"ok": False, "error": "Pillow is required for ba_media.py: %s" % exc}) + "\n")
    raise SystemExit(2)


SCHEMA_VERSION = 1
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}
DEFAULT_MAX_VIDEO_FRAMES = 12
DEFAULT_HIGH_RES_MIN_EDGE = 1600
FALLBACK_VIDEO_FPS = 30.0
LOW_RES_WARN_EDGE = 512
SHORT_VIDEO_WARN_SECONDS = 1.0
DUPLICATE_HAMMING_THRESHOLD = 6

MANIFEST_REL = "references/reference.json"
EVIDENCE_REL = "references/EVIDENCE.md"
CONTACT_SHEETS_REL = "references/contact-sheets"
FRAMES_REL = "references/frames"
CLOSEUPS_REL = "references/closeups"

_ID_RE = re.compile(r"^(image|video)-(\d+)$")

try:
    _LANCZOS = Image.Resampling.LANCZOS
except AttributeError:  # pragma: no cover - old Pillow
    _LANCZOS = Image.LANCZOS

# Contact sheet styling: dark neutral background, readable light text.
SHEET_BG = (22, 24, 28)
CARD_BG = (34, 38, 44)
CARD_BORDER = (52, 58, 66)
TEXT_COLOR = (240, 242, 246)
MUTED_COLOR = (166, 174, 186)
SHEET_PAD = 18
SHEET_GAP = 14
CELL_WIDTH = 460
THUMB_AREA_HEIGHT = 300
THUMB_INSET = 10
LABEL_LEFT = 14
LABEL_TOP_GAP = 6
HEADLINE_FONT_SIZE = 19
META_FONT_SIZE = 14
HEADLINE_LINE_HEIGHT = 26
META_LINE_HEIGHT = 20
LABEL_BOTTOM = 8
MAX_SHEET_WIDTH = 1600

_FONT_REGULAR_CANDIDATES = (
    "C:/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
)
_FONT_BOLD_CANDIDATES = (
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
)
_FONT_CACHE: dict[tuple[bool, int], Any] = {}


class MediaError(Exception):
    """Expected, user-facing ingest failure (reported as JSON and exit code 2)."""


# ---------------------------------------------------------------------------
# Small filesystem / formatting helpers
# ---------------------------------------------------------------------------


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _norm_abs(path: str) -> str:
    return os.path.abspath(os.path.normpath(path))


def _path_key(path: str) -> str:
    return os.path.normcase(_norm_abs(path))


def _posix_rel(path: str, project_dir: str) -> str:
    try:
        rel = os.path.relpath(path, project_dir)
    except ValueError:
        return path.replace("\\", "/")
    return rel.replace("\\", "/")


def _is_within(path: str, root: str) -> bool:
    try:
        child_norm = os.path.normcase(_norm_abs(path))
        root_norm = os.path.normcase(_norm_abs(root))
        return os.path.commonpath([child_norm, root_norm]) == root_norm
    except ValueError:
        return False


def _one_line(value: Any) -> str:
    return " ".join(str(value).replace("\r", " ").replace("\n", " ").split())


def _write_text_atomic(path: str, text: str) -> None:
    directory = os.path.dirname(path) or "."
    fd, temp_path = tempfile.mkstemp(prefix=".ba-media-tmp-", suffix=".part", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        os.replace(temp_path, path)
    except BaseException:
        try:
            if os.path.exists(temp_path):
                os.remove(temp_path)
        except OSError:
            pass
        raise


def _emit_stdout(payload: dict) -> None:
    text = json.dumps(payload, ensure_ascii=False, separators=(", ", ": "))
    data = (text + "\n").encode("utf-8")
    buffer = getattr(sys.stdout, "buffer", None)
    if buffer is not None:
        sys.stdout.flush()
        buffer.write(data)
        buffer.flush()
    else:  # pragma: no cover - only when stdout is replaced in-process
        sys.stdout.write(text + "\n")


def _emit_error(message: str) -> None:
    _emit_stdout({"ok": False, "error": message})


# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------


class _ArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:  # type: ignore[override]
        raise MediaError(message)


def build_parser() -> argparse.ArgumentParser:
    parser = _ArgumentParser(
        prog="ba_media.py",
        description="Ingest reference images and videos and write references/reference.json plus EVIDENCE.md.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    ingest = subparsers.add_parser("ingest", help="ingest reference media into <project>/references/")
    ingest.add_argument("--project-dir", required=True, help="absolute project directory")
    ingest.add_argument("--inputs-json", default=None, help="JSON array of paths or {path, note} objects")
    ingest.add_argument("--title", default=None, help="manifest title (defaults to previous title or project basename)")
    ingest.add_argument("--max-video-frames", type=int, default=DEFAULT_MAX_VIDEO_FRAMES, help="max keyframes per video (default 12)")
    ingest.add_argument("--video-sample-fps", type=float, default=1.0, help="target sampled frames per second before the max-video-frames cap (default 1.0)")
    ingest.add_argument("--high-res-min-edge", type=int, default=DEFAULT_HIGH_RES_MIN_EDGE, help="high-resolution long-edge threshold (default 1600)")
    ingest.add_argument("--force", action="store_true", help="rebuild all derived files and reassign IDs from scratch")
    ingest.add_argument("--video-backend", default="auto", help="video decoder preference: auto (ffmpeg first, then OpenCV), ffmpeg, or opencv (default auto)")
    ingest.add_argument("--ffmpeg", default=None, help="ffmpeg executable path (default: FFMPEG_PATH / BLENDER_ANYTHING_FFMPEG / PATH)")
    ingest.add_argument("--ffprobe", default=None, help="ffprobe executable path (optional; FFPROBE_PATH / BLENDER_ANYTHING_FFPROBE / PATH)")
    return parser


# ---------------------------------------------------------------------------
# Previous manifest and input validation
# ---------------------------------------------------------------------------


def _load_prev_manifest(manifest_path: str) -> tuple[Optional[dict], Optional[str]]:
    if not os.path.exists(manifest_path):
        return None, None
    try:
        with open(manifest_path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as exc:
        return None, "Previous references/reference.json could not be read (%s); rebuilding from supplied inputs." % exc
    if not isinstance(data, dict):
        return None, "Previous references/reference.json is not a JSON object; rebuilding from supplied inputs."
    return data, None


def _entries_from_value(value: Any, label: str) -> list:
    if not isinstance(value, list):
        raise MediaError("%s must be a JSON array of file paths or {path, note} objects." % label)
    if len(value) == 0:
        raise MediaError("No inputs were provided: %s is empty." % label)
    return value


def _read_input_entries(inputs_json: Optional[str], prev: Optional[dict], prev_warning: Optional[str]) -> list:
    if inputs_json is not None:
        try:
            value = json.loads(inputs_json)
        except (json.JSONDecodeError, TypeError) as exc:
            raise MediaError("--inputs-json is not valid JSON: %s" % exc) from exc
        return _entries_from_value(value, "--inputs-json")

    prev_inputs = prev.get("inputs") if isinstance(prev, dict) else None
    if isinstance(prev_inputs, list) and len(prev_inputs) > 0:
        return prev_inputs

    if prev is None:
        if prev_warning:
            detail = "references/reference.json could not be read"
        else:
            detail = "references/reference.json does not exist"
    else:
        detail = "references/reference.json has no stored inputs"
    raise MediaError(
        "No inputs: --inputs-json was not provided and %s; pass --inputs-json with the input files." % detail
    )


def _validate_inputs(entries: list) -> tuple[list[dict], list[str]]:
    validated: list[dict] = []
    warnings: list[str] = []
    seen: dict[str, dict] = {}
    supported = "; ".join(
        [
            "images: " + " ".join(sorted(IMAGE_EXTENSIONS)),
            "videos: " + " ".join(sorted(VIDEO_EXTENSIONS)),
        ]
    )
    for index, item in enumerate(entries):
        where = "inputs[%d]" % index
        if isinstance(item, str):
            raw_path = item
            note: Optional[str] = None
        elif isinstance(item, dict):
            raw_path = item.get("path")
            if not isinstance(raw_path, str) or not raw_path.strip():
                raise MediaError("%s.path must be a non-empty string." % where)
            note_value = item.get("note")
            if note_value is not None and not isinstance(note_value, str):
                raise MediaError("%s.note must be a string when present." % where)
            note = note_value if isinstance(note_value, str) and note_value.strip() else None
        else:
            raise MediaError("%s must be a file path string or a {path, note} object." % where)

        if not isinstance(raw_path, str) or not raw_path.strip():
            raise MediaError("%s must be a non-empty file path string." % where)

        path = _norm_abs(raw_path)
        if not os.path.exists(path):
            raise MediaError("Input file not found: %s" % path)
        if not os.path.isfile(path):
            raise MediaError("Input path is not a regular file: %s" % path)

        extension = os.path.splitext(path)[1].lower()
        if extension in IMAGE_EXTENSIONS:
            kind = "image"
        elif extension in VIDEO_EXTENSIONS:
            kind = "video"
        else:
            shown = extension if extension else "(none)"
            raise MediaError("Unsupported input type for %s: extension %s. Supported %s." % (path, shown, supported))

        key = os.path.normcase(path)
        if key in seen:
            warnings.append("Duplicate input path ignored: %s" % path)
            if note and not seen[key].get("note"):
                seen[key]["note"] = note
            continue

        record: dict = {"path": path, "kind": kind}
        if note:
            record["note"] = note
        seen[key] = record
        validated.append(record)

    return validated, warnings


def _prev_sources(prev: Optional[dict]) -> list[dict]:
    if not isinstance(prev, dict):
        return []
    raw = prev.get("sources")
    if not isinstance(raw, list):
        return []
    sources: list[dict] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        sid = item.get("id")
        path = item.get("path")
        kind = item.get("type")
        if isinstance(sid, str) and sid and isinstance(path, str) and path and kind in ("image", "video"):
            sources.append(item)
    return sources


def _prev_path_key(path: str, project_dir: str) -> str:
    if not os.path.isabs(path):
        path = os.path.join(project_dir, path)
    return _path_key(path)


def _assign_source_ids(inputs: list[dict], prev_sources: list[dict], project_dir: str, force: bool) -> None:
    """Mutate inputs with IDs: keep existing IDs unless force; append new ones."""
    max_index = {"image": 0, "video": 0}
    by_key: dict[str, dict] = {}
    if not force:
        for source in prev_sources:
            sid = source.get("id")
            kind = source.get("type")
            path = source.get("path")
            if isinstance(sid, str):
                match = _ID_RE.match(sid)
                if match and match.group(1) == kind:
                    max_index[kind] = max(max_index[kind], int(match.group(2)))
            if isinstance(sid, str) and sid and isinstance(path, str) and path and kind in ("image", "video"):
                by_key.setdefault(_prev_path_key(path, project_dir), source)

    used: set[str] = set()
    for record in inputs:
        if not force:
            previous = by_key.get(_path_key(record["path"]))
            if previous is not None and previous.get("type") == record["kind"]:
                old_id = previous.get("id")
                if isinstance(old_id, str) and old_id and old_id not in used:
                    record["id"] = old_id
                    used.add(old_id)
                    continue

        kind = record["kind"]
        number = max_index[kind] + 1
        while True:
            candidate = "%s-%02d" % (kind, number)
            if candidate not in used:
                break
            number += 1
        max_index[kind] = number
        used.add(candidate)
        record["id"] = candidate


# ---------------------------------------------------------------------------
# Image probing, dHash, closeup geometry
# ---------------------------------------------------------------------------


def _dhash_image(image: "Image.Image") -> int:
    """64-bit difference hash: grayscale 9x8, one bit per horizontal neighbour pair."""
    gray = image.convert("L").resize((9, 8), _LANCZOS)
    pixels = list(gray.tobytes())
    digest = 0
    for row in range(8):
        base = row * 9
        for column in range(8):
            digest = (digest << 1) | (1 if pixels[base + column] > pixels[base + column + 1] else 0)
    return digest


def _probe_image(path: str, high_res_min_edge: int) -> dict:
    try:
        with Image.open(path) as image:
            image.load()
            width, height = image.size
            digest = _dhash_image(image)
    except Exception as exc:
        raise MediaError("Cannot read image %s: %s" % (path, exc)) from exc
    if width <= 0 or height <= 0:
        raise MediaError("Cannot read image %s: invalid dimensions %sx%s" % (path, width, height))
    return {
        "width": int(width),
        "height": int(height),
        "pixels": int(width) * int(height),
        "highResolution": bool(max(width, height) >= high_res_min_edge),
        "dhash": digest,
    }


def _quadrant_boxes(width: int, height: int) -> list[list[int]]:
    """Four overlapping quadrants (about 10 percent overlap) in TL, TR, BL, BR order."""
    def split(size: int) -> tuple[int, int]:
        overlap = max(1, int(round(size * 0.10)))
        center = size // 2
        start = max(0, center - overlap // 2)
        end = min(size, start + overlap)
        if end - start < overlap:
            start = max(0, end - overlap)
        if end <= start:
            end = min(size, start + 1)
        return start, end

    x_start, x_end = split(width)
    y_start, y_end = split(height)
    return [
        [0, 0, x_end, y_end],
        [x_start, 0, width, y_end],
        [0, y_start, x_end, height],
        [x_start, y_start, width, height],
    ]


def _duplicate_groups(digests: list[tuple[str, int]]) -> list[list[str]]:
    """Connected components where dHash Hamming distance is at most the threshold."""
    count = len(digests)
    parent = list(range(count))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(left: int, right: int) -> None:
        root_left = find(left)
        root_right = find(right)
        if root_left != root_right:
            parent[root_right] = root_left

    for left in range(count):
        for right in range(left + 1, count):
            if (digests[left][1] ^ digests[right][1]).bit_count() <= DUPLICATE_HAMMING_THRESHOLD:
                union(left, right)

    groups_by_root: dict[int, list[str]] = {}
    for index, (sid, _digest) in enumerate(digests):
        groups_by_root.setdefault(find(index), []).append(sid)

    def id_key(sid: str) -> tuple[int, str]:
        match = _ID_RE.match(sid)
        return (int(match.group(2)), sid) if match else (10 ** 9, sid)

    ordered: list[list[str]] = []
    for group in groups_by_root.values():
        if len(group) >= 2:
            ordered.append(sorted(group, key=id_key))
    ordered.sort(key=lambda group: id_key(group[0]))
    return ordered


# ---------------------------------------------------------------------------
# Video probing and frame extraction (OpenCV)
# ---------------------------------------------------------------------------


def _import_cv2():
    try:
        import cv2  # type: ignore
    except ImportError as exc:  # pragma: no cover - environment dependent
        raise MediaError("OpenCV (cv2) is required to read video inputs: %s" % exc) from exc
    return cv2


def _positive_float(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number) or number <= 0:
        return None
    return number


def _which_executable(name: str) -> Optional[str]:
    found = shutil.which(name)
    if found and os.path.isfile(found):
        return _norm_abs(found)
    return None


def _resolve_media_tool(explicit: Optional[str], env_names: tuple[str, ...], executable: str, label: str) -> Optional[str]:
    if explicit:
        if not os.path.isfile(explicit):
            raise MediaError("%s executable not found: %s" % (label, explicit))
        return _norm_abs(explicit)
    for env_name in env_names:
        value = os.environ.get(env_name)
        if not value:
            continue
        if not os.path.isfile(value):
            raise MediaError("%s is set but does not point to a file: %s" % (env_name, value))
        return _norm_abs(value)
    return _which_executable(executable)


def _select_video_backend(requested: str, ffmpeg_arg: Optional[str], ffprobe_arg: Optional[str]) -> dict:
    """Choose the video decoder for this run: ffmpeg preferred, OpenCV fallback."""
    if requested not in ("auto", "ffmpeg", "opencv"):
        raise MediaError("--video-backend must be one of auto, ffmpeg, opencv; got %r" % requested)
    if requested == "opencv":
        _import_cv2()
        return {"name": "opencv"}
    ffmpeg = _resolve_media_tool(ffmpeg_arg, ("FFMPEG_PATH", "BLENDER_ANYTHING_FFMPEG"), "ffmpeg", "ffmpeg")
    ffprobe = _resolve_media_tool(ffprobe_arg, ("FFPROBE_PATH", "BLENDER_ANYTHING_FFPROBE"), "ffprobe", "ffprobe")
    if ffmpeg:
        return {"name": "ffmpeg", "ffmpeg": ffmpeg, "ffprobe": ffprobe}
    if requested == "ffmpeg":
        raise MediaError("video backend 'ffmpeg' requested but no ffmpeg executable was found. Set --ffmpeg / FFMPEG_PATH, or use --video-backend auto.")
    _import_cv2()
    return {"name": "opencv"}


def _parse_rate(value: Any) -> Optional[float]:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or text in ("0/0", "0/1", "N/A"):
        return None
    try:
        if "/" in text:
            numerator, denominator = text.split("/", 1)
            num = float(numerator)
            den = float(denominator)
            if den <= 0:
                return None
            rate = num / den
        else:
            rate = float(text)
    except (TypeError, ValueError, ZeroDivisionError):
        return None
    if not math.isfinite(rate) or rate <= 0:
        return None
    return rate


def _ffprobe_rotation(stream: dict) -> int:
    for side_data in stream.get("side_data_list") or []:
        if isinstance(side_data, dict) and side_data.get("rotation") is not None:
            try:
                return int(round(float(side_data["rotation"])))
            except (TypeError, ValueError):
                pass
    tags = stream.get("tags") or {}
    value = tags.get("rotate") if isinstance(tags, dict) else None
    try:
        return int(round(float(value))) if value is not None else 0
    except (TypeError, ValueError):
        return 0


def _run_probe_command(command: list[str], path: str) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise MediaError("Cannot decode video: %s (%s)" % (path, exc)) from exc


def _decode_text(data: Any) -> str:
    if isinstance(data, bytes):
        return data.decode("utf-8", "replace")
    return str(data or "")


def _probe_video_ffprobe(ffprobe: str, path: str, max_video_frames: int, sample_fps: float = 1.0) -> dict:
    command = [ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path]
    completed = _run_probe_command(command, path)
    stderr = _decode_text(completed.stderr).strip()
    if completed.returncode != 0:
        detail = stderr.splitlines()[-1] if stderr else "ffprobe exit code %d" % completed.returncode
        raise MediaError("Cannot decode video: %s (%s)" % (path, detail))
    try:
        data = json.loads(_decode_text(completed.stdout))
    except (TypeError, ValueError) as exc:
        raise MediaError("Cannot decode video: %s (ffprobe returned invalid JSON)" % path) from exc
    streams = data.get("streams") if isinstance(data, dict) else None
    streams = [item for item in (streams or []) if isinstance(item, dict) and item.get("codec_type") == "video"]
    stream = next((item for item in streams if not (item.get("disposition") or {}).get("attached_pic")), None)
    if stream is None:
        raise MediaError("Cannot decode video: %s (no video stream found)" % path)
    try:
        width = int(stream.get("width"))
        height = int(stream.get("height"))
    except (TypeError, ValueError):
        raise MediaError("Cannot decode video: %s (ffprobe reported no dimensions)" % path)
    rotation = _ffprobe_rotation(stream)
    if abs(rotation) % 180 == 90:
        width, height = height, width
    fmt = data.get("format") if isinstance(data.get("format"), dict) else {}
    fmt_tags = fmt.get("tags") if isinstance(fmt.get("tags"), dict) else {}
    stream_tags = stream.get("tags") if isinstance(stream.get("tags"), dict) else {}
    fps_raw = _parse_rate(stream.get("avg_frame_rate")) or _parse_rate(stream.get("r_frame_rate"))
    fps_assumed = fps_raw is None
    fps = round(float(fps_raw), 3) if fps_raw is not None else FALLBACK_VIDEO_FPS
    # Prefer the video stream's own duration: container duration can be extended by a longer audio track.
    stream_duration = _positive_float(stream.get("duration"))
    container_duration = _positive_float(fmt.get("duration"))
    duration_raw = stream_duration or container_duration
    color_transfer = _text_or_none(stream.get("color_transfer"))
    pixel_format = _text_or_none(stream.get("pix_fmt"))
    creation_time = _text_or_none(fmt_tags.get("creation_time") or stream_tags.get("creation_time"))
    count_raw = _positive_float(stream.get("nb_frames"))
    count_estimated = False
    if count_raw is not None:
        count = int(round(count_raw))
    elif duration_raw is not None:
        count = max(1, int(round(duration_raw * fps)))
        count_estimated = True
    else:
        raise MediaError("Cannot decode video: %s (ffprobe reported no duration or frame count)" % path)
    if duration_raw is None:
        duration_raw = count / fps
    duration = round(float(duration_raw), 3)
    if duration <= 0 or width <= 0 or height <= 0 or count <= 0:
        raise MediaError("Cannot decode video: %s (invalid video metadata)" % path)
    frame_total = min(max_video_frames, max(1, int(math.ceil(duration * sample_fps))))
    hdr = color_transfer in ("smpte2084", "arib-std-b67") or _pixel_format_is_high_bit_depth(pixel_format)
    return {
        "width": int(width),
        "height": int(height),
        "fps": float(fps),
        "durationSeconds": float(duration),
        "frameCount": int(count),
        "nFrames": int(frame_total),
        "fpsAssumed": fps_assumed,
        "countEstimated": count_estimated,
        "videoBackend": "ffmpeg",
        "metadataProbe": "ffprobe",
        "rotation": int(rotation) if rotation else None,
        "creationTime": creation_time,
        "colorTransfer": color_transfer,
        "colorPrimaries": _text_or_none(stream.get("color_primaries")),
        "colorSpace": _text_or_none(stream.get("color_space")),
        "pixelFormat": pixel_format,
        "containerDurationSeconds": round(float(container_duration), 3) if container_duration is not None else None,
        "hdr": bool(hdr),
    }


def _probe_video_ffmpeg_metadata(ffmpeg: str, path: str, max_video_frames: int, sample_fps: float = 1.0) -> dict:
    """Metadata fallback when ffprobe is not installed; ffmpeg's -i banner has duration, size and fps."""
    command = [ffmpeg, "-hide_banner", "-i", path]
    completed = _run_probe_command(command, path)
    text = _decode_text(completed.stderr) + "\n" + _decode_text(completed.stdout)
    duration_match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", text)
    video_lines = [
        line for line in text.splitlines()
        if "Video:" in line and "(attached pic)" not in line.lower()
    ]
    if not duration_match or not video_lines:
        detail = text.strip().splitlines()[-1] if text.strip() else "ffmpeg exit code %d" % completed.returncode
        raise MediaError("Cannot decode video: %s (%s)" % (path, detail))
    duration = int(duration_match.group(1)) * 3600 + int(duration_match.group(2)) * 60 + float(duration_match.group(3))
    video_line = video_lines[0]
    size_match = re.search(r"(?<![0-9A-Fa-f])(\d{2,5})x(\d{2,5})(?![0-9A-Fa-f])", video_line)
    if not size_match:
        raise MediaError("Cannot decode video: %s (ffmpeg did not report frame dimensions)" % path)
    width, height = int(size_match.group(1)), int(size_match.group(2))
    rotation_match = re.search(r"rotation of\s+(-?\d+(?:\.\d+)?)\s+degrees", text)
    rotation = int(round(float(rotation_match.group(1)))) if rotation_match else 0
    if abs(rotation) % 180 == 90:
        width, height = height, width
    fps_match = re.search(r"(\d+(?:\.\d+)?)\s*fps\b", video_line) or re.search(r"(\d+(?:\.\d+)?)\s*tbr\b", video_line)
    fps_raw = _positive_float(fps_match.group(1)) if fps_match else None
    fps_assumed = fps_raw is None
    fps = round(float(fps_raw), 3) if fps_raw is not None else FALLBACK_VIDEO_FPS
    if duration <= 0 or width <= 0 or height <= 0:
        raise MediaError("Cannot decode video: %s (invalid video metadata)" % path)
    pixel_match = re.search(r"\b(yuv[0-9a-z]+|gbr[0-9a-z]+|gray[0-9a-z]*)\b", video_line)
    pixel_format = pixel_match.group(1) if pixel_match else None
    creation_match = re.search(r"creation_time\s*:\s*(\S+)", text)
    creation_time = creation_match.group(1) if creation_match else None
    count = max(1, int(round(duration * fps)))
    frame_total = min(max_video_frames, max(1, int(math.ceil(duration * sample_fps))))
    return {
        "width": int(width),
        "height": int(height),
        "fps": float(fps),
        "durationSeconds": float(round(duration, 3)),
        "frameCount": int(count),
        "nFrames": int(frame_total),
        "fpsAssumed": fps_assumed,
        "countEstimated": True,
        "videoBackend": "ffmpeg",
        "metadataProbe": "ffmpeg",
        "rotation": int(rotation) if rotation else None,
        "creationTime": creation_time,
        "colorTransfer": None,
        "colorPrimaries": None,
        "colorSpace": None,
        "pixelFormat": pixel_format,
        "containerDurationSeconds": float(round(duration, 3)),
        "hdr": _pixel_format_is_high_bit_depth(pixel_format),
    }


def _probe_video_ffmpeg(backend: dict, path: str, max_video_frames: int, sample_fps: float = 1.0) -> dict:
    if backend.get("ffprobe"):
        try:
            return _probe_video_ffprobe(backend["ffprobe"], path, max_video_frames, sample_fps)
        except MediaError as ffprobe_error:
            try:
                return _probe_video_ffmpeg_metadata(backend["ffmpeg"], path, max_video_frames, sample_fps)
            except MediaError:
                raise ffprobe_error
    return _probe_video_ffmpeg_metadata(backend["ffmpeg"], path, max_video_frames, sample_fps)


def _extract_ffmpeg(ffmpeg: str, path: str, targets: list[float], fps: float = FALLBACK_VIDEO_FPS) -> Optional[list[tuple]]:
    try:
        frame_interval = 1.0 / max(float(fps), 0.001)
        with tempfile.TemporaryDirectory(prefix="ba-ffmpeg-") as temp_dir:
            results: list[tuple] = []
            for index, target in enumerate(targets, 1):
                output = os.path.join(temp_dir, "frame-%02d.jpg" % index)
                # A target right at the container end can have no frame (for example when a
                # longer audio track extends the container duration). Step back by at most
                # two source frames before failing; the recorded time is the time actually used.
                candidates = [float(target)]
                for step in (1, 2):
                    candidate = max(0.0, float(target) - step * frame_interval)
                    if candidate not in candidates:
                        candidates.append(candidate)
                used_time = None
                last_detail = "unknown error"
                for candidate in candidates:
                    try:
                        if os.path.exists(output):
                            os.remove(output)
                    except OSError:
                        pass
                    command = [
                        ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                        "-ss", "%.3f" % candidate, "-i", path,
                        "-frames:v", "1", "-q:v", "2", output,
                    ]
                    completed = _run_probe_command(command, path)
                    stderr_text = _decode_text(completed.stderr).strip()
                    if completed.returncode == 0 and os.path.isfile(output) and os.path.getsize(output) > 0:
                        used_time = candidate
                        break
                    last_detail = stderr_text.splitlines()[-1] if stderr_text else "ffmpeg exit code %d" % completed.returncode
                if used_time is None:
                    raise MediaError("Cannot decode video: %s (ffmpeg failed at %.2fs: %s)" % (path, float(target), last_detail))
                with Image.open(output) as image:
                    image.load()
                    frame_width, frame_height = image.size
                with open(output, "rb") as handle:
                    encoded = handle.read()
                if not encoded or frame_width <= 0 or frame_height <= 0:
                    raise MediaError("Cannot decode video: %s (ffmpeg wrote no usable frame at %.2fs)" % (path, float(used_time)))
                results.append((float(used_time), int(frame_width), int(frame_height), encoded))
            return results
    except MediaError:
        raise
    except Exception as exc:
        raise MediaError("Cannot decode video: %s (%s)" % (path, exc)) from exc




def _text_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _pixel_format_is_high_bit_depth(pixel_format: Optional[str]) -> bool:
    if not pixel_format:
        return False
    return bool(re.search(r"(?:^|[^0-9])(?:10|12|16)(?:le|be)?(?:$|[^0-9])", pixel_format))


def _count_video_frames(cv2: Any, path: str) -> int:
    cap = cv2.VideoCapture(path)
    count = 0
    try:
        if not cap.isOpened():
            raise MediaError("Cannot decode video: %s" % path)
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            count += 1
    finally:
        cap.release()
    return count


def _probe_video_opencv(path: str, max_video_frames: int, sample_fps: float = 1.0) -> dict:
    cv2 = _import_cv2()
    try:
        cap = cv2.VideoCapture(path)
        try:
            if not cap.isOpened():
                raise MediaError("Cannot decode video: %s" % path)
            fps_raw = _positive_float(cap.get(cv2.CAP_PROP_FPS))
            count_raw = _positive_float(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            ok, frame = cap.read()
        finally:
            cap.release()

        if not ok or frame is None:
            raise MediaError("Cannot decode video: %s" % path)

        if getattr(frame, "ndim", 2) == 2:
            height, width = int(frame.shape[0]), int(frame.shape[1])
        else:
            height, width = int(frame.shape[0]), int(frame.shape[1])

        fps_assumed = False
        if fps_raw is None:
            fps = FALLBACK_VIDEO_FPS
            fps_assumed = True
        else:
            fps = round(float(fps_raw), 3)
            if fps <= 0:
                fps = FALLBACK_VIDEO_FPS
                fps_assumed = True

        count_estimated = False
        if count_raw is None:
            count = _count_video_frames(cv2, path)
            count_estimated = True
        else:
            count = int(round(count_raw))
            if count <= 0:
                count = _count_video_frames(cv2, path)
                count_estimated = True
        if count <= 0:
            raise MediaError("Cannot decode video: %s" % path)

        duration = round(count / fps, 3)
        if duration <= 0:
            duration = round(1.0 / fps, 3)
        frame_total = min(max_video_frames, max(1, int(math.ceil(duration * sample_fps))))
        return {
            "width": width,
            "height": height,
            "fps": float(fps),
            "durationSeconds": float(duration),
            "frameCount": int(count),
            "nFrames": int(frame_total),
            "fpsAssumed": fps_assumed,
            "countEstimated": count_estimated,
            "videoBackend": "opencv",
            "metadataProbe": "opencv",
        }
    except MediaError:
        raise
    except Exception as exc:
        raise MediaError("Cannot decode video: %s (%s)" % (path, exc)) from exc


def _probe_video(path: str, max_video_frames: int, backend: dict, sample_fps: float = 1.0) -> dict:
    if backend.get("name") == "ffmpeg":
        return _probe_video_ffmpeg(backend, path, max_video_frames, sample_fps)
    return _probe_video_opencv(path, max_video_frames, sample_fps)


def _jpeg_encode(cv2: Any, frame: Any) -> Optional[bytes]:
    try:
        ok, buffer = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    except Exception:
        return None
    if not ok or buffer is None:
        return None
    return buffer.tobytes()


def _extract_by_seek(cv2: Any, path: str, targets: list[float]) -> Optional[list[tuple]]:
    cap = cv2.VideoCapture(path)
    try:
        if not cap.isOpened():
            return None
        results: list[tuple] = []
        for target in targets:
            cap.set(cv2.CAP_PROP_POS_MSEC, float(target) * 1000.0)
            ok, frame = cap.read()
            if not ok or frame is None:
                return None
            encoded = _jpeg_encode(cv2, frame)
            if encoded is None:
                return None
            height, width = int(frame.shape[0]), int(frame.shape[1])
            results.append((float(target), width, height, encoded))
        return results
    finally:
        cap.release()


def _extract_sequential(cv2: Any, path: str, targets: list[float]) -> Optional[list[tuple]]:
    count = _count_video_frames(cv2, path)
    if count <= 0:
        return None
    total = len(targets)
    indices = [min(count - 1, int(math.floor(count * (index + 0.5) / total))) for index in range(total)]
    wanted: dict[int, list[int]] = {}
    for index, frame_index in enumerate(indices):
        wanted.setdefault(frame_index, []).append(index)

    results: list[Optional[tuple]] = [None] * total
    cap = cv2.VideoCapture(path)
    index = 0
    try:
        if not cap.isOpened():
            return None
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            if index in wanted:
                encoded = _jpeg_encode(cv2, frame)
                if encoded is None:
                    return None
                height, width = int(frame.shape[0]), int(frame.shape[1])
                for slot in wanted[index]:
                    results[slot] = (float(targets[slot]), width, height, encoded)
            index += 1
    finally:
        cap.release()

    if index <= 0 or any(item is None for item in results):
        return None
    return [item for item in results if item is not None]


def _extract_video_frames(path: str, duration: float, n: int, fps: float, backend: Optional[dict] = None) -> list[tuple]:
    if n <= 0:
        raise MediaError("Cannot decode video: %s (no frames requested)" % path)
    targets = [(index + 0.5) * duration / n for index in range(n)]
    # Keep the last sample inside the video stream's own range (container duration can be inflated by audio).
    safe_limit = max(0.0, float(duration) - 0.5 / max(float(fps), 0.001))
    targets = [min(max(0.0, target), safe_limit) for target in targets]
    try:
        if backend and backend.get("name") == "ffmpeg":
            frames = _extract_ffmpeg(backend["ffmpeg"], path, targets, fps)
        else:
            cv2 = _import_cv2()
            frames = _extract_by_seek(cv2, path, targets)
            if frames is None:
                frames = _extract_sequential(cv2, path, targets)
    except MediaError:
        raise
    except Exception as exc:
        raise MediaError("Cannot decode video: %s (%s)" % (path, exc)) from exc
    if frames is None or len(frames) != n:
        raise MediaError("Cannot decode video: %s" % path)
    return frames


# ---------------------------------------------------------------------------
# Contact sheets
# ---------------------------------------------------------------------------


def _load_font(size: int, bold: bool = False):
    key = (bold, size)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    candidates = _FONT_BOLD_CANDIDATES if bold else _FONT_REGULAR_CANDIDATES
    font = None
    for candidate in candidates:
        if os.path.isfile(candidate):
            try:
                font = ImageFont.truetype(candidate, size)
                break
            except OSError:
                font = None
    if font is None and bold:
        for candidate in _FONT_REGULAR_CANDIDATES:
            if os.path.isfile(candidate):
                try:
                    font = ImageFont.truetype(candidate, size)
                    break
                except OSError:
                    font = None
    if font is None:
        try:
            font = ImageFont.load_default(size=size)
        except TypeError:  # pragma: no cover - old Pillow
            font = ImageFont.load_default()
    _FONT_CACHE[key] = font
    return font


def _fit_text(draw: "ImageDraw.ImageDraw", text: str, font: Any, max_width: int) -> str:
    """Return text (possibly ellipsized) that fits max_width pixels."""
    text = str(text)
    if draw.textlength(text, font=font) <= max_width:
        return text
    suffix = "..."
    if draw.textlength(suffix, font=font) > max_width:
        return ""
    low, high = 0, len(text)
    while low < high:
        middle = (low + high + 1) // 2
        candidate = text[:middle].rstrip() + suffix
        if draw.textlength(candidate, font=font) <= max_width:
            low = middle
        else:
            high = middle - 1
    return text[:low].rstrip() + suffix


def _make_contact_sheet(cells: list[dict], out_path: str) -> None:
    """Write a dark contact sheet with labeled cells (4 columns max, width <= 1600)."""
    if not cells:
        raise MediaError("Cannot build an empty contact sheet: %s" % out_path)

    headline_font = _load_font(HEADLINE_FONT_SIZE, bold=True)
    meta_font = _load_font(META_FONT_SIZE, bold=False)

    total = len(cells)
    columns = min(4, total)
    while columns > 1 and 2 * SHEET_PAD + columns * CELL_WIDTH + (columns - 1) * SHEET_GAP > MAX_SHEET_WIDTH:
        columns -= 1
    rows = int(math.ceil(total / columns))
    row_height = THUMB_AREA_HEIGHT + LABEL_TOP_GAP + HEADLINE_LINE_HEIGHT + 1 + META_LINE_HEIGHT + LABEL_BOTTOM
    width = 2 * SHEET_PAD + columns * CELL_WIDTH + (columns - 1) * SHEET_GAP
    height = 2 * SHEET_PAD + rows * row_height + (rows - 1) * SHEET_GAP

    canvas = Image.new("RGB", (width, height), SHEET_BG)
    draw = ImageDraw.Draw(canvas)
    max_text_width = CELL_WIDTH - 2 * LABEL_LEFT
    thumb_width = CELL_WIDTH - 2 * THUMB_INSET
    thumb_height = THUMB_AREA_HEIGHT - 2 * THUMB_INSET

    try:
        for index, cell in enumerate(cells):
            column = index % columns
            row = index // columns
            cell_x = SHEET_PAD + column * (CELL_WIDTH + SHEET_GAP)
            cell_y = SHEET_PAD + row * (row_height + SHEET_GAP)

            draw.rectangle(
                [cell_x, cell_y, cell_x + CELL_WIDTH - 1, cell_y + row_height - 1],
                fill=CARD_BG,
                outline=CARD_BORDER,
            )

            with Image.open(cell["imagePath"]) as source:
                source.load()
                rgba = source.convert("RGBA")

            base = Image.new("RGB", rgba.size, CARD_BG)
            base.paste(rgba, mask=rgba.getchannel("A"))
            base.thumbnail((thumb_width, thumb_height), _LANCZOS)

            thumb_w, thumb_h = base.size
            paste_x = cell_x + (CELL_WIDTH - thumb_w) // 2
            paste_y = cell_y + THUMB_INSET + (thumb_height - thumb_h) // 2
            canvas.paste(base, (paste_x, paste_y))

            label_y = cell_y + THUMB_AREA_HEIGHT + LABEL_TOP_GAP
            headline = _fit_text(draw, _one_line(cell["headline"]), headline_font, max_text_width)
            meta = _fit_text(draw, _one_line(cell["meta"]), meta_font, max_text_width)
            draw.text((cell_x + LABEL_LEFT, label_y), headline, font=headline_font, fill=TEXT_COLOR)
            draw.text(
                (cell_x + LABEL_LEFT, label_y + HEADLINE_LINE_HEIGHT + 1),
                meta,
                font=meta_font,
                fill=MUTED_COLOR,
            )

        canvas.save(out_path, "JPEG", quality=92)
    except MediaError:
        raise
    except Exception as exc:
        raise MediaError("Cannot build contact sheet %s: %s" % (out_path, exc)) from exc


def _image_sheet_meta(record: dict) -> str:
    info = record["info"]
    parts = ["%d x %d" % (info["width"], info["height"]), "image"]
    if info["highResolution"]:
        parts.append("high-res")
    note = _one_line(record.get("note", ""))
    if note:
        parts.append(note)
    return " | ".join(parts)


def _frame_sheet_meta(frame: dict) -> str:
    return "t = %.2f s | %d x %d | frame" % (frame["timeSeconds"], frame["width"], frame["height"])


# ---------------------------------------------------------------------------
# EVIDENCE.md
# ---------------------------------------------------------------------------


def _md_cell(value: Any) -> str:
    text = "" if value is None else str(value)
    text = text.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
    return text.replace("|", "\\|")


def _build_evidence(doc: dict) -> str:
    title = _one_line(doc.get("title", "")) or "Untitled"
    project_dir = doc["projectDir"]
    derived = doc["derived"]
    lines: list[str] = []

    lines.append("# Evidence: %s" % title)
    lines.append("")
    lines.append("Generated: %s" % doc["updatedAt"])
    lines.append("")
    lines.append("Manifest: references/reference.json")
    lines.append("")
    example_ids: list[str] = []
    for source in doc.get("sources", []):
        if source.get("id"):
            example_ids.append(str(source["id"]))
            break
    for frame in derived.get("frames", []):
        if frame.get("id"):
            example_ids.append(str(frame["id"]))
            break
    for closeup in derived.get("closeups", []):
        if closeup.get("id"):
            example_ids.append(str(closeup["id"]))
            break
    example_text = " (for example " + ", ".join(example_ids[:3]) + ")" if example_ids else ""
    lines.append(
        "Paths in this document are relative to the project directory and use forward slashes. "
        "IDs in this document are the evidence references used by the plan; cite them exactly%s and do not invent IDs."
        % example_text
    )
    lines.append("")

    lines.append("## Sources")
    lines.append("")
    if doc["sources"]:
        lines.append("| ID | Kind | Size | Duration | Path | Note |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for source in doc["sources"]:
            size = "%s x %s" % (source.get("width", "?"), source.get("height", "?"))
            if source.get("type") == "video":
                duration = "%.2f s" % float(source.get("durationSeconds", 0.0))
            else:
                duration = "-"
            path = _posix_rel(source["path"], project_dir)
            lines.append(
                "| %s | %s | %s | %s | %s | %s |"
                % (
                    _md_cell(source.get("id", "")),
                    _md_cell(source.get("type", "")),
                    _md_cell(size),
                    _md_cell(duration),
                    _md_cell(path),
                    _md_cell(source.get("note", "")),
                )
            )
    else:
        lines.append("None.")
    decoder_pairs = [
        "%s: %s" % (source.get("id"), source.get("videoBackend"))
        for source in doc.get("sources", [])
        if source.get("type") == "video" and source.get("videoBackend")
    ]
    if decoder_pairs:
        lines.append("")
        lines.append("Video decoder: " + "; ".join(decoder_pairs) + ".")
    lines.append("")

    lines.append("## Derived evidence")
    lines.append("")
    lines.append("### Contact sheets")
    lines.append("")
    overview = derived.get("imageOverview")
    video_sheets = derived.get("videoSheets") or []
    if overview or video_sheets:
        lines.append("| Sheet | Path |")
        lines.append("| --- | --- |")
        if overview:
            lines.append("| Images overview | %s |" % _md_cell(overview))
        for sheet in video_sheets:
            lines.append("| %s keyframes | %s |" % (_md_cell(sheet.get("videoId", "")), _md_cell(sheet.get("path", ""))))
    else:
        lines.append("None.")
    lines.append("")

    lines.append("### Frames")
    lines.append("")
    frames = derived.get("frames") or []
    if frames:
        lines.append("| Frame ID | Video | Time (s) | Size | Path |")
        lines.append("| --- | --- | --- | --- | --- |")
        for frame in frames:
            lines.append(
                "| %s | %s | %.3f | %s x %s | %s |"
                % (
                    _md_cell(frame.get("id", "")),
                    _md_cell(frame.get("videoId", "")),
                    float(frame.get("timeSeconds", 0.0)),
                    frame.get("width", "?"),
                    frame.get("height", "?"),
                    _md_cell(frame.get("path", "")),
                )
            )
    else:
        lines.append("None.")
    lines.append("")

    lines.append("### Closeups")
    lines.append("")
    closeups = derived.get("closeups") or []
    if closeups:
        lines.append("| Closeup ID | Source | Box (x0,y0,x1,y1) | Path |")
        lines.append("| --- | --- | --- | --- |")
        for closeup in closeups:
            box = closeup.get("box") or []
            box_text = ",".join(str(value) for value in box)
            lines.append(
                "| %s | %s | %s | %s |"
                % (
                    _md_cell(closeup.get("id", "")),
                    _md_cell(closeup.get("sourceId", "")),
                    _md_cell(box_text),
                    _md_cell(closeup.get("path", "")),
                )
            )
    else:
        lines.append("None.")
    lines.append("")

    lines.append("## Duplicates")
    lines.append("")
    duplicates = doc.get("duplicates") or []
    if duplicates:
        for group in duplicates:
            lines.append("- " + ", ".join(_md_cell(item) for item in group))
    else:
        lines.append("None detected.")
    lines.append("")

    lines.append("## Warnings")
    lines.append("")
    warnings = doc.get("warnings") or []
    if warnings:
        for warning in warnings:
            lines.append("- " + _md_cell(warning))
    else:
        lines.append("No warnings.")
    lines.append("")

    lines.append("## Reminder")
    lines.append("")
    lines.append(
        "Use the source IDs, frame IDs, closeup IDs and contact-sheet paths listed above as the evidence references "
        "used by the plan. Do not invent evidence IDs."
    )
    lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Ingest
# ---------------------------------------------------------------------------


def _public_input(record: dict) -> dict:
    item = {"path": record["path"]}
    if record.get("note"):
        item["note"] = record["note"]
    return item


def _derived_relpaths(derived: Any) -> list[str]:
    paths: list[str] = []
    if not isinstance(derived, dict):
        return paths
    overview = derived.get("imageOverview")
    if isinstance(overview, str) and overview:
        paths.append(overview)
    for key in ("videoSheets", "frames", "closeups"):
        items = derived.get(key)
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict):
                    value = item.get("path")
                    if isinstance(value, str) and value:
                        paths.append(value)
    return paths


def _resolve_project_rel(project_dir: str, relative: str) -> str:
    return _norm_abs(os.path.join(project_dir, relative.replace("/", os.sep).replace("\\", os.sep)))


def _cleanup_stale_derived(project_dir: str, refs_dir: str, old_rels: list[str], new_rels: list[str]) -> None:
    new_keys = {os.path.normcase(_resolve_project_rel(project_dir, rel)) for rel in new_rels}
    refs_key = os.path.normcase(_norm_abs(refs_dir))
    for rel in old_rels:
        target = _resolve_project_rel(project_dir, rel)
        if os.path.normcase(target) in new_keys:
            continue
        if not _is_within(target, refs_dir):
            continue
        if os.path.isfile(target):
            try:
                os.remove(target)
            except OSError:
                continue
        parent = os.path.dirname(target)
        while _is_within(parent, refs_dir) and os.path.normcase(_norm_abs(parent)) != refs_key:
            try:
                os.rmdir(parent)
            except OSError:
                break
            parent = os.path.dirname(parent)


def _staging_file(staging_dir: str, relative: str) -> str:
    target = os.path.join(staging_dir, *relative.split("/"))
    os.makedirs(os.path.dirname(target), exist_ok=True)
    return target


def run_ingest(args: argparse.Namespace) -> dict:
    if args.max_video_frames < 1:
        raise MediaError("--max-video-frames must be at least 1.")
    if not math.isfinite(args.video_sample_fps) or args.video_sample_fps < 0.1 or args.video_sample_fps > 30:
        raise MediaError("--video-sample-fps must be a finite number between 0.1 and 30.")
    if args.high_res_min_edge < 1:
        raise MediaError("--high-res-min-edge must be at least 1.")
    if args.video_backend not in ("auto", "ffmpeg", "opencv"):
        raise MediaError("--video-backend must be one of auto, ffmpeg, opencv; got %r" % args.video_backend)
    raw_project_dir = args.project_dir
    if not isinstance(raw_project_dir, str) or not raw_project_dir.strip():
        raise MediaError("--project-dir must be a non-empty directory path.")
    project_dir = _norm_abs(raw_project_dir)
    if os.path.exists(project_dir) and not os.path.isdir(project_dir):
        raise MediaError("Project path is not a directory: %s" % project_dir)

    refs_dir = os.path.join(project_dir, "references")
    manifest_path = os.path.join(refs_dir, "reference.json")
    evidence_path = os.path.join(refs_dir, "EVIDENCE.md")

    prev, prev_warning = _load_prev_manifest(manifest_path)
    warnings: list[str] = []
    if prev_warning:
        warnings.append(prev_warning)

    entries = _read_input_entries(args.inputs_json, prev, prev_warning)
    inputs, validation_warnings = _validate_inputs(entries)
    warnings.extend(validation_warnings)
    _assign_source_ids(inputs, _prev_sources(prev), project_dir, force=bool(args.force))

    now = _now_iso()
    previous_created = prev.get("createdAt") if isinstance(prev, dict) else None
    created_at = previous_created if isinstance(previous_created, str) and previous_created else now
    previous_title = prev.get("title") if isinstance(prev, dict) else None
    if args.title is not None and args.title != "":
        title = args.title
    elif isinstance(previous_title, str) and previous_title != "":
        title = previous_title
    else:
        title = os.path.basename(os.path.normpath(project_dir)) or "project"

    has_video = any(record["kind"] == "video" for record in inputs)
    video_backend = _select_video_backend(args.video_backend, args.ffmpeg, args.ffprobe) if has_video else None

    for record in inputs:
        if record["kind"] == "image":
            record["info"] = _probe_image(record["path"], args.high_res_min_edge)
        else:
            record["backend_used"] = video_backend
            try:
                record["info"] = _probe_video(record["path"], args.max_video_frames, video_backend, args.video_sample_fps)
            except MediaError as exc:
                if args.video_backend != "auto" or video_backend.get("name") != "ffmpeg":
                    raise
                # auto means ffmpeg is a preference, not a hard requirement: retry this file with OpenCV.
                try:
                    info = _probe_video_opencv(record["path"], args.max_video_frames, args.video_sample_fps)
                except MediaError:
                    raise exc
                info["videoBackend"] = "opencv"
                info["metadataProbe"] = "opencv"
                info["fallbackFrom"] = "ffmpeg"
                record["info"] = info
                record["backend_used"] = {"name": "opencv"}
                warnings.append("%s: ffmpeg probe failed (%s); fell back to OpenCV." % (record["id"], str(exc)[:240]))

    sources: list[dict] = []
    image_digests: list[tuple[str, int]] = []
    for record in inputs:
        info = record["info"]
        if record["kind"] == "image":
            source = {
                "id": record["id"],
                "type": "image",
                "path": record["path"],
                "name": os.path.basename(record["path"]),
                "width": info["width"],
                "height": info["height"],
                "pixels": info["pixels"],
                "highResolution": info["highResolution"],
            }
            if record.get("note"):
                source["note"] = record["note"]
            sources.append(source)
            image_digests.append((record["id"], info["dhash"]))
            long_edge = max(info["width"], info["height"])
            if long_edge < LOW_RES_WARN_EDGE:
                warnings.append("%s: low resolution (long edge %d px < %d px)." % (record["id"], long_edge, LOW_RES_WARN_EDGE))
        else:
            source = {
                "id": record["id"],
                "type": "video",
                "path": record["path"],
                "name": os.path.basename(record["path"]),
                "width": info["width"],
                "height": info["height"],
                "fps": info["fps"],
                "durationSeconds": info["durationSeconds"],
                "frameCount": info["frameCount"],
                "videoBackend": info.get("videoBackend", "opencv"),
            }
            for meta_key in ("rotation", "creationTime", "colorTransfer", "colorPrimaries", "colorSpace", "pixelFormat", "containerDurationSeconds", "fallbackFrom"):
                if info.get(meta_key) is not None:
                    source[meta_key] = info[meta_key]
            if record.get("note"):
                source["note"] = record["note"]
            sources.append(source)
            if info["durationSeconds"] < SHORT_VIDEO_WARN_SECONDS:
                warnings.append("%s: video is shorter than 1 s (%.2f s)." % (record["id"], info["durationSeconds"]))
            if info["fpsAssumed"]:
                warnings.append(
                    "%s: fps is unknown; assumed %.0f fps to estimate duration and frame times." % (record["id"], FALLBACK_VIDEO_FPS)
                )
            if info["countEstimated"]:
                if info.get("metadataProbe") == "ffmpeg":
                    warnings.append("%s: frame count was estimated as %d from duration and fps (ffprobe unavailable)." % (record["id"], info["frameCount"]))
                else:
                    warnings.append("%s: frame count is unknown; counted %d decoded frames." % (record["id"], info["frameCount"]))
            if info.get("hdr"):
                warnings.append(
                    "%s: HDR/HLG video (colorTransfer=%s, pixelFormat=%s); extracted JPEGs are an SDR approximation and colours may be washed out or clipped."
                    % (record["id"], info.get("colorTransfer") or "unknown", info.get("pixelFormat") or "unknown"),
                )

    source_by_id = {source["id"]: source for source in sources}

    duplicates = _duplicate_groups(image_digests)
    for group in duplicates:
        warnings.append("Duplicate images (dHash Hamming distance <= 6): %s." % ", ".join(group))

    image_records = [record for record in inputs if record["kind"] == "image"]
    video_records = [record for record in inputs if record["kind"] == "video"]

    derived: dict = {"imageOverview": None, "videoSheets": [], "frames": [], "closeups": []}
    staged: dict[str, str] = {}
    staging_dir: Optional[str] = None

    try:
        try:
            os.makedirs(refs_dir, exist_ok=True)
        except OSError as exc:
            raise MediaError("Cannot create references directory %s: %s" % (refs_dir, exc)) from exc

        staging_dir = tempfile.mkdtemp(prefix=".ba-media-staging-", dir=refs_dir)

        # Detail crops for high-resolution images.
        for record in image_records:
            if not record["info"]["highResolution"]:
                continue
            boxes = _quadrant_boxes(record["info"]["width"], record["info"]["height"])
            try:
                with Image.open(record["path"]) as source:
                    source.load()
                    for index, box in enumerate(boxes, 1):
                        closeup_id = "%s-detail-%02d" % (record["id"], index)
                        relative = "closeups/%s.jpg" % closeup_id
                        target = _staging_file(staging_dir, relative)
                        crop = source.crop(tuple(box))
                        if crop.mode != "RGB":
                            crop = crop.convert("RGB")
                        crop.save(target, "JPEG", quality=92)
                        staged[relative] = target
                        derived["closeups"].append(
                            {
                                "id": closeup_id,
                                "sourceId": record["id"],
                                "path": "references/" + relative,
                                "box": list(box),
                            }
                        )
            except MediaError:
                raise
            except Exception as exc:
                raise MediaError("Cannot create closeups for %s (%s): %s" % (record["id"], record["path"], exc)) from exc

        # Image overview contact sheet.
        if image_records:
            relative = "contact-sheets/images.jpg"
            target = _staging_file(staging_dir, relative)
            cells = [
                {"headline": record["id"], "meta": _image_sheet_meta(record), "imagePath": record["path"]}
                for record in image_records
            ]
            _make_contact_sheet(cells, target)
            staged[relative] = target
            derived["imageOverview"] = "references/" + relative

        # Video keyframes and their contact sheets.
        video_cells: dict[str, list[dict]] = {}
        for record in video_records:
            info = record["info"]
            record_backend = record.get("backend_used") or {"name": info.get("videoBackend", "opencv")}
            try:
                frames = _extract_video_frames(record["path"], info["durationSeconds"], info["nFrames"], info["fps"], record_backend)
            except MediaError as exc:
                if args.video_backend != "auto" or record_backend.get("name") != "ffmpeg":
                    raise
                # ffmpeg was only preferred: retry the whole frame extraction with OpenCV.
                try:
                    frames = _extract_video_frames(record["path"], info["durationSeconds"], info["nFrames"], info["fps"], {"name": "opencv"})
                except MediaError:
                    raise exc
                info["videoBackend"] = "opencv"
                info["metadataProbe"] = "opencv"
                info["fallbackFrom"] = "ffmpeg"
                record["backend_used"] = {"name": "opencv"}
                if record["id"] in source_by_id:
                    source_by_id[record["id"]]["videoBackend"] = "opencv"
                    source_by_id[record["id"]]["fallbackFrom"] = "ffmpeg"
                warnings.append("%s: ffmpeg frame extraction failed (%s); fell back to OpenCV." % (record["id"], str(exc)[:240]))
            video_id = record["id"]
            cells: list[dict] = []
            for index, item in enumerate(frames, 1):
                time_seconds, frame_width, frame_height, encoded = item
                frame_id = "%s-frame-%02d" % (video_id, index)
                relative = "frames/%s/frame-%02d.jpg" % (video_id, index)
                target = _staging_file(staging_dir, relative)
                with open(target, "wb") as handle:
                    handle.write(encoded)
                staged[relative] = target
                frame_entry = {
                    "id": frame_id,
                    "videoId": video_id,
                    "path": "references/" + relative,
                    "timeSeconds": round(float(time_seconds), 3),
                    "width": int(frame_width),
                    "height": int(frame_height),
                }
                derived["frames"].append(frame_entry)
                cells.append({"headline": frame_id, "meta": _frame_sheet_meta(frame_entry), "imagePath": target})
            video_cells[video_id] = cells

        for record in video_records:
            video_id = record["id"]
            relative = "contact-sheets/%s.jpg" % video_id
            target = _staging_file(staging_dir, relative)
            _make_contact_sheet(video_cells[video_id], target)
            staged[relative] = target
            derived["videoSheets"].append({"videoId": video_id, "path": "references/" + relative})

        # Publish all staged derived files into references/.
        for relative, source_path in list(staged.items()):
            destination = os.path.join(refs_dir, *relative.split("/"))
            try:
                os.makedirs(os.path.dirname(destination), exist_ok=True)
                os.replace(source_path, destination)
            except OSError as exc:
                raise MediaError("Cannot write derived file references/%s: %s" % (relative, exc)) from exc
    except MediaError:
        raise
    except OSError as exc:
        raise MediaError("Cannot write derived files: %s" % exc) from exc
    finally:
        if staging_dir is not None:
            shutil.rmtree(staging_dir, ignore_errors=True)

    # Additive convenience counts consumed by src/media.js; contract fields above are unchanged.
    summary = {
        "images": len(image_records),
        "videos": len(video_records),
        "highResolutionImages": sum(1 for record in image_records if record["info"]["highResolution"]),
        "videoFrames": len(derived["frames"]),
        "closeups": len(derived["closeups"]),
        "duplicateGroups": len(duplicates),
    }
    doc = {
        "ok": True,
        "schemaVersion": SCHEMA_VERSION,
        "title": title,
        "createdAt": created_at,
        "updatedAt": now,
        "projectDir": project_dir,
        "manifestPath": MANIFEST_REL,
        "evidencePath": EVIDENCE_REL,
        "inputs": [_public_input(record) for record in inputs],
        "sources": sources,
        "derived": derived,
        "duplicates": duplicates,
        "warnings": warnings,
        "summary": summary,
    }

    evidence_text = _build_evidence(doc)
    manifest_text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    try:
        _write_text_atomic(evidence_path, evidence_text)
        _write_text_atomic(manifest_path, manifest_text)
    except OSError as exc:
        raise MediaError("Cannot write references manifest: %s" % exc) from exc

    old_rels = _derived_relpaths(prev.get("derived") if isinstance(prev, dict) else None)
    new_rels = _derived_relpaths(derived)
    try:
        _cleanup_stale_derived(project_dir, refs_dir, old_rels, new_rels)
    except OSError:
        pass

    return doc


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except MediaError as exc:
        _emit_error(str(exc))
        return 2
    except SystemExit as exc:
        code = exc.code
        if isinstance(code, int):
            return code
        return 0 if code is None else 1

    try:
        if args.command == "ingest":
            doc = run_ingest(args)
        else:
            raise MediaError("Unknown command: %s" % getattr(args, "command", ""))
    except MediaError as exc:
        _emit_error(str(exc))
        return 2
    except Exception as exc:  # last-resort structured failure
        traceback.print_exc(file=sys.stderr)
        _emit_error("Unexpected error: %s: %s" % (type(exc).__name__, exc))
        return 2

    _emit_stdout(doc)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
