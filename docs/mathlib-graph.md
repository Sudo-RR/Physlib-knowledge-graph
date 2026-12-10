# Mathlib module data — current scope

## Optional headless Mathlib City backend

A separate Node API now indexes the complete pinned Mathlib module snapshot and can load a build-verified kernel declaration inventory with direct statement/proof/value references. It has no frontend and is excluded from the Physlib Pages package. The current visual interface remains scoped as described below. See [backend parity, extraction, API and verification](mathlib-backend-parity.md). Generated multi-gigabyte datasets remain ignored; the manual `Mathlib City backend` workflow reproduces and uploads them separately.

## Current Physlib interface

Mathlib is not rendered as an underground or global city. Each source complex has a local station; cyan utility paths represent actual explicit direct module imports, with role links derived from cited source modules. Macro/meso cap visible paths and preserve beacons; selected complex shows exact local role links. Full Mathlib is not indexed by this interface. The scoped module data and elaborated external declaration targets are separate evidence types.

Generate with the pinned Mathlib checkout and `npm run build:mathlib` as in [Development](DEVELOPMENT.md). Artifacts `mathlib.json` and `mathlib-bridge.json` are generated. Native direct constant refs may mention external constants; inspect provenance and coverage, not inferred proof dependency. See [Architecture](ARCHITECTURE.md) and [Handover](HANDOVER.md). [Historical Mathlib viewer notes](https://github.com/Sudo-RR/Physlib-knowledge-graph/blob/2c12d5d21022a09fe9ff50e85195958e8adea569/docs/mathlib-graph.md) are archived.
