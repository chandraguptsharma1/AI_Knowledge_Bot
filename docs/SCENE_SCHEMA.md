# Scene Description Language (SDL v2)

> **Status: implemented and in production use** (`packages/engine/src/schema.ts`, compiler `compiler.ts`). The AI Storyboard Director currently emits the older v1 *vocabulary* storyboard, which isn't render-ready. Render-ready v2 packages are attached by a human through `POST /api/productions/:id/package`. Switching the Storyboard Director to emit v2 directly comes next, once AI credentials allow live testing.

## Principles

1. **Data, never code.** zod validates the storyboard and the deterministic compiler interprets it. Nothing in it is ever evaluated or executed.
2. **Every reference is checked before rendering**: cast → character library, environment, props (procedural or approved registry assets), action targets, camera targets, sounds and music.
3. **Times inside a scene are fractions (0–1)** of that scene's length. The length itself comes from the *measured* narration (FFprobe), so storyboards stay valid when narration timing changes.
4. **Positions are stage pixels** on a 1080×1920 design canvas. Every output resolution renders the same composition.
5. **One schema for every preset** (`lite`, `standard`, `cinematic`). A preset that can't draw something natively, such as a GLB in Lite, uses the asset's declared 2D fallback, or the scene becomes an exception.
6. **Frames are pure functions** of `(spec, timeline, frame)`. There's no randomness or clock time, so the same input gives byte-identical output; this was verified with two separate full productions that produced the same SHA-256.

## Document

```jsonc
{
  "schemaVersion": "2.0",
  "id": "turing-1936",
  "title": "The Machine That Didn't Exist",
  "period": "1930s",                    // accuracy guard for environments/props ("any" disables)
  "preset": "lite",                     // optional; default = setting render.preset
  "cast": [{ "id": "alan", "character": "professor_1930s", "name": "Alan Turing (stylised)" }],
  "captions": { "position": "top", "accent": "#f2b84b", "burnIn": true },
  "music": { "asset": "<registry music key>", "volume": 0.25 },   // optional
  "scenes": [{
    "id": "S02",
    "segmentIds": ["n2"],               // narration segments covered, in order
    "durationSeconds": 3,               // only when the scene has no narration
    "environment": "vintage_office",
    "lighting": "warm",                 // day | warm | night | dramatic | cool
    "camera": { "preset": "medium", "target": "alan" },
    "characters": [{
      "castId": "alan", "x": 400, "facing": "right", "scale": 1, "expression": "determined",
      "layer": "front",                 // or behind_props
      "actions": [{ "action": "write", "start": 0.05, "end": 0.95, "target": "desk" }],
      "expressions": [{ "expression": "surprised", "at": 0.5 }]
    }],
    "props": [
      { "id": "desk", "asset": "desk", "x": 720 },
      { "id": "paper", "asset": "paper", "on": "desk", "x": 610 },
      { "id": "lamp", "asset": "lamp", "on": "desk", "x": 880, "animate": { "animation": "glow", "start": 0, "end": 0.2 } },
      { "id": "phone", "asset": "telephone", "on": "desk", "x": 760, "essential": false, "alternatives": [] }
    ],
    "diagrams": [{ "type": "label", "text": "On Computable Numbers", "x": 640, "y": 700, "start": 0.3, "end": 1, "pointTo": [610, 1200] }],
    "transition": "fade",               // cut | fade | dip_to_black | wipe | slide
    "sounds": [{ "sfx": "<registry sfx key>", "at": 0.4, "volume": 0.8 }]
  }]
}
```

## Allowlists (generated from the implementation: `GET /api/engine/capabilities`)

| Kind | Values |
|---|---|
| Characters | `alex`, `maya`, `dr_ada`, `victor`, `edwin`, `ines`, `sam`, `nova`, `professor_1930s` |
| Actions | `idle`, `walk`, `run`, `sit`*, `stand_up`, `point`, `think`, `look_left`, `look_right`, `look_up`, `nod`, `shake_head`, `explain`, `talk`, `wave`, `surprise`, `celebrate`, `fear`, `hold`, `read`, `write`*, `type`*, `pick_up`, `shrug` (\* needs a `target` prop with a surface) |
| Expressions | `neutral`, `happy`, `excited`, `surprised`, `concerned`, `fear`, `confused`, `thinking`, `sad`, `determined` (plus deterministic per-identity blinking and gaze) |
| Cameras | `static`, `establishing`, `medium`, `closeup`, `push_in`, `pull_back`, `track_horizontal`, `track_vertical`, `object_focus`, `reaction_closeup`, `parallax_drift` |
| Environments | `vintage_office`, `laboratory`, `historical_street`, `modern_city`, `simple_house`, `outdoor_landscape`, `space`, `classroom` |
| Props (procedural) | `desk`, `chair`, `paper`, `book`, `newspaper`, `lamp`, `telephone`, `typewriter`, `computer`, `microscope`, `flask`, `money`, `car_vintage`, `locomotive`, `door`, `window`, `globe`, `blackboard`, `crate`, `tape_machine`, plus approved registry GLBs (`khronos_lantern`, `khronos_water_bottle`) |
| Prop animations | per prop, e.g. `glow`, `ring`, `typing`, `screen`, `bubble`, `float`, `drive`, `steam`, `open`, `spin`, `spin_in`, `scroll`, `flutter` |
| Diagrams | `title`, `label`, `counter`, `timeline`, `year_badge`, `arrow` |

Labels and arrows anchor to scene positions, are projected through the camera, and are clamped inside the frame. Titles, counters, timelines and year badges sit in screen space.

## Validation and missing assets

The compiler raises `CompileError` with one issue per problem. Codes:

`SCHEMA`, `UNKNOWN_CHARACTER`, `UNKNOWN_CAST`, `DUPLICATE_ID`, `UNKNOWN_ENVIRONMENT`, `PERIOD_MISMATCH`, `MISSING_ESSENTIAL_ASSET`, `UNLICENSED_ASSET`, `BAD_REFERENCE`, `ACTION_NEEDS_TARGET`, `UNSUPPORTED_ANIMATION`, `UNSUPPORTED_PRESET`, `OVERLAPPING_ACTIONS`.

When a requested prop is missing or unusable, the compiler tries these in order:

1. an explicitly listed `alternatives` entry that is approved and period-correct;
2. the asset's declared 2D fallback, when the preset can't draw its format (`lite_fallback`);
3. for non-essential props only: a period-correct procedural prop sharing the primary tag (`procedural_replacement`), or dropping the prop (`dropped_non_essential`);
4. otherwise a **scene exception**: the Asset Manager stores the issues in `scene_exceptions` and the production moves to `NEEDS_MANUAL_REVIEW`.

Essential props are never silently replaced. Every substitution is recorded in the compiled plan artifact and counted in the QA report. For example, a `computer` in a `1930s` story is rejected with `PERIOD_MISMATCH` (unit-tested).
