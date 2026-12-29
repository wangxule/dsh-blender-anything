"""Tests for scripts/ba_camera.py (planar homography and camera pose, M6).

Run from the repository root:
    python -m unittest tests.python.test_camera_pose -v

Pure Python + NumPy only: no Blender, no SciPy, no OpenCV. All fixtures are
synthetic cameras projected onto the world plane Z=0; no files are written.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import math
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "scripts" / "ba_camera.py"
_SPEC = importlib.util.spec_from_file_location("ba_camera_under_test", SCRIPT)
assert _SPEC is not None and _SPEC.loader is not None
ba_camera = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(ba_camera)

IMG_W = 1280
IMG_H = 720

# Eight well-spread points on the Z=0 world plane.
GRID = np.array(
    [
        [-1.5, -1.0],
        [-1.5, 1.0],
        [1.5, -1.0],
        [1.5, 1.0],
        [-0.8, -0.4],
        [0.8, -0.4],
        [0.8, 0.4],
        [-0.8, 0.4],
    ],
    dtype=float,
)
# Four points in general position (no three collinear).
FOUR = np.array(
    [[-1.2, -0.8], [1.3, -0.9], [1.0, 1.1], [-0.7, 1.4]],
    dtype=float,
)
SQUARE = np.array([[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]], dtype=float)

REQUIRED_KEYS = {
    "ok",
    "method",
    "refined",
    "iterations",
    "homography",
    "pointCount",
    "reprojectionRmsPx",
    "reprojectionMaxPx",
    "residuals",
    "intrinsics",
    "pose",
    "suggestedPlanCamera",
    "warnings",
    "note",
}


def make_camera(position, look_at, focal_px, width=IMG_W, height=IMG_H, up=(0.0, 1.0, 0.0), roll_deg=0.0):
    """Build a known OpenCV camera (K, R, t) looking from position at look_at."""
    center = np.asarray(position, dtype=float)
    target = np.asarray(look_at, dtype=float)
    forward = target - center
    forward = forward / np.linalg.norm(forward)
    up_vector = np.asarray(up, dtype=float)
    up_camera = up_vector - float(up_vector @ forward) * forward
    up_camera = up_camera / np.linalg.norm(up_camera)
    down_camera = -up_camera
    right_camera = np.cross(forward, up_camera)
    rotation = np.vstack([right_camera, down_camera, forward])
    if roll_deg:
        angle = math.radians(roll_deg)
        roll = np.array(
            [
                [math.cos(angle), -math.sin(angle), 0.0],
                [math.sin(angle), math.cos(angle), 0.0],
                [0.0, 0.0, 1.0],
            ],
            dtype=float,
        )
        rotation = roll @ rotation
    translation = -rotation @ center
    intrinsic = np.array(
        [[focal_px, 0.0, width / 2.0], [0.0, focal_px, height / 2.0], [0.0, 0.0, 1.0]],
        dtype=float,
    )
    return intrinsic, rotation, translation


def project_points(camera, world_points):
    """Project plane points with an explicit camera into pixel coordinates."""
    intrinsic, rotation, translation = camera
    world = np.asarray(world_points, dtype=float)
    if world.shape[1] == 2:
        world = np.column_stack([world, np.zeros(len(world), dtype=float)])
    camera_points = (rotation @ world.T).T + translation
    homogeneous = (intrinsic @ camera_points.T).T
    return homogeneous[:, :2] / homogeneous[:, 2:3]


def camera_args(camera, world_points, **extras):
    """Return (args, image_points) for a synthetic view plus extra intrinsics."""
    world = np.asarray(world_points, dtype=float)
    image = project_points(camera, world)
    args = {"image_points": image.tolist(), "world_points": world.tolist()}
    args.update(extras)
    return args, image


def homography_reprojection(homography, world_points, image_points):
    world = np.asarray(world_points, dtype=float)
    image = np.asarray(image_points, dtype=float)
    h = np.asarray(homography, dtype=float)
    homogeneous = np.column_stack([world[:, :2], np.ones(len(world), dtype=float)])
    q = (h @ homogeneous.T).T
    predicted = q[:, :2] / q[:, 2:3]
    errors = np.hypot(predicted[:, 0] - image[:, 0], predicted[:, 1] - image[:, 1])
    rms = float(np.sqrt(np.mean(errors * errors)))
    return predicted, errors, rms, float(np.max(errors))


def pose_reprojection_rms(pose, camera, world_points, image_points):
    intrinsic = camera[0]
    rotation = np.asarray(pose["R"], dtype=float)
    translation = np.asarray(pose["t"], dtype=float)
    projected = project_points((intrinsic, rotation, translation), world_points)
    image = np.asarray(image_points, dtype=float)
    errors = np.hypot(projected[:, 0] - image[:, 0], projected[:, 1] - image[:, 1])
    return float(np.sqrt(np.mean(errors * errors)))


def assert_strict_json(testcase, result):
    """Serialise with allow_nan=False, round-trip, and reject non-finite numbers."""
    text = json.dumps(result, allow_nan=False)
    testcase.assertEqual(json.loads(text), result)

    def walk(value):
        if isinstance(value, float):
            testcase.assertTrue(math.isfinite(value), "non-finite float in result: %r" % (value,))
        elif isinstance(value, dict):
            for key, item in value.items():
                testcase.assertIsInstance(key, str)
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(result)


class CameraTestCase(unittest.TestCase):
    def assert_strict_json(self, value):
        assert_strict_json(self, value)

    def assert_pose_matches(self, pose, camera, atol=1e-5):
        _, rotation_true, translation_true = camera
        center_true = -rotation_true.T @ translation_true
        rotation = np.asarray(pose["R"], dtype=float)
        translation = np.asarray(pose["t"], dtype=float)
        self.assertEqual(pose["convention"], "opencv")
        self.assertEqual(rotation.shape, (3, 3))
        self.assertEqual(translation.shape, (3,))
        np.testing.assert_allclose(rotation.T @ rotation, np.eye(3), atol=1e-9)
        np.testing.assert_allclose(rotation @ rotation.T, np.eye(3), atol=1e-9)
        self.assertAlmostEqual(float(np.linalg.det(rotation)), 1.0, delta=1e-9)
        np.testing.assert_allclose(rotation, rotation_true, atol=atol)
        np.testing.assert_allclose(translation, translation_true, atol=atol)
        np.testing.assert_allclose(pose["cameraPositionWorld"], center_true, atol=atol)
        np.testing.assert_allclose(pose["forwardWorld"], rotation_true.T @ [0.0, 0.0, 1.0], atol=atol)
        np.testing.assert_allclose(pose["upWorld"], rotation_true.T @ [0.0, -1.0, 0.0], atol=atol)

    def assert_orthonormal_rotation(self, rotation):
        rotation = np.asarray(rotation, dtype=float)
        self.assertEqual(rotation.shape, (3, 3))
        np.testing.assert_allclose(rotation.T @ rotation, np.eye(3), atol=1e-9)
        np.testing.assert_allclose(rotation @ rotation.T, np.eye(3), atol=1e-9)
        self.assertAlmostEqual(float(np.linalg.det(rotation)), 1.0, delta=1e-9)

    def assert_residuals_match(self, result, world, image):
        _, errors, rms, max_error = homography_reprojection(
            result["homography"], world, image
        )
        self.assertEqual(result["pointCount"], len(errors))
        self.assertEqual(len(result["residuals"]), len(errors))
        self.assertEqual([item["index"] for item in result["residuals"]], list(range(len(errors))))
        self.assertAlmostEqual(result["reprojectionRmsPx"], rms, delta=1e-10)
        self.assertAlmostEqual(result["reprojectionMaxPx"], max_error, delta=1e-10)
        np.testing.assert_allclose(
            [item["errorPx"] for item in result["residuals"]], errors, atol=1e-12
        )
        self.assertGreaterEqual(result["reprojectionMaxPx"], result["reprojectionRmsPx"] - 1e-15)
        return errors, rms, max_error


class CleanRoundTripTests(CameraTestCase):
    def test_clean_round_trip_with_focal_px_and_principal_point(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(
            camera,
            GRID,
            focal_px=900.0,
            principal_point=[640.0, 360.0],
            image_width=1280,
            image_height=720,
        )
        snapshot = copy.deepcopy(args)
        result = ba_camera.planar_pose(args)
        self.assertEqual(args, snapshot, "planar_pose must not mutate its input")
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(set(result), REQUIRED_KEYS)
        self.assertIn(result["method"], ("normalized_dlt", "refined_dlt"))
        self.assertEqual(result["method"] == "refined_dlt", result["refined"])
        self.assertIsInstance(result["iterations"], int)
        self.assertGreaterEqual(result["iterations"], 0)
        self.assertLessEqual(result["iterations"], 30)
        self.assertEqual(result["warnings"], [])

        errors, rms, max_error = self.assert_residuals_match(result, GRID, image)
        self.assertLess(rms, 1e-8)
        self.assertLess(max_error, 1e-7)
        self.assertLess(result["reprojectionRmsPx"], 1e-8)
        self.assertLess(result["reprojectionMaxPx"], 1e-7)

        self.assertEqual(
            result["intrinsics"],
            {
                "focalPx": 900.0,
                "cx": 640.0,
                "cy": 360.0,
                "imageWidth": 1280,
                "imageHeight": 720,
            },
        )
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-6)
        self.assertEqual(pose["reprojectionRmsPx"], result["reprojectionRmsPx"])
        self.assertLess(pose["poseReprojectionRmsPx"], 1e-6)
        self.assertAlmostEqual(
            pose["poseReprojectionRmsPx"],
            pose_reprojection_rms(pose, camera, GRID, image),
            delta=1e-9,
        )

        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        center_true = -camera[1].T @ camera[2]
        np.testing.assert_allclose(suggested["position_m"], center_true, atol=1e-6)
        np.testing.assert_allclose(suggested["look_at_m"], [0.0, 0.0, 0.0], atol=1e-6)
        self.assertEqual(suggested["confidence"], "estimated")
        self.assertEqual(suggested["source"], "planar_pose")
        self.assertEqual(
            suggested["notes"], "Planar homography pose; verify against your scene and units."
        )
        self.assertNotIn("focal_length_mm", suggested)
        self.assertNotIn("sensor_width_mm", suggested)
        self.assertIn("never written to plan.json", result["note"])

    def test_rolled_off_origin_camera_and_off_axis_look_at(self):
        world = GRID + np.array([3.0, 1.0])
        camera = make_camera(
            (-1.0, 2.0, 2.5), (4.2, 0.2, 0.0), 900.0, roll_deg=-12.0
        )
        args, image = camera_args(
            camera, world, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["warnings"], [])
        _, rms, _ = self.assert_residuals_match(result, world, image)
        self.assertLess(rms, 1e-8)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-5)

        # The roll must be present in upWorld / forwardWorld.
        up_expected = camera[1].T @ np.array([0.0, -1.0, 0.0])
        self.assertGreater(float(np.linalg.norm(up_expected - np.array([0.0, 1.0, 0.0]))), 0.05)
        np.testing.assert_allclose(pose["upWorld"], up_expected, atol=1e-5)

        # suggestedPlanCamera: look_at lies on the solved optical axis and is the
        # optical-axis point closest to the world centroid (not the centroid here).
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        position = np.asarray(suggested["position_m"], dtype=float)
        look_at = np.asarray(suggested["look_at_m"], dtype=float)
        forward = np.asarray(pose["forwardWorld"], dtype=float)
        np.testing.assert_allclose(position, pose["cameraPositionWorld"], atol=1e-9)
        direction = look_at - position
        self.assertGreater(float(np.linalg.norm(direction)), 0.0)
        np.testing.assert_allclose(direction / np.linalg.norm(direction), forward, atol=1e-9)
        centroid = np.array([world[:, 0].mean(), world[:, 1].mean(), 0.0])
        self.assertGreater(float(np.linalg.norm(look_at - centroid)), 0.05)
        self.assertAlmostEqual(float((centroid - look_at) @ forward), 0.0, delta=1e-6)
        self.assertEqual(suggested["confidence"], "estimated")
        self.assertEqual(suggested["source"], "planar_pose")

    def test_focal_length_sensor_width_and_image_center_principal_point(self):
        focal_length_mm = 35.0
        sensor_width_mm = 36.0
        focal_px = focal_length_mm * IMG_W / sensor_width_mm
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), focal_px)
        args, image = camera_args(
            camera,
            GRID,
            focal_length_mm=focal_length_mm,
            sensor_width_mm=sensor_width_mm,
            image_width=IMG_W,
            image_height=IMG_H,
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["warnings"], [])
        intrinsics = result["intrinsics"]
        self.assertIsNotNone(intrinsics)
        self.assertAlmostEqual(intrinsics["focalPx"], focal_px, places=9)
        self.assertEqual(intrinsics["cx"], IMG_W / 2.0)
        self.assertEqual(intrinsics["cy"], IMG_H / 2.0)
        self.assertEqual(intrinsics["imageWidth"], IMG_W)
        self.assertEqual(intrinsics["imageHeight"], IMG_H)
        _, rms, _ = self.assert_residuals_match(result, GRID, image)
        self.assertLess(rms, 1e-8)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-6)
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        self.assertEqual(suggested["focal_length_mm"], focal_length_mm)
        self.assertEqual(suggested["sensor_width_mm"], sensor_width_mm)
        self.assertEqual(suggested["confidence"], "estimated")
        self.assertEqual(suggested["source"], "planar_pose")
        np.testing.assert_allclose(suggested["position_m"], -camera[1].T @ camera[2], atol=1e-6)

        # An explicit principal point works without image_height.
        args_pp, image_pp = camera_args(
            camera,
            GRID,
            focal_length_mm=focal_length_mm,
            sensor_width_mm=sensor_width_mm,
            image_width=IMG_W,
            principal_point=[IMG_W / 2.0, IMG_H / 2.0],
        )
        result_pp = ba_camera.planar_pose(args_pp)
        self.assertTrue(result_pp["ok"], result_pp.get("error"))
        self.assert_strict_json(result_pp)
        self.assertEqual(
            result_pp["intrinsics"],
            {"focalPx": focal_px, "cx": IMG_W / 2.0, "cy": IMG_H / 2.0, "imageWidth": IMG_W},
        )
        self.assert_pose_matches(result_pp["pose"], camera, atol=1e-6)
        self.assertEqual(result_pp["suggestedPlanCamera"]["focal_length_mm"], focal_length_mm)
        self.assertEqual(result_pp["suggestedPlanCamera"]["sensor_width_mm"], sensor_width_mm)

    def test_four_points_recover_pose_and_homography(self):
        camera = make_camera((0.3, -0.5, 5.0), (0.0, 0.0, 0.0), 800.0)
        args, image = camera_args(
            camera, FOUR, focal_px=800.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["pointCount"], 4)
        self.assertEqual(result["method"], "normalized_dlt")
        self.assertFalse(result["refined"])
        self.assertLessEqual(result["iterations"], 30)
        _, rms, max_error = self.assert_residuals_match(result, FOUR, image)
        self.assertLess(rms, 1e-9)
        self.assertLess(max_error, 1e-8)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-6)
        self.assertEqual(pose["reprojectionRmsPx"], result["reprojectionRmsPx"])
        self.assertLess(pose["poseReprojectionRmsPx"], 1e-7)
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        np.testing.assert_allclose(suggested["position_m"], -camera[1].T @ camera[2], atol=1e-6)
        position = np.asarray(suggested["position_m"], dtype=float)
        look_at = np.asarray(suggested["look_at_m"], dtype=float)
        forward = np.asarray(pose["forwardWorld"], dtype=float)
        centroid = np.array([FOUR[:, 0].mean(), FOUR[:, 1].mean(), 0.0])
        direction = look_at - position
        np.testing.assert_allclose(direction / np.linalg.norm(direction), forward, atol=1e-9)
        self.assertAlmostEqual(float((centroid - look_at) @ forward), 0.0, delta=1e-6)
        self.assertNotIn("focal_length_mm", suggested)

    def test_origin_behind_camera_still_uses_positive_depth(self):
        world = GRID + np.array([100.0, 5.0])
        camera = make_camera((10.0, 0.0, 1.0), (150.0, 5.0, 0.0), 12000.0)
        _, rotation_true, translation_true = camera
        center_true = -rotation_true.T @ translation_true
        self.assertLess(float(translation_true[2]), 0.0)
        self.assertGreater(float(center_true[2]), 0.0)
        args, image = camera_args(
            camera, world, focal_px=12000.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["warnings"], [])
        _, rms, _ = self.assert_residuals_match(result, world, image)
        self.assertLess(rms, 1e-7)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-4)
        self.assertLess(pose["t"][2], 0.0)
        self.assertGreater(pose["cameraPositionWorld"][2], 0.0)
        np.testing.assert_allclose(
            result["suggestedPlanCamera"]["position_m"], center_true, atol=1e-4
        )

    def test_front_parallel_benchmark_fixture(self):
        # Mirrors the known-truth fixture in scripts/benchmark.mjs: 6 points on
        # the plane, u = 800*x + 320, v = -800*y + 240, f = 400 px at (320, 240).
        world = [
            [-0.06, -0.06, 0.0],
            [0.06, -0.06, 0.0],
            [0.06, 0.06, 0.0],
            [-0.06, 0.06, 0.0],
            [0.0, 0.0, 0.0],
            [0.0, 0.04, 0.0],
        ]
        image = [[800.0 * x + 320.0, -800.0 * y + 240.0] for x, y, _ in world]
        args = {
            "image_points": image,
            "world_points": world,
            "focal_px": 400.0,
            "principal_point": [320.0, 240.0],
            "image_width": 640,
            "image_height": 480,
        }
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["warnings"], [])
        self.assertLess(result["reprojectionRmsPx"], 1e-9)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        np.testing.assert_allclose(pose["cameraPositionWorld"], [0.0, 0.0, 0.5], atol=1e-6)
        np.testing.assert_allclose(
            pose["R"], [[1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, -1.0]], atol=1e-6
        )
        np.testing.assert_allclose(pose["t"], [0.0, 0.0, 0.5], atol=1e-6)
        np.testing.assert_allclose(pose["forwardWorld"], [0.0, 0.0, -1.0], atol=1e-6)
        np.testing.assert_allclose(pose["upWorld"], [0.0, 1.0, 0.0], atol=1e-6)
        self.assertEqual(pose["reprojectionRmsPx"], result["reprojectionRmsPx"])
        self.assertLess(pose["poseReprojectionRmsPx"], 1e-9)
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        np.testing.assert_allclose(suggested["position_m"], [0.0, 0.0, 0.5], atol=1e-6)
        np.testing.assert_allclose(suggested["look_at_m"], [0.0, 0.0, 0.0], atol=1e-6)
        self.assertEqual(suggested["confidence"], "estimated")
        self.assertEqual(suggested["source"], "planar_pose")

    def test_back_side_view_returns_positive_depth_pose_with_warning(self):
        camera = make_camera((0.0, 0.0, -5.0), (0.0, 0.0, 0.0), 900.0)
        _, _, translation_true = camera
        self.assertGreater(float(translation_true[2]), 0.0)
        self.assertLess(float((-camera[1].T @ camera[2])[2]), 0.0)
        args, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertTrue(any("-Z side" in warning for warning in result["warnings"]))
        _, rms, _ = self.assert_residuals_match(result, GRID, image)
        self.assertLess(rms, 1e-8)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-6)
        self.assertGreater(pose["t"][2], 0.0)
        self.assertLess(pose["cameraPositionWorld"][2], 0.0)
        self.assertIsNotNone(result["suggestedPlanCamera"])


class RefinementTests(CameraTestCase):
    def test_refine_improves_noisy_solution(self):
        camera = make_camera((0.0, -2.6, 1.2), (0.0, 0.0, 0.0), 900.0)
        base_args, clean_image = camera_args(
            camera,
            GRID,
            focal_px=900.0,
            principal_point=[640.0, 360.0],
            image_width=IMG_W,
            image_height=IMG_H,
        )
        rng = np.random.default_rng(42)
        noisy_image = clean_image + rng.normal(0.0, 0.8, clean_image.shape)
        args = dict(base_args)
        args["image_points"] = noisy_image.tolist()

        dlt_result = ba_camera.planar_pose(dict(args, refine=False))
        refined_result = ba_camera.planar_pose(args)
        explicit_result = ba_camera.planar_pose(dict(args, refine=True))
        for result in (dlt_result, refined_result, explicit_result):
            self.assertTrue(result["ok"], result.get("error"))
            self.assert_strict_json(result)
            self.assertEqual(result["warnings"], [])
            self.assertEqual(result["intrinsics"]["focalPx"], 900.0)

        self.assertEqual(dlt_result["method"], "normalized_dlt")
        self.assertFalse(dlt_result["refined"])
        self.assertEqual(dlt_result["iterations"], 0)
        self.assertGreater(dlt_result["reprojectionRmsPx"], 0.4)
        self.assertLess(dlt_result["reprojectionRmsPx"], 1.2)

        self.assertEqual(refined_result["method"], "refined_dlt")
        self.assertTrue(refined_result["refined"])
        self.assertGreaterEqual(refined_result["iterations"], 1)
        self.assertLessEqual(refined_result["iterations"], 30)
        self.assertGreater(
            dlt_result["reprojectionRmsPx"] - refined_result["reprojectionRmsPx"], 0.005
        )
        self.assertLess(refined_result["reprojectionRmsPx"], dlt_result["reprojectionRmsPx"])
        self.assertGreater(refined_result["reprojectionRmsPx"], 0.4)
        self.assertLess(refined_result["reprojectionRmsPx"], 1.2)
        self.assertNotEqual(dlt_result["homography"], refined_result["homography"])
        self.assert_residuals_match(refined_result, GRID, noisy_image)
        # Explicit refine=True must be deterministic and identical to the default.
        self.assertEqual(explicit_result["homography"], refined_result["homography"])
        self.assertEqual(explicit_result["reprojectionRmsPx"], refined_result["reprojectionRmsPx"])
        self.assertEqual(explicit_result["iterations"], refined_result["iterations"])

        pose = refined_result["pose"]
        self.assertIsNotNone(pose)
        self.assert_orthonormal_rotation(pose["R"])
        center_error = float(
            np.linalg.norm(np.asarray(pose["cameraPositionWorld"]) - np.array([0.0, -2.6, 1.2]))
        )
        self.assertLess(center_error, 0.25)
        rotation_error = float(np.linalg.norm(np.asarray(pose["R"]) - camera[1]))
        self.assertLess(rotation_error, 0.1)
        self.assertEqual(pose["reprojectionRmsPx"], refined_result["reprojectionRmsPx"])
        self.assertTrue(math.isfinite(pose["poseReprojectionRmsPx"]))
        self.assertLess(pose["poseReprojectionRmsPx"], 2.0)
        self.assertAlmostEqual(
            pose["poseReprojectionRmsPx"],
            pose_reprojection_rms(pose, camera, GRID, noisy_image),
            delta=1e-9,
        )
        suggested = refined_result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        np.testing.assert_allclose(suggested["position_m"], pose["cameraPositionWorld"], atol=1e-9)
        self.assertEqual(suggested["confidence"], "estimated")
        self.assertEqual(suggested["source"], "planar_pose")

    def test_noisy_four_points_fit_exactly_and_keep_dlt(self):
        camera = make_camera((0.3, -0.5, 5.0), (0.0, 0.0, 0.0), 800.0)
        args, clean_image = camera_args(
            camera, FOUR, focal_px=800.0, principal_point=[640.0, 360.0]
        )
        rng = np.random.default_rng(7)
        noisy_image = clean_image + rng.normal(0.0, 0.6, clean_image.shape)
        args["image_points"] = noisy_image.tolist()
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        # Four correspondences determine H exactly: the fit interpolates the
        # noisy points, so there is nothing for LM to improve and DLT is kept.
        self.assertEqual(result["method"], "normalized_dlt")
        self.assertFalse(result["refined"])
        self.assertLessEqual(result["iterations"], 30)
        self.assertLess(result["reprojectionRmsPx"], 1e-9)
        self.assert_residuals_match(result, FOUR, noisy_image)
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_orthonormal_rotation(pose["R"])
        center_error = float(
            np.linalg.norm(np.asarray(pose["cameraPositionWorld"]) - np.array([0.3, -0.5, 5.0]))
        )
        self.assertLess(center_error, 0.2)
        # The 4-point homography absorbs the noise; the rigid pose cannot fit
        # it exactly, so its own RMS is non-zero but small.
        self.assertEqual(pose["reprojectionRmsPx"], result["reprojectionRmsPx"])
        self.assertGreater(pose["poseReprojectionRmsPx"], 0.05)
        self.assertLess(pose["poseReprojectionRmsPx"], 1.5)
        self.assertAlmostEqual(
            pose["poseReprojectionRmsPx"],
            pose_reprojection_rms(pose, camera, FOUR, noisy_image),
            delta=1e-9,
        )
        self.assertIsNotNone(result["suggestedPlanCamera"])

    def test_clean_data_keeps_dlt_even_when_refine_is_requested(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        without_refine = ba_camera.planar_pose(dict(args, refine=False))
        with_refine = ba_camera.planar_pose(args)
        for result in (without_refine, with_refine):
            self.assertTrue(result["ok"], result.get("error"))
            self.assert_strict_json(result)
            self.assertEqual(result["method"], "normalized_dlt")
            self.assertFalse(result["refined"])
            self.assertLess(result["reprojectionRmsPx"], 1e-8)
        self.assertEqual(without_refine["iterations"], 0)
        self.assertGreaterEqual(with_refine["iterations"], 0)
        self.assertLessEqual(with_refine["iterations"], 30)
        np.testing.assert_allclose(
            without_refine["homography"], with_refine["homography"], atol=1e-14
        )
        self.assertAlmostEqual(
            without_refine["reprojectionRmsPx"], with_refine["reprojectionRmsPx"], delta=1e-12
        )
        self.assert_residuals_match(with_refine, GRID, image)


class HomographyOnlyAndIntrinsicsTests(CameraTestCase):
    def test_homography_only_without_intrinsics(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(camera, GRID)
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertIsNone(result["intrinsics"])
        self.assertIsNone(result["pose"])
        self.assertIsNone(result["suggestedPlanCamera"])
        self.assertTrue(any("pose requires focal/intrinsics" in w for w in result["warnings"]))
        _, rms, _ = self.assert_residuals_match(result, GRID, image)
        self.assertLess(rms, 1e-8)
        self.assertEqual(result["method"], "normalized_dlt")
        # The homography itself does not depend on intrinsics.
        full = ba_camera.planar_pose(
            dict(args, focal_px=900.0, principal_point=[640.0, 360.0])
        )
        self.assertTrue(full["ok"])
        self.assertIsNotNone(full["pose"])
        np.testing.assert_allclose(result["homography"], full["homography"], atol=1e-12)

    def test_partial_intrinsics_leave_pose_null_with_warning(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        base, image = camera_args(camera, GRID)
        cases = [
            ("focal_only", {"focal_px": 900.0}),
            ("image_size_only", {"image_width": 1280, "image_height": 720}),
            ("focal_and_width_only", {"focal_px": 900.0, "image_width": 1280}),
            ("width_only", {"image_width": 1280}),
        ]
        for name, extras in cases:
            with self.subTest(case=name):
                result = ba_camera.planar_pose(dict(base, **extras))
                self.assertTrue(result["ok"], result.get("error"))
                self.assert_strict_json(result)
                self.assertIsNone(result["intrinsics"])
                self.assertIsNone(result["pose"])
                self.assertIsNone(result["suggestedPlanCamera"])
                self.assertTrue(
                    any("pose requires focal/intrinsics" in w for w in result["warnings"]),
                    result["warnings"],
                )
                _, rms, _ = self.assert_residuals_match(result, GRID, image)
                self.assertLess(rms, 1e-8)

        # Focal + explicit principal point is enough for K even without image size.
        result_pp = ba_camera.planar_pose(
            dict(base, focal_px=900.0, principal_point=[640.0, 360.0])
        )
        self.assertTrue(result_pp["ok"], result_pp.get("error"))
        self.assert_strict_json(result_pp)
        self.assertEqual(
            result_pp["intrinsics"], {"focalPx": 900.0, "cx": 640.0, "cy": 360.0}
        )
        self.assert_pose_matches(result_pp["pose"], camera, atol=1e-6)
        self.assertNotIn("focal_length_mm", result_pp["suggestedPlanCamera"])
        self.assertNotIn("sensor_width_mm", result_pp["suggestedPlanCamera"])
        self.assertEqual(result_pp["warnings"], [])

        # Focal + image width/height defines the image-centre principal point.
        result_center = ba_camera.planar_pose(
            dict(base, focal_px=900.0, image_width=1280, image_height=720)
        )
        self.assertTrue(result_center["ok"], result_center.get("error"))
        self.assert_strict_json(result_center)
        self.assertEqual(
            result_center["intrinsics"],
            {
                "focalPx": 900.0,
                "cx": 640.0,
                "cy": 360.0,
                "imageWidth": 1280,
                "imageHeight": 720,
            },
        )
        self.assert_pose_matches(result_center["pose"], camera, atol=1e-6)

    def test_focal_px_takes_precedence_and_mm_fields_are_not_fabricated(self):
        # Wrong mm fields would give focal 1244.44 px; focal_px=900 must win.
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(
            camera,
            GRID,
            focal_px=900.0,
            focal_length_mm=35.0,
            sensor_width_mm=36.0,
            image_width=1280,
            image_height=720,
            principal_point=[640.0, 360.0],
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["intrinsics"]["focalPx"], 900.0)
        self.assertTrue(
            any("focal_px takes precedence" in w for w in result["warnings"]),
            result["warnings"],
        )
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_pose_matches(pose, camera, atol=1e-6)
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        self.assertNotIn("focal_length_mm", suggested)
        self.assertNotIn("sensor_width_mm", suggested)
        self.assertLess(result["reprojectionRmsPx"], 1e-8)
        self.assertLess(pose["reprojectionRmsPx"], 1e-6)
        self.assert_residuals_match(result, GRID, image)

    def test_inconsistent_intrinsics_trigger_pose_rms_warning(self):
        # Projection made with f=900 px, but the solver is told f=35/36*1280 px.
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(
            camera,
            GRID,
            focal_length_mm=35.0,
            sensor_width_mm=36.0,
            image_width=1280,
            image_height=720,
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertLess(result["reprojectionRmsPx"], 1e-8)
        self.assertIsNotNone(result["pose"])
        self.assertTrue(
            any("much larger than the homography RMS" in w for w in result["warnings"]),
            result["warnings"],
        )


class GeometryAndArgumentTests(CameraTestCase):
    def test_3d_world_points_on_plane_are_accepted(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        base, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        baseline = ba_camera.planar_pose(base)
        self.assertTrue(baseline["ok"])
        variants = {
            "all_zero": [[float(x), float(y), 0.0] for x, y in GRID],
            "positive_tolerance": [[float(x), float(y), 1e-8] for x, y in GRID],
            "negative_tolerance": [[float(x), float(y), -1e-8] for x, y in GRID],
            "mixed_2d_3d": [
                [float(x), float(y)] if i % 2 == 0 else [float(x), float(y), 5e-9]
                for i, (x, y) in enumerate(GRID)
            ],
        }
        for name, world in variants.items():
            with self.subTest(case=name):
                args = dict(base)
                args["world_points"] = world
                result = ba_camera.planar_pose(args)
                self.assertTrue(result["ok"], result.get("error"))
                self.assert_strict_json(result)
                self.assertEqual(result["warnings"], [])
                _, rms, _ = self.assert_residuals_match(result, GRID, image)
                self.assertLess(rms, 1e-8)
                self.assert_pose_matches(result["pose"], camera, atol=1e-6)
                np.testing.assert_allclose(
                    result["homography"], baseline["homography"], atol=1e-12
                )
                self.assertIsNotNone(result["suggestedPlanCamera"])

    def test_non_planar_world_points_are_rejected(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        base, _ = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        for offset in (0.25, -0.25, 2e-8, -1.1e-8):
            with self.subTest(z=offset):
                args = dict(base)
                args["world_points"] = [[float(x), float(y), offset] for x, y in GRID]
                result = ba_camera.planar_pose(args)
                self.assertFalse(result["ok"])
                self.assertIsInstance(result["error"], str)
                self.assertIn("Z=0 plane", result["error"])
                self.assertNotIn("pose", result)
                self.assert_strict_json(result)

    def test_too_few_points_and_length_mismatch_are_rejected(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        image = project_points(camera, GRID)
        cases = [
            ("zero_points", {"image_points": [], "world_points": []}, "at least 4"),
            (
                "three_points",
                {"image_points": image[:3].tolist(), "world_points": GRID[:3].tolist()},
                "at least 4",
            ),
            (
                "length_mismatch",
                {"image_points": image[:5].tolist(), "world_points": GRID.tolist()},
                "same length",
            ),
        ]
        for name, args, fragment in cases:
            with self.subTest(case=name):
                result = ba_camera.planar_pose(args)
                self.assertFalse(result["ok"])
                self.assertIn(fragment, result["error"])
                self.assert_strict_json(result)
                via_call = ba_camera.call("planar_pose", args)
                self.assertFalse(via_call["ok"])
                self.assert_strict_json(via_call)

    def test_collinear_and_coincident_points_are_rejected(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        collinear_world = np.array(
            [[-1.0, -1.0], [-0.5, -0.5], [0.0, 0.0], [0.5, 0.5], [1.0, 1.0]], dtype=float
        )
        collinear_args, _ = camera_args(
            camera,
            collinear_world,
            focal_px=900.0,
            principal_point=[640.0, 360.0],
        )
        result = ba_camera.planar_pose(collinear_args)
        self.assertFalse(result["ok"])
        self.assertIn("collinear", result["error"].lower())
        self.assert_strict_json(result)

        # Non-collinear world points whose images are collinear.
        image_collinear = [[100.0, 100.0], [300.0, 300.0], [500.0, 500.0], [700.0, 700.0]]
        result = ba_camera.planar_pose(
            {"image_points": image_collinear, "world_points": SQUARE.tolist()}
        )
        self.assertFalse(result["ok"])
        self.assertIn("collinear", result["error"].lower())
        self.assert_strict_json(result)

        # Three collinear points + one off-line: DLT rank-deficient.
        world_three = np.array(
            [[-1.0, -1.0], [0.0, -1.0], [1.0, -1.0], [0.3, 0.8]], dtype=float
        )
        three_args, _ = camera_args(
            camera,
            world_three,
            focal_px=900.0,
            principal_point=[640.0, 360.0],
        )
        result = ba_camera.planar_pose(three_args)
        self.assertFalse(result["ok"])
        self.assertRegex(result["error"].lower(), r"degenerate|ill-conditioned|condition number")
        self.assert_strict_json(result)

        # All coincident points.
        result = ba_camera.planar_pose(
            {"image_points": [[10.0, 20.0]] * 5, "world_points": [[0.0, 0.0]] * 5}
        )
        self.assertFalse(result["ok"])
        self.assertRegex(result["error"].lower(), r"degenerate|identical|coincident")
        self.assert_strict_json(result)

        # Duplicate-only configurations (2 unique or 3 unique correspondences).
        image = project_points(camera, GRID)
        for name, indices in (("two_unique", [0, 1, 0, 1]), ("three_unique", [0, 1, 2, 0])):
            with self.subTest(case=name):
                result = ba_camera.planar_pose(
                    {
                        "image_points": image[indices].tolist(),
                        "world_points": GRID[indices].tolist(),
                    }
                )
                self.assertFalse(result["ok"])
                self.assertRegex(
                    result["error"].lower(), r"collinear|degenerate|distinct|underdetermined"
                )
                self.assert_strict_json(result)

    def test_duplicate_correspondence_with_four_unique_points_warns(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        indices = [0, 1, 2, 3, 0]
        world = GRID[indices]
        args, image = camera_args(
            camera, world, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertTrue(any("duplicate" in w.lower() for w in result["warnings"]))
        _, rms, _ = self.assert_residuals_match(result, world, image)
        self.assertLess(rms, 1e-8)
        self.assert_pose_matches(result["pose"], camera, atol=1e-5)

    def test_ill_conditioned_near_collinear_and_near_horizon_cases(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)

        # Jitter 1e-4 is effectively collinear: explicit failure.
        world_tiny = np.array(
            [[-1.0, 0.0], [-0.33, 1e-4], [0.33, -1e-4], [1.0, 0.0]], dtype=float
        )
        args_tiny, _ = camera_args(
            camera, world_tiny, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args_tiny)
        self.assertFalse(result["ok"])
        self.assertRegex(result["error"].lower(), r"degenerate|ill-conditioned|condition number")
        self.assert_strict_json(result)

        # Jitter 2e-3 passes the rank gate but is ill-conditioned: explicit warning.
        world_small = np.array(
            [[-1.0, 0.0], [-0.33, 2e-3], [0.33, -2e-3], [1.0, 0.0]], dtype=float
        )
        args_small, image_small = camera_args(
            camera, world_small, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        result = ba_camera.planar_pose(args_small)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertTrue(
            any("ill-conditioned" in w and "condition number" in w for w in result["warnings"]),
            result["warnings"],
        )
        _, rms, _ = self.assert_residuals_match(result, world_small, image_small)
        self.assertLess(rms, 1e-8)
        self.assertIsNotNone(result["pose"])

        # Near-horizon image quad: a DLT denominator nearly vanishes.
        near_horizon = ba_camera.planar_pose(
            {
                "image_points": [
                    [1.0, 1.0],
                    [1000.0, 1.0],
                    [1000.0, 80000.0],
                    [1.0, 1.00015],
                ],
                "world_points": [[-1.0, -1.0], [1.0, -1.0], [0.0, 1.0], [0.0, 0.0]],
            }
        )
        self.assertFalse(near_horizon["ok"])
        self.assertIn("denominator", near_horizon["error"].lower())
        self.assertIn("near zero", near_horizon["error"].lower())
        self.assert_strict_json(near_horizon)

        # Crossed image quad: denominators change sign -> no camera sees all
        # points in front of the plane.
        crossed = ba_camera.planar_pose(
            {
                "image_points": [
                    [100.0, 100.0],
                    [400.0, 100.0],
                    [100.0, 400.0],
                    [400.0, 400.0],
                ],
                "world_points": SQUARE.tolist(),
            }
        )
        self.assertFalse(crossed["ok"])
        self.assertRegex(crossed["error"].lower(), r"sign|denominator")
        self.assert_strict_json(crossed)

    def test_invalid_arguments_return_ok_false(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        base, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        snapshot = copy.deepcopy(base)
        base_without_focal = {
            key: value for key, value in base.items() if key != "focal_px"
        }
        bad_cases = [
            ("non_dict_list", []),
            ("non_dict_none", None),
            ("non_dict_text", "not an object"),
            ("missing_image_points", {"world_points": GRID.tolist()}),
            ("missing_world_points", {"image_points": image.tolist()}),
            ("image_points_not_a_list", dict(base, image_points="abcdef")),
            ("image_point_three_coords", dict(base, image_points=[[1.0, 2.0, 3.0]] + base["image_points"][1:])),
            ("world_point_four_coords", dict(base, world_points=[[1.0, 2.0, 3.0, 4.0]] + base["world_points"][1:])),
            ("nan_image_point", dict(base, image_points=[[float("nan"), 2.0]] + base["image_points"][1:])),
            ("infinite_world_point", dict(base, world_points=[[float("inf"), 2.0]] + base["world_points"][1:])),
            ("bool_focal", dict(base, focal_px=True)),
            ("zero_focal", dict(base, focal_px=0.0)),
            ("negative_focal", dict(base, focal_px=-5.0)),
            ("string_focal", dict(base, focal_px="900")),
            ("focal_length_only", dict(base_without_focal, focal_length_mm=35.0)),
            (
                "missing_image_width_for_mm",
                dict(base_without_focal, focal_length_mm=35.0, sensor_width_mm=36.0),
            ),
            (
                "missing_focal_length_for_mm",
                dict(base_without_focal, sensor_width_mm=36.0, image_width=1280),
            ),
            ("bad_principal_length", dict(base, principal_point=[640.0])),
            ("bad_principal_type", dict(base, principal_point=["640", 360.0])),
            ("zero_image_width", dict(base, image_width=0.0)),
            ("negative_image_height", dict(base, image_height=-720.0)),
            ("non_bool_refine_string", dict(base, refine="yes")),
            ("non_bool_refine_int", dict(base, refine=1)),
        ]
        for name, bad_args in bad_cases:
            with self.subTest(case=name):
                result = ba_camera.planar_pose(bad_args)
                self.assertFalse(result["ok"])
                self.assertIsInstance(result["error"], str)
                self.assertGreater(len(result["error"]), 0)
                self.assertIsInstance(result["warnings"], list)
                self.assertNotIn("Traceback", result["error"])
                self.assert_strict_json(result)
                via_call = ba_camera.call("planar_pose", bad_args)
                self.assertFalse(via_call["ok"])
                self.assert_strict_json(via_call)
        self.assertEqual(base, snapshot, "invalid-argument runs must not mutate input")

    def test_units_follow_world_points(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        base, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        baseline = ba_camera.planar_pose(base)
        self.assertTrue(baseline["ok"], baseline.get("error"))
        scaled_world = GRID * 1000.0
        args = dict(base)
        args["world_points"] = scaled_world.tolist()
        result = ba_camera.planar_pose(args)
        self.assertTrue(result["ok"], result.get("error"))
        self.assert_strict_json(result)
        self.assertEqual(result["warnings"], [])
        center_true = (-camera[1].T @ camera[2]) * 1000.0
        translation_true = camera[2] * 1000.0
        pose = result["pose"]
        self.assertIsNotNone(pose)
        self.assert_orthonormal_rotation(pose["R"])
        np.testing.assert_allclose(pose["R"], camera[1], atol=1e-6)
        np.testing.assert_allclose(pose["cameraPositionWorld"], center_true, atol=1e-4)
        np.testing.assert_allclose(pose["t"], translation_true, atol=1e-4)
        # Scaling the world plane changes H's first two columns (world -> pixel)
        # while pixel reprojection, focal and rotation stay the same.
        self.assertEqual(result["intrinsics"], baseline["intrinsics"])
        _, rms, _ = self.assert_residuals_match(result, scaled_world, image)
        self.assertLess(rms, 1e-8)
        suggested = result["suggestedPlanCamera"]
        self.assertIsNotNone(suggested)
        np.testing.assert_allclose(suggested["position_m"], center_true, atol=1e-4)
        np.testing.assert_allclose(
            suggested["look_at_m"],
            np.asarray(baseline["suggestedPlanCamera"]["look_at_m"]) * 1000.0,
            atol=1e-4,
        )


class InterfaceAndSchemaTests(CameraTestCase):
    def test_required_fields_and_strict_json_across_result_shapes(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, image = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0]
        )
        full = ba_camera.planar_pose(args)
        self.assertTrue(full["ok"], full.get("error"))
        self.assertTrue(REQUIRED_KEYS.issubset(set(full)))
        self.assert_strict_json(full)
        self.assertEqual(len(full["homography"]), 3)
        self.assertTrue(all(len(row) == 3 for row in full["homography"]))
        self.assertIsInstance(full["pointCount"], int)
        for item in full["residuals"]:
            self.assertEqual(set(item), {"index", "errorPx"})
            self.assertIsInstance(item["index"], int)
            self.assertIsInstance(item["errorPx"], float)
        self.assertEqual(len(full["pose"]["R"]), 3)
        self.assertTrue(all(len(row) == 3 for row in full["pose"]["R"]))
        for key in ("t", "cameraPositionWorld", "forwardWorld", "upWorld"):
            self.assertEqual(len(full["pose"][key]), 3)
        self.assertEqual(full["pose"]["reprojectionRmsPx"], full["reprojectionRmsPx"])
        self.assertIsInstance(full["pose"]["poseReprojectionRmsPx"], float)
        self.assertEqual(full["pose"]["convention"], "opencv")

        homography_only = ba_camera.planar_pose(
            {"image_points": image.tolist(), "world_points": GRID.tolist()}
        )
        self.assertTrue(homography_only["ok"])
        self.assertTrue(REQUIRED_KEYS.issubset(set(homography_only)))
        self.assertIsNone(homography_only["pose"])
        self.assertIsNone(homography_only["intrinsics"])
        self.assertIsNone(homography_only["suggestedPlanCamera"])
        self.assert_strict_json(homography_only)

        error = ba_camera.planar_pose({"image_points": [], "world_points": []})
        self.assertFalse(error["ok"])
        self.assertEqual(set(error), {"ok", "error", "warnings"})
        self.assert_strict_json(error)

    def test_call_dispatch_and_unknown_op_error(self):
        camera = make_camera((0.8, -1.2, 4.5), (0.0, 0.0, 0.0), 900.0)
        args, _ = camera_args(
            camera, GRID, focal_px=900.0, principal_point=[640.0, 360.0], refine=False
        )
        direct = ba_camera.planar_pose(args)
        dispatched = ba_camera.call("planar_pose", args)
        self.assertTrue(direct["ok"])
        self.assertEqual(direct, dispatched)
        self.assert_strict_json(dispatched)

        for bad_op in ("unknown", "reference.planar_pose", "planar-pose", "", None, 7):
            with self.subTest(op=bad_op):
                with self.assertRaises(ValueError) as caught:
                    ba_camera.call(bad_op, args)
                message = str(caught.exception)
                self.assertIn("unsupported op", message)
                self.assertIn("planar_pose", message)

        bad_result = ba_camera.call("planar_pose", {"image_points": [], "world_points": []})
        self.assertFalse(bad_result["ok"])
        self.assert_strict_json(bad_result)
        self.assertEqual(set(ba_camera.SUPPORTED_OPS), {"planar_pose"})


if __name__ == "__main__":
    unittest.main()
