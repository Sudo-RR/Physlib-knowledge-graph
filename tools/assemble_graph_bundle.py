"""Assemble receipts only. The publisher does not execute upstream Lean code."""
import json
from pathlib import Path
import sys
import re
from physrag_artifacts import digest


def check_aligned(libraries):
    """Frontier and Physlib were built against exactly the other libraries of this bundle."""
    if len({receipt['toolchain'] for receipt in libraries.values()}) != 1:
        raise ValueError('The libraries use different Lean toolchains')
    for source, dependency, key in (('physlib', 'mathlib', 'dependencyMathlib'), ('frontier', 'mathlib', 'dependencyMathlib'), ('frontier', 'physlib', 'dependencyPhyslib')):
        used, bundled = libraries[source].get(key) or {}, libraries[dependency]
        if not bundled['environmentId'] or any(used.get(field) != bundled[field] for field in ('revision', 'environmentId')):
            raise ValueError(f'{source} was not built against the {dependency} in this bundle')


root = Path(sys.argv[1])
sources = ['mathlib', 'physlib'] + (['frontier'] if (root / 'frontier.receipt.json').exists() else [])
libraries = {source: json.loads((root / f'{source}.receipt.json').read_text()) for source in sources}
for source, receipt in libraries.items():
    if not re.fullmatch(r'[a-f0-9]{40}', receipt.get('revision', '')) or receipt.get('archive') != f'{source}-{receipt["revision"]}.tar.gz' or receipt.get('manifest') != f'{source}-{receipt["revision"]}/declarations.json':
        raise ValueError('Unsafe or inconsistent library identity')
    if receipt['sourceId'] != source or digest(root / receipt['archive']) != receipt['archiveSha256']:
        raise ValueError('Receipt/archive mismatch')
aligned = 'frontier' in libraries
if aligned:
    check_aligned(libraries)
bundle = {'kind': 'city-graph-bundle', 'schemaVersion': 1,
          'compatibility': {'mode': 'dependency-compatible', 'reason': 'Frontier and Physlib were built against exactly the other libraries in this bundle; revisions, environments and toolchain were checked.'} if aligned else
                           {'mode': 'independent', 'reason': 'Sources selected independently; Physlib external Mathlib edges refer to its locked dependency, not the other library in this bundle.'},
          'libraries': libraries}
(root / 'bundle.json').write_text(json.dumps(bundle, indent=2))
(root / 'SHA256SUMS').write_text(''.join(f'{digest(file)}  {file.name}\n' for file in sorted(root.iterdir()) if file.is_file() and file.name != 'SHA256SUMS'))
