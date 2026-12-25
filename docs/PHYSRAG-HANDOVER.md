# PhysRAG integration handover

This is an offline declaration-graph export and reader, with no frontend, database, adjacency index, embeddings or PhysRAG modifications. Existing Physlib visuals and the earlier verified Mathlib snapshot are preserved. This contract is independent of the planned K0–K7 SQLite implementation.

## Frozen selection and compatibility

`config/physrag-frozen-v1.json` records PhysRAG's frozen evaluation selection, read at PhysRAG commit `b65c24b0d139141007e3024bff1feb500ac64887`:

| Library | Revision | Lean |
| --- | --- | --- |
| Mathlib | `e97ceade1435e4c0bcdcc604f771a524fa375b94` | `4.37.0-rc2` |
| Physlib | `22985cd1281c320ebf6a3dc30a2032c5b55ae83d` | `4.36.0` |

These are **independent snapshots**, not a combined Lean environment. Physlib builds against Mathlib `fc4f59e577feb1a4956671bc04ac18aaaf8cd842`, not `e97ceade…`. Physlib→Mathlib references carry the dependency revision and environment identity. Never relabel them to join the independently selected Mathlib graph. A dependency-compatible collection additionally requires matching dependency environment identity and toolchain.

Environment IDs are SHA-256 over UTF-8 canonical JSON: recursively sorted object keys, no whitespace; `{version:1,repository,revision,toolchain,dependencies:[{name,repository,revision}]}`, dependencies sorted by ASCII name. `lakeManifestSha256` records the original lock bytes separately. Unknown package ownership remains unknown.

## Download and status

The `Mathlib City backend` workflow publishes immutable [GitHub Releases](https://github.com/Sudo-RR/Physlib-knowledge-graph/releases). Frozen tags are `city-frozen-v1-m<FULL_MATHLIB_SHA>-p<FULL_PHYSLIB_SHA>`. Each release contains two tar.gz libraries, per-archive checksums, receipts, `bundle.json`, worker image IDs and `SHA256SUMS`. No `--clobber`, mutable latest asset or frozen-release cleanup is used. Routine weekly head snapshots use `city-upstream-*`; historical runs use `city-historical-*`. Change artifact version to publish a corrected export without replacing history.

Published and download-verified on 10 December 2026: [frozen v1 release](https://github.com/Sudo-RR/Physlib-knowledge-graph/releases/tag/city-frozen-v1-me97ceade1435e4c0bcdcc604f771a524fa375b94-p22985cd1281c320ebf6a3dc30a2032c5b55ae83d). Download both library archives, `bundle.json` and `SHA256SUMS` there. Each library includes its upstream license, schema and Python reader. All published checksum entries were verified after download; the Mathlib archive came from the matching Actions artifact and matched the release checksum exactly. No frozen-index join coverage is claimed; see the separate blocker below.

## Optional PhyslibFrontier library

A `historical` run can also take `frontier_revision`, a full PhyslibFrontier SHA. It adds a third library, `frontier`, to the release, and `-f<FULL_FRONTIER_SHA>` to its tag. There is no frontend for it, and the frozen and weekly profiles are unchanged. Frontier is fetched from `https://frontier.physlib.io/PhyslibFrontier`, its official host, and built in the same networkless worker.

Frontier's links into Physlib and Mathlib carry the revision and environment ID of the dependencies it was built against. The three libraries are always aligned: the Mathlib and Physlib revisions come from Frontier's `lake-manifest.json`, and `mathlib_revision` and `physlib_revision` are ignored. Before publishing, `tools/assemble_graph_bundle.py` refuses the bundle unless the revisions, environment IDs and Lean toolchain all match. Its mode is `dependency-compatible`.

Not measured yet: no Frontier extraction has run.

## Measured frozen extraction

[Run 48611496467](https://github.com/Sudo-RR/Physlib-knowledge-graph/actions/runs/48611496467) uses City commit `2b28ca2437f8d7aae920301932479a55cb9d5a09`. Both library builds, full extraction, offline validation, packaging, upload and the separate release publisher succeeded. Mathlib job: 17m7s; Physlib job: 1h3m47s; publisher: 59s. The earlier verified Mathlib `56a005855ea17e0b0958f73ec801ae140b0a1679` snapshot and its running backend were preserved.

| Measurement | Mathlib | Physlib |
| --- | ---: | ---: |
| Complete modules | 8,755 / 8,755 | 1,707 / 1,707 |
| Kernel declarations | 602,424 | 62,484 |
| Direct references | 26,505,211 | 5,195,882 |
| Internal references | 19,431,733 | 650,467 |
| External references | 7,073,478 | 4,545,415 |
| Unresolved references | 0 | 0 |
| Offline build, scan, export and adaptation wall seconds | 748.725118324 | 3671.364377122 |
| Largest child peak RSS, bytes | 12,165,103,616 | 8,704,798,720 |
| Container memory peak, bytes (includes file cache) | 13,958,643,712 | 10,523,504,640 |
| Compressed archive bytes | 239,060,776 | 53,486,929 |
| Uncompressed data-file bytes | 10,330,869,112 | 2,070,793,493 |

Mathlib kernel kinds: 120,407 definitions; 467,811 theorems; 4,204 inductives; 5,248 constructors; 4,210 recursors; 544 opaques; no axioms or quotient constants owned by these modules. Type references: 7,948,300 internal / 2,104,936 external. Proof references: 10,099,647 internal / 4,099,231 external. Other value references: 1,383,786 internal / 869,311 external. All three unresolved categories are zero.

Mathlib metadata: 92,330 private; 263,619 generated indicators; 351,445 exact source ranges; 602,344 available signatures (80 unavailable); 96,212 nonempty docstrings. These are kernel-constant counts, not lexical source-command counts or proof-review claims. Full byte-precise receipts accompany the artifacts.

Physlib kernel kinds: 12,781 definitions; 48,499 theorems; 371 inductives; 443 constructors; 371 recursors; 15 opaques; 4 axioms; no owned quotient constants. Type references: 266,831 internal / 1,554,476 external. Proof references: 315,458 internal / 2,708,632 external. Other value references: 68,178 internal / 282,307 external. All three unresolved categories are zero. Metadata: 11,351 private; 30,787 generated indicators; 32,124 exact source ranges; all 62,484 signatures available; 18,998 nonempty docstrings. This is not an axiom-free or reviewed-proof claim.

Archive SHA-256: Mathlib `c186d343039d1366d6eaecc8d88ca0a8b4e84835c911463817ef5c8d03d5cc5a`; Physlib `9f110eec8bae2d18e314326b1aee54c13522d2912108a5655384e9c1d2eacaad`. The receipts include manifest hashes, exact environment identities, source lock hashes and the resource-measurement methods.

Downloaded archive smoke checks used each archive's bundled Python reader, verified the first shard (Mathlib: 1,023 declarations / 38,105 references; Physlib: 684 / 46,145), and queried exact private names with matching owner paths, available signatures and separate type/proof references. Mathlib query: `_private.Mathlib.Algebra.AddConstMap.Basic.0.AddConstMapClass.map_add_nat'._simp_1_1` (29 outgoing references). Physlib query: `_private.Physlib.ClassicalFieldTheory.GaugeTheory.LocalGaugeData.Basic.0.LocalGaugeData.iteratedDeriv_bracket._abel_1_1` (97). This was a local sample smoke; full-library counts/checksums/coverage and shard consistency were validated in CI before publication.

Code validation: full 201-test repository suite with Lean 4.36 and localhost API checks; subsequent focused offline/environment/package checks, including six Python corruption/publication tests; real exporter fixtures on Lean 4.35 and 4.36; native full extraction on 4.37.0-rc2 and 4.36; asset validation and all three frontend builds; all eight Chromium smoke phases against the existing `4e2182f2b6f0a54207a2fa62002c264217f875d6` fixture. Fixture visual metrics are not production measurements. No frontend source or Physlib deployment workflow changed.

The first run `48607139720` completed the same Mathlib declaration/reference inventory and offline validation, then failed while writing metrics because container UID 1000 differed from the runner UID. The corrected run transfers ownership of only the dedicated output subtree before packaging. The superseded run was cancelled; it produced no release. No extraction limits or integrity checks were relaxed.

## Offline consumption

Download `bundle.json`, `SHA256SUMS` and both archives from the same release. Verify `sha256sum -c SHA256SUMS` with all listed assets present. Extract both archives into the directory containing `bundle.json`. They expand into separate `<source>-<revision>/` directories. Review archive entries before extraction if downloading from an untrusted mirror. `open_bundle` verifies manifest checksums and environment identities; shard iteration verifies bytes before yielding data. Exhaust the iterator to validate totals and complete coverage.

```python
import sys
sys.path.insert(0, 'mathlib-e97ceade1435e4c0bcdcc604f771a524fa375b94/sdk')
from physrag_artifacts import open_bundle, iter_shards
bundle = open_bundle('bundle.json')
for source, library in bundle['libraries'].items():
    for shard in iter_shards(library['manifest'], revision=library['revision']):
        for declaration in shard['declarations']:
            key = (source, library['revision'], declaration['id'])
            # Stream into the consumer's own ID/adjacency representation.
        for edge in shard['dependencies']:
            pass  # edge['referenceKind']: type, proof, value
```

Python 3.10+ standard library only. The JS equivalent is `iterateDeclarationShards` in `scripts/declaration-artifacts.mjs` (Node 22+). Readers retain one shard at a time, default maximum 256 MiB, with checksums, byte limits, safe relative paths, matching provenance, disjoint module coverage and total counts. They create no global adjacency structure. Parsing JSON has overhead beyond its byte size; consumers can discard each shard immediately. The existing opt-in HTTP backend still supports full in-memory queries; it is unnecessary for PhysRAG.

## Contract and semantics

Machine schema: `schemas/city-declaration-graph-v1.schema.json`; contract `city-declaration-graph` version 1. Historical container name `mathlib-declaration-manifest` is retained for both libraries; use `source.sourceId` to identify the source. Major semantic changes require a new contract version; additive metadata preserves the legacy API.

`declarations.json` holds source provenance, explicit module coverage, totals and ordered checksummed shard descriptors. `modules.json` separately records source-scanned module imports, API maps and external imports. Module imports are **not** declaration dependencies.

Declarations include exact Lean `id`, owning module/path/directory, namespace, legacy UI kind, exact kernel `upstreamKind`, pretty-printed signature (`statement`, nullable on printer failure), docstring (nullable), source range (nullable), private/generated indicators and `valueAvailable`. Exact ranges use 1-based lines and 0-based columns from Lean's declaration-range extension; `line` is a legacy convenience. No ranges or signatures are invented. `userNamespace` is diagnostic only; private names are never demangled for joins. `generated` uses missing exact range or Lean internal-detail name: this is an indicator, not an exhaustive source-command origin classification. Public `to_additive` output can have ranges. Missing metadata does not imply false, unproved or unusable.

Example declaration (illustrative, not a production measurement):

```json
{"id":"Probe.value","module":"Mathlib.Probe","path":"Mathlib/Probe.lean","directory":"Mathlib","namespace":"Probe","kind":"definition","upstreamKind":"definition","statement":"Probe.value : Nat","docstring":null,"private":false,"generated":false,"generatedIndicatorMethod":"exact-range-or-internal-user-name","sourceRange":{"line":3,"column":0,"endLine":3,"endColumn":26},"valueAvailable":true}
```

Each edge is a distinct `(from,to,referenceKind)` direct constant reference in an elaborated expression. `type` means declaration type; `proof` means theorem value; `value` means other available values. Legacy `kind` remains `statement`, `proof`, `unspecified` respectively. These are direct expression references, not transitive logical necessity or textual imports. Multiple occurrences are deduplicated. A target can occur in both type and proof. Axioms and other declarations without values have no body edges; `valueAvailable` distinguishes absence from an empty body-reference set.

Edges retain exact target names. `targetScope` is internal, external or unresolved; `targetResolved` says whether Lean knew the constant. Ownership can still be unavailable even for resolved builtins. External Physlib→Mathlib targets carry the locked Mathlib revision/environment; other external owners carry module and null source/revision rather than guessed identities. Unresolved targets remain edges. Full coverage means all kernel constants owned by every inventoried module were exported after a successful build; it does not mean every source command is a constant or every external package was indexed.

## Exact PhysRAG joins and current blocker

PhysRAG rows in `records.json` are `[source,path,line,kind,name]`. Join only exact `(source, pinned revision, qualified name)` and separately report path disagreement. Do not join lexical IDs, normalize case, strip `_private`, or guess a declaration from a line. `tools/check_physrag_join.py --bundle bundle.json --index INDEX_DIRECTORY` checks frozen digest, source revisions and records checksum before measuring matches, missing names, duplicate rows and path mismatches.

The required index is digest `sha256:779ff9e4ce93e7b69ac60d815927a16c05bc1404916b8398179eefb6df6195c8`, 278,391 rows. It is **not available among PhysRAG's current releases or Actions artifacts**. The downloaded `lookup-index` artifact from run `48094416458` instead has digest `5235f2f1b747eb1f7cb78dff250d82f76f99f01baee776494d68d8156b58d24b` (292,648 rows); `lookup-release` from run `48367678570` has digest `d6e80c81767223ccf187049fdbee7a672ef84f618d57d07441190761da17e0bd` (279,124 rows). Both use different revisions. No full frozen-index join count is claimed. Supply the exact frozen `manifest.json` and `records.json` to unblock it; rebuilding a current index is not equivalent.

City includes generated/private kernel constants absent from lexical rows. PhysRAG includes lexical and `to_additive` records that may require explicit missing-name handling. Its `PhyslibAlpha.Mathematics.TauCeti` exclusion remains a consumer policy; this export does not widen that policy or execute a PhysRAG ingestion.

## Regeneration and security boundary

```sh
gh workflow run mathlib-city-backend.yml --ref master -f profile=frozen -f artifact_version=v1
# Historical independent pins:
gh workflow run mathlib-city-backend.yml --ref master -f profile=historical -f mathlib_revision=FULL_SHA -f physlib_revision=FULL_SHA -f artifact_version=v1
```

The Linux worker uses a digest-checked Elan 4.5.0 installer, the selected source's toolchain and locked dependencies. Preparation fetches official pinned sources and upstream executable caches inside an unprivileged container. Extraction uses a fresh container with network disabled, dropped capabilities, no-new-privileges, read-only root/code, bounded memory/processes, and only a dedicated scratch mount. No token, Docker socket, host home or credential directory is passed inside. Runtime probes check UID/capabilities, network and writable boundaries. Cache content and initializers are executable upstream inputs; isolation limits effects, it does not certify cache correctness. The image ID and source/lock/extractor hashes are recorded. Online preparation necessarily permits upstream network access. Containers share the runner kernel; this is not a VM/sandbox security proof.

Extraction jobs have read-only repository permission and no persisted checkout credentials. A separate clean publisher alone receives contents-write permission; it hashes/packages whitelisted data and never imports Lean or runs extracted code. Publication requires full built coverage and offline consistency validation. Standard public GitHub-hosted runners and Releases require no paid infrastructure. Local Windows has no Docker installed; production extraction runs in the isolated Linux workflow rather than importing new initializers on the user's host.

`measurements.json` records actual extraction wall time, Linux largest-child peak RSS (not aggregate memory), and cgroup memory peak when exposed (includes file cache). Preparation and compression are not included in extraction time. Receipts report actual compressed archive size and sum of uncompressed data-file bytes (SDK/tar headers excluded). Unknown measurements remain null. Validation tests cover real Lean metadata, Unicode NDJSON, readers, hashes, environment boundaries and API regression. No frontend files are changed.
