# Mathlib City backend parity

Mathlib City is a headless backend for every module in the pinned Mathlib snapshot. Its data features were compared against `site/city.js`, `site/app.js`, the shared model modules, and the extraction/query/diff scripts. Physlib's renderer, layouts, HTML, CSS, controls, scene and visual assets are unchanged.

## Feature audit

| Physlib capability | Mathlib implementation |
| --- | --- |
| Revision-pinned module extraction and source import evidence | `extract-mathlib.mjs`; full snapshot, root module included; existing pin/toolchain/clean-checkout validation |
| Full module inventory, imports, importers and external/unresolved references | `createMathlibCity`; adjacency indexes, distinct diagnostics and artifact export |
| Source links at the indexed revision and line | Module and declaration details; floor inspection |
| Folder explorer, district grouping and module sizes | Full directory hierarchy, shared `buildDistricts`, source line counts |
| File import paths in both directions | `dependencyPath(from,to,'imports'|'importers')` and transitive closure |
| API maps and file references | `maps`, module `maps`, shared `relations`; empty when Mathlib has none |
| Source floors and logarithmic building height | Shared `buildFloorIndex`; source range imports and links in `inspectFloor` |
| Declaration floors, signatures, kinds, docstrings, source locations | Validated declaration companion snapshot and shared floor adapter |
| Declaration search and kind filters | Indexed per-module/global search, pagination, explicit coverage |
| Declaration prerequisites and dependents, including external targets | `declarations.detail`; full recorded incoming/outgoing edges, external names distinguished |
| Shortest declaration paths and bounded dependent traversal | Shared `createDeclarationPathIndex`, `findDeclarationPath`, `findDeclarationDependents` |
| Partial Physlib-to-Mathlib declaration relationships and reverse target lookup | Optional validated `{physlib,bridge,pilot}`; `pilotNeighborhood` returns both endpoints and original statement/value kinds |
| Physlib-to-Mathlib module bridge | Optional paired bridge with exact source/toolchain and reference-completeness checks |
| Module similarity clusters | Shared `clusterModules`, exposed lazily through `clusters()` and JSON API |
| Module and declaration snapshot comparisons | Shared comparison functions via `compare`; existing diff CLIs accept Mathlib data, including sharded declaration manifests |
| Validation, provenance and coverage failure handling | Module/declaration validators; stale or corrupt companion data fails loading; no silent fallback from a broken manifest |
| Reproducible extraction and packaged data | Batched Lean exporter, hashed reusable shards, atomic manifest/artifact replacement, shard-aware packaging |
| Automated backend build | Manual `Mathlib City backend` GitHub Actions workflow; uploads backend data without deploying UI |

Camera movement, visual geometry, streets, rivers, collision meshes, GPU resources, browser state, screenshot/animation capture and frame-rate benchmarking belong to the presentation runtime. They are outside this headless backend. No frontend or Mathlib rendering route was added. Topic labels and API maps are source facts; physics-specific maps are not invented for Mathlib.

## Generate declaration data

After generating `site/data/mathlib.json` and checking out its exact revision:

```sh
cd .physlib-source/.lake/packages/mathlib
lake exe cache get
cd ../../../..
node scripts/extract-mathlib-declarations.mjs
node --max-old-space-size=12288 scripts/build-mathlib-city.mjs
node --max-old-space-size=12288 scripts/serve-mathlib-city.mjs
```

For an independent Mathlib checkout, `node scripts/extract-mathlib-library.mjs /path/to/mathlib4 site/data/mathlib.json` generates the full module snapshot without Physlib. It uses the same scanner, clean-checkout checks and revision/toolchain metadata. Independent snapshots do not claim a Physlib pairing; use the existing paired extractor when generating a Physlib bridge.

Use the Lean toolchain in the snapshot. If it is not the default, set `LEAN_BIN` and `LAKE_BIN` to its executables, or pass `--lean` and `--lake`. Commands are also valid from any shell with the correct toolchain selected. Extraction positional arguments are `[mathlib-checkout] [module-snapshot] [declaration-output]`. The default output is `site/data/mathlib-declarations.json`.

The default extraction selects **all** modules from the source snapshot, including zero-declaration modules. It builds the required import roots once, checks that they cover the requested modules, then imports the pending modules in one Lean process. Output is split into bounded shards for adaptation and validation. The Lean exporter enumerates every kernel constant owned by the requested modules, including private and generated constants, and records Lean-printed signatures, docstrings and source lines when available. Coverage `complete` means complete enumeration of those compiled kernel constants, not one record per source command or a claim of semantic dependency completeness.

References in constant types are `statement` edges. References in theorem values are `proof` edges. References in definition/opaque values are `unspecified` edges to preserve the existing dependency-kind contract. Edges point from the dependent declaration to the prerequisite. They are direct expression references, including references through generated helpers; imported constants outside the selected modules remain unindexed target names. Reachability does not establish breakage. Source lines may be absent for generated constants, and a signature can be null if Lean cannot print it.

`--module Mathlib.Algebra.Group.Basic` selects a smaller run; repeat `--module` for multiple files. `--batch-size 64` controls shard size and adaptation memory. `--multi-pass` also builds and imports modules in batches when a single whole-library Lean environment would use too much memory; this repeats dependency loading and is slower. Empty umbrella modules are checked at every serialized visibility level before skipping their imports in small batches. `--skip-build` uses existing artifacts without build verification and always marks coverage **partial**. Such data is never presented as a freshly verified whole-library extraction.

Extraction writes a manifest and `.json.shards/` directory alongside it. Each shard has a hash and provenance; checkpoints are reused only for the same revision, toolchain, extractor/adapter code, selected modules and build mode. A failed run leaves the previous manifest intact. Repeating the same command resumes completed batches. Keep the manifest with its referenced shards when moving data; `package-mathlib-city.mjs` copies and verifies them. Obsolete checkpoint shards are not packaged.

Complete single-pass Lean output is also preserved in a hashed `.raw/` cache, so an adaptation failure can be repaired without rerunning the expensive Lean export. Raw-cache identity depends on the Lean exporter, revision, toolchain, module selection and build mode; adapter changes can reuse it. This local cache is not packaged. The NDJSON reader splits only on LF and preserves Unicode U+2028/U+2029 inside signatures and documentation.

`node scripts/package-mathlib-city.mjs` creates a separate runnable Node package at `dist/mathlib-city-backend`, containing backend code, module data and declaration data. It includes no HTML, CSS, WebGL code or external npm dependencies. Run `npm start` inside that directory, or run its scripts directly. The city artifact can be regenerated there with `npm run build`. Existing Physlib frontend packaging excludes this large dataset and is unchanged.

The loader supports both existing monolithic declaration snapshots and sharded manifests. Shards avoid a single JSON string exceeding V8's size limit; artifact/HTTP output is streamed. Serving the full library still builds in-memory dependency indexes, so allow sufficient RAM and a larger Node heap for large snapshots.

## Backend queries

All routes are read-only GET requests under `/api/mathlib-city`:

| Route | Query parameters |
| --- | --- |
| `/declarations` | `q`, `module`, `kind`, `offset`, `limit` (1–1000) |
| `/declaration` | `id` |
| `/declaration-relations` | `module`, `direction=dependencies|dependents|both`; declaration edges projected to their known modules, unindexed targets explicit |
| `/declaration-path` | `from`, `to`, `direction=dependencies|dependents`, `limit` (default 2000) |
| `/declaration-dependents` | `id`, `depth` (default 2), `limit` (default 100) |
| `/floor` | module `id`, zero-based `index` |
| `/relations` | module `id`, `limit`, `mapLimit` |
| `/maps` | none |
| `/clusters` | none |
| `/pilot` | declaration/target `id` |
| `/path` | `from`, `to`, `direction=imports|importers` |

The existing summary route now includes declaration availability and complete/partial/unavailable module counts. The complete city artifact preserves declarations, dependency edges, coverage, provenance and optional bridge/pilot data. Missing declarations return 404; path/dependent results retain the shared `missing`, `no-path`, `truncated`, `found`/`ok` statuses.

To include paired Physlib data without any UI changes:

```sh
node --max-old-space-size=12288 scripts/build-mathlib-city.mjs --physlib site/data/graph.json --bridge site/data/mathlib-bridge.json --pilot site/data/city-declarations.json
node --max-old-space-size=12288 scripts/serve-mathlib-city.mjs --physlib site/data/graph.json --bridge site/data/mathlib-bridge.json --pilot site/data/city-declarations.json
```

The pilot is optional and remains partial. It cannot be used without both paired module snapshots and the bridge.

## Verification

```sh
node --test test/mathlib-city.test.mjs test/mathlib-declarations.test.mjs test/mathlib-parity.test.mjs
node scripts/validate-declarations.mjs site/data/mathlib.json site/data/mathlib-declarations.json
node --max-old-space-size=12288 scripts/audit-mathlib-city.mjs
node scripts/declaration-query.mjs site/data/mathlib.json site/data/mathlib-declarations.json <declaration-id>
node scripts/diff-declarations.mjs old-mathlib.json old-declarations.json site/data/mathlib.json site/data/mathlib-declarations.json
```

Set `LEAN_BIN` for the real-Lean integration test; otherwise that one test is explicitly skipped. Regression tests compare declaration searches, neighborhoods, path and dependent results with Physlib's existing shared functions, and cover reverse file paths, maps, source/declaration floors, bridge/pilot validation, artifact loading, shard integrity and packaging, HTTP queries, cycles and unavailable data.

The audit command requires complete declaration coverage for every module, exercises the JSON API with real proof dependencies, source/declaration floors and reverse module paths, then writes the city artifact and a small `.audit.json` evidence file. It accepts the same source/output paths and optional Physlib/bridge/pilot flags as the city builder. The backend workflow runs this acceptance check before uploading data.

## Verified whole-library snapshot

On 10 December 2026, the local acceptance check passed against Mathlib revision `56a005855ea17e0b0958f73ec801ae140b0a1679`, Lean `4.35.0`, paired with Physlib revision `4e2182f2b6f0a54207a2fa62002c264217f875d6`.

| Check | Result |
| --- | --- |
| Module coverage | 8,625 complete; 0 partial; 0 unavailable |
| Kernel declarations, including private/generated constants | 585,358 |
| Recorded declaration dependencies | 25,615,091 |
| Statement/type references | 9,702,231 |
| Theorem-proof references | 13,708,240 |
| Other value references (`unspecified`) | 2,204,620 |
| Internal module imports | 32,015 |
| Districts / folders | 614 / 1,215 |
| Unresolved local module imports | 0 |
| Paired Physlib file imports / pilot declaration edges | 1,502 / 43 |
| Full regression suite | 116 passed; 0 failed; 0 skipped |
| Real-data JSON API acceptance checks | Passed |

The generated files are `site/data/mathlib-declarations.json` with its 34 referenced shards, `site/data/mathlib-city.json`, and `site/data/mathlib-city.json.audit.json`. A runnable package is staged at `dist/mathlib-city-backend`. Generated datasets are ignored by Git and can be reproduced with the commands above. Independent source extraction was also compared against the paired snapshot: all module records, import evidence, source line counts and counts matched exactly.

## Integration with current master

This companion was originally developed against local application revision `95cda3c7e1937a8b122e4fff13ef1ad829a12300`. The pinned whole-library evidence above is unchanged. For publication, only backend code/tests and scope documentation were applied to current master `dc3edc8997f5cbe2927f0e7350c7c6818c1ee9cf`: all 199 tests passed, asset validation passed, and the existing frontend bundles built successfully. The current Geneva UI, static packaging and deployment workflow are unchanged. This optional in-memory service does not claim to implement the planned canonical SQLite K0–K7 workstream or to replace the newer Physlib native metadata interface.
Packaged Chromium smoke also passed all eight phases using fixture Physlib revision `4e2182f2b6f0a54207a2fa62002c264217f875d6`, its 27,484-command partial lexical inventory and revision-pinned evidence. Optional elaborated/native companions were absent in this fixture browser check; these are fixture results, not new production metrics.
