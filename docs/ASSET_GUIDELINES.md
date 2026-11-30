# Asset Guidelines

> **Status: policy defined, importer not implemented yet** (Phase 4). The `assets`, `asset_licenses`, `characters`, `animation_clips` and `asset_usage` tables exist. Seeded licenses: `CC0-1.0`, `CC-BY-4.0`, `original`, `public-domain`, and `CC-BY-NC-4.0` (flagged as not allowed for commercial use).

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
