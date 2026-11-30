# Asset Guidelines

> **Status: implemented** (Asset Manager worker, `assets/library.json`, Asset Library page). Earlier note: The `assets`, `asset_licenses`, `characters`, `animation_clips` and `asset_usage` tables exist. Seeded licenses: `CC0-1.0`, `CC-BY-4.0`, `original`, `public-domain`, and `CC-BY-NC-4.0` (flagged as not allowed for commercial use).

## Rules

1. **Only assets with recorded commercial-use rights enter production.** The importer will refuse any asset whose license has `commercial_use = false`.
2. Each asset records its source URL, author, license, attribution text, and any historical period.
3. CC-BY assets automatically add their attribution to the video description.
4. No scraping and no unauthorized downloads. Assets are imported from files the owner downloaded through the provider's normal terms, or from official APIs where they exist (for example the Poly Haven API).
5. Sketchfab: only models whose license explicitly allows commercial use, checked per model.
6. NASA / Smithsonian: check each item. NASA media is generally not copyrighted, but its logos and insignia are restricted. Smithsonian Open Access covers CC0 items only.
7. Runtime format is GLB. Sources (FBX/OBJ/glTF) are converted and normalized: metres, Y-up, origin at the floor centre, textures ≤2K WebP/KTX2.
8. **V1 (lightweight strategy):** most characters are original procedural SVG rigs (license `original`). Backgrounds are layered SVG/PNG parallax plates. GLB props must stay low-poly (≤150k triangles per scene in `standard`). Blender is optional; glTF Transform does GLB optimisation without it.
9. Prove visual quality with a small set (Phase 4 prototype) before collecting a large library.


## Implementation (Phase 4/5)

- **Manifest**: `assets/library.json` lists every external asset with source URL, author, license and a **license evidence file + field** (for example the Khronos `metadata.json` `legal[].spdx`). The Asset Manager approves an asset only when *every* evidence entry equals the declared license and that license allows commercial use. CC-BY-NC is never approved.
- **Starter library**:
  - **external**: `khronos_lantern`, `khronos_water_bottle` (CC0, Khronos glTF Sample Assets, verified per model);
  - **original procedural**: 9 characters, 8 environments, 20 props;
  - **font**: Poppins (OFL-1.1, license text in `assets/fonts/OFL-Poppins.txt`).
  - Nothing was bulk-downloaded.
- **Import pipeline**:
  1. sha256 and duplicate detection (same hash under another key → rejected as a duplicate);
  2. glTF Transform inspection (meshes, triangles, textures, animations, bounds; rejects >500k triangles or >60 MB);
  3. optimisation (dedup, prune, weld, resample, pivot to bottom-centre on the floor, textures → WebP ≤1024 px);
  4. thumbnail (GLB rendered by the Standard backend; procedural assets rendered by resvg);
  5. registration in `assets` / `characters`.
- **Scale and orientation**: GLBs are pivoted to the floor and fitted to `targetHeightPx` at render time. Assets whose up-axis looks like Z are flagged (`upAxisGuess`) for review.
- **Blender stays optional**: nothing in the pipeline requires it.
- **Adding an asset**:
  1. download it yourself under the provider's terms;
  2. place it and its license evidence under `assets/`;
  3. add a manifest entry;
  4. run **Re-import library** (owner) in the dashboard.
