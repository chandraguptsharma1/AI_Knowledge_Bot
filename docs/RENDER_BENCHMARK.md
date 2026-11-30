# Render Benchmark

_Measured 2026-11-30 on the development machine. Every number below comes from a real run of `npx tsx scripts/render-benchmark.ts`. Raw JSON: `output/benchmark/results-latest-lite.json`, `output/benchmark/results-latest-standard.json`. Clips: `output/benchmark/benchmark-{lite,standard}-{540x960,720x1280,1080x1920}.mp4`._

## Machine

Intel i7-14700K (28 threads), 31.7 GB RAM, **Intel UHD Graphics 770 only (no discrete GPU)**, Windows 11, Node 20.20.2, FFmpeg 9.1 (Gyan build). Other unrelated Docker workloads were running at the same time, using about 24–27 GB of system RAM, so the timings are a realistic, contended baseline.

## Test storyboard

`packages/engine/fixtures/benchmark-storyboard.json` is hand-written and uses no LLM. It runs exactly **150 frames at 30 fps (5.000 s)**:

- one original cartoon character (`dr_ada`) in the `laboratory` environment;
- a walk with a toe-off/heel cycle, a head turn, a surprise hop with an expression change, then pointing (reaction → excitement);
- a push-in camera move with parallax, and a bubbling flask animation;
- a world-anchored label;
- a desk prop with an imported, license-verified **CC0 GLB** (`khronos_water_bottle`, Khronos glTF Sample Assets).

In **Standard** the GLB is rendered in 3D. In **Lite** the compiler substitutes its declared 2D fallback (`flask`), and records that as `lite_fallback`.

FFprobe verified every output as H.264, yuv420p, 30 fps, **150 frames**, 5.000 s, at the requested size.

## Results

### Lite: `svg2d` (resvg CPU rasteriser, 6 worker threads, streamed into libx264)

| Size | Wall time | s / frame | × real time | Raster ms/frame (per worker) | CPU avg / peak | Node RSS peak | File |
|---|---|---|---|---|---|---|---|
| 540×960 | 1.12 s | 0.0075 | **3.97×** | 22.6 | 49% / 59% | 0.9 GB | 0.58 MB |
| 720×1280 | 1.69 s | 0.011 | **2.66×** | 44.3 | 59% / 74% | 1.5 GB | 0.79 MB |
| 1080×1920 | 3.62 s | 0.024 | **1.26×** | 114 | 74% / 95% | 2.4 GB | 1.17 MB |

Lite never touches the GPU. The 1080p GPU counter (about 10%) belongs to other processes on the desktop.

### Standard: `three-lowpoly` (headless Chromium + Three.js 0.187 via Playwright, SVG foreground composited)

WebGL renderer reported by Chromium: **`ANGLE (Intel, Intel(R) UHD Graphics (0x0000A780) Direct3D11 vs_5_0 ps_5_0, D3D11)`**. This is real hardware rendering on the iGPU, not the SwiftShader software fallback. The GLB loaded and rendered with PBR, a room environment map, ACES tone mapping, PCF soft shadows and a contact shadow.

| Size | Wall time | s / frame | × real time | Three.js render ms | Overlay raster ms | Capture round trip ms | CPU avg | GPU 3D avg / peak | File |
|---|---|---|---|---|---|---|---|---|---|
| 540×960 | 4.33 s | 0.029 | 1.10× | 1.1 | 9.7 | 12.7 | 16% | 5% / 6% | 0.42 MB |
| 720×1280 | 5.82 s | 0.039 | 0.82× | 1.1 | 16.4 | 18.0 | 17% | 24% / 27% | 0.56 MB |
| 1080×1920 | 10.58 s | 0.071 | 0.46× | 1.1 | 33.0 | 31.9 | 15% | 27% / 29% | 0.80 MB |

The 3D draw itself costs about 1 ms. The time goes on rasterising the SVG foreground and moving PNG frames between Node and Chromium. The pipeline is currently sequential (one page, one frame at a time), so it uses only about 15% CPU. Running several pages in parallel would be the obvious speed-up, but it isn't needed for V1. Node's RSS (about 0.3 GB) doesn't include the Chromium processes.

### Encoders

Of the H.264 encoders FFmpeg lists, only **`libx264`** and **`h264_qsv`** (Intel Quick Sync) actually encode on this machine. `h264_nvenc` and `h264_amf` are listed but fail at runtime because there's no NVIDIA or AMD GPU. Encoding is streamed alongside rendering, so it adds no separate phase. At 1080p, Standard spent 0.44 s in total writing frames to the encoder. Default: `libx264` with CRF 20 and `-tune animation`. QSV can be selected with the `render.encoder` setting.

### Failures

None in the six final benchmark runs. Problems found and fixed during development:

1. resvg 2.6.2 panicked on a redundant full-stage `clipPath`, which was removed. Nested clip paths are no longer used at stage level.
2. The Standard floor plane was too short and left a white strip; it was extended.
3. PBR materials rendered black without an environment map; a RoomEnvironment PMREM was added.
4. A benchmark run accidentally measured the scene-segment cache; the script now clears the cache before each Lite run.

## Visual inspection

Representative frames from both backends were extracted and reviewed. `output/benchmark/compare.png` shows Lite and Standard side by side, and `standard-sheet.png` shows four Standard frames. The checks covered:

- character walk and head turn;
- the surprise expression, then the excited expression while pointing;
- the push-in with parallax;
- the GLB sitting on the desk with a shadow;
- the label projected onto the flask.

Lite has the richer illustrated backgrounds. Standard has real 3D depth and lighting, but plainer low-poly rooms.

## Decision

- **Default preset: `lite` at 1080×1920, 30 fps.** It renders faster than real time at full resolution on this iGPU machine. A 48.6 s narrated video rendered its 1080p final in about 35 s inside the worker, including concatenating the scene segments and muxing the audio. Stored as `render.preset = "lite"` with the reason recorded in `render.preset_source` (migration 005).
- **`standard` is supported and tested** for scenes that need imported GLB props or 3D depth. At 0.46× real time it's fine for a single render worker on Shorts-length videos.
- **The 720×1280 fallback isn't needed** on this hardware. It stays configurable through `render.final_size`.
- **`cinematic` is not implemented.** The compiler rejects it with `UNSUPPORTED_PRESET`.
