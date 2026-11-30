# Scene Description Language (SDL)

> **Status: design only. Not implemented yet** (Phase 3 schema, Phase 4 compiler). The `storyboards` and `scenes` tables already exist.

## Principles

1. Storyboards are **data, never code**. The AI writes JSON. A strict zod schema in `@tkt/scene-schema` validates it, and the deterministic engine interprets it. Nothing in a storyboard is ever evaluated or executed.
2. Every reference is checked against registries before rendering: `assetId` against `assets` (status `approved`), `action` against the engine's action allowlist, `camera.preset` and `lighting.preset` against the engine's preset lists.
3. Timing is frame-based and comes from measured narration (`durationSource` points to a narration segment; FFprobe gives the real duration).
4. **One schema for every render preset** (`lite`, `standard`, `cinematic`; ARCHITECTURE.md D14). A backend that cannot draw a feature (e.g. a 3D environment in `lite`) falls back to its 2.5D equivalent (a parallax backdrop) and never rejects the storyboard.
5. Positions are clamped to the environment's walkable bounds. Characters must stay inside the camera's safe area for 9:16.

## Draft shape (from spec §8)

```json
{
  "sceneId": "TKT-001-S01",
  "environment": "historical_city",
  "durationSource": "narration_001",
  "characters": [
    { "assetId": "character_001", "position": [0, 0, 2], "costume": "historical_formal",
      "action": "inspect_document", "expression": "surprised" }
  ],
  "props": [{ "assetId": "wooden_desk", "position": [1, 0, 0] }],
  "camera": { "preset": "cinematic_push_in", "target": "character_001" },
  "lighting": { "preset": "warm_cinematic" },
  "transition": "cut",
  "soundEvents": []
}
```

The full field list, allowlists and validation error format will be written here when the schema is implemented.
