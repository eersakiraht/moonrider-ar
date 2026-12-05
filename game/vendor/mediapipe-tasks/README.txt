MediaPipe Tasks Vision 1.3.0 (Apache-2.0), from the official npm package @mediapipe/tasks-vision
(vision_bundle.mjs, wasm/vision_wasm_module_internal.*).

hand_landmarker_lite.task: model bundle for the Hand Landmarker made from Google's official
MediaPipe models (Apache-2.0), taken from the official "mediapipe" 0.10.18 package on PyPI:
  hand_detector.tflite           = mediapipe/modules/palm_detection/palm_detection_full.tflite
  hand_landmarks_detector.tflite = mediapipe/modules/hand_landmark/hand_landmark_lite.tflite
(lite landmark model = faster per frame; same models the classic tracker uses in "lite" mode).

hand-worker.mjs: runs the Hand Landmarker in a background worker (Moon Rider AR).
