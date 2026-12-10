# Documentation index

Use the following as the **current** documents. The active issue queue is GitHub Issues, not an old milestone plan.

| Document | Role |
|---|---|
| [Handover](HANDOVER.md) | Verified review release, current capabilities, limitations and next work |
| [Architecture](ARCHITECTURE.md) | Data flow, code map, generated artifacts, compatibility boundary |
| [Development](DEVELOPMENT.md) | Local setup, test and release procedures |
| [Art](ART-ROADMAP.md) | Current visual contract and acceptance |
| [Integration](INTEGRATION-ROADMAP.md) | Proposed formalisation and interoperability programme |
| [Knowledge base](KNOWLEDGE-BASE.md) | Proposed K0–K7 schema and query design |
| [Backlog](BACKLOG.md) | Issue mapping and review/implementation state |
| [Module graph contract](graph-data-contract.md) | Implemented graph.json schema (not all companion schemas) |
| [Asset provenance](../THIRD_PARTY_ASSETS.md) | Third-party licensing/attribution |

## Historical and technical notes
[Geneva notes](geneva/README.md) are dated implementation records; read only for the relevant subsystem. [Reference projects](reference-projects.md), [import comparison](import-comparison.md), [module clustering](module-clustering.md), and [Mathlib graph notes](mathlib-graph.md) record prior research, not new work assignments.

Historical C.4 / City v2 milestones, superseded declaration proposals, benchmark screenshots, old issue plan and one-time branch cleanup are removed from the active tree. They remain available at the exact [pre-cleanup revision](https://github.com/Sudo-RR/Physlib-knowledge-graph/tree/2c12d5d21022a09fe9ff50e85195958e8adea569), including [old documentation](https://github.com/Sudo-RR/Physlib-knowledge-graph/tree/2c12d5d21022a09fe9ff50e85195958e8adea569/docs), [visual evidence](https://github.com/Sudo-RR/Physlib-knowledge-graph/tree/2c12d5d21022a09fe9ff50e85195958e8adea569/docs/screenshots), [branch audit](https://github.com/Sudo-RR/Physlib-knowledge-graph/blob/2c12d5d21022a09fe9ff50e85195958e8adea569/docs/BRANCH-AUDIT-20261125.md), and [former handover](https://github.com/Sudo-RR/Physlib-knowledge-graph/blob/2c12d5d21022a09fe9ff50e85195958e8adea569/docs/HANDOVER.md). Old issue links may refer to those historical paths; use this pinned revision for their original contents. No Git history rewritten.

## Optional backend services

[Headless Mathlib City](mathlib-backend-parity.md) documents the separately authorised full-library kernel inventory, declaration queries, provenance, generation and validation. It does not change the current Physlib interface or deliver the planned K0–K7 canonical knowledge base.
