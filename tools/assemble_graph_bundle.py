"""Assemble receipts only. The publisher does not execute upstream Lean code."""
import json
from pathlib import Path
import sys
import re
from physrag_artifacts import digest

root = Path(sys.argv[1])
libraries = {source: json.loads((root / f'{source}.receipt.json').read_text()) for source in ('mathlib', 'physlib')}
for source, receipt in libraries.items():
    if not re.fullmatch(r'[a-f0-9]{40}', receipt.get('revision', '')) or receipt.get('archive') != f'{source}-{receipt["revision"]}.tar.gz' or receipt.get('manifest') != f'{source}-{receipt["revision"]}/declarations.json':
        raise ValueError('Unsafe or inconsistent library identity')
    if receipt['sourceId'] != source or digest(root / receipt['archive']) != receipt['archiveSha256']:
        raise ValueError('Receipt/archive mismatch')
bundle = {'kind': 'city-graph-bundle', 'schemaVersion': 1,
          'compatibility': {'mode': 'independent', 'reason': 'Sources selected independently; Physlib external Mathlib edges refer to its locked dependency, not the other library in this bundle.'},
          'libraries': libraries}
(root / 'bundle.json').write_text(json.dumps(bundle, indent=2))
(root / 'SHA256SUMS').write_text(''.join(f'{digest(file)}  {file.name}\n' for file in sorted(root.iterdir()) if file.is_file() and file.name != 'SHA256SUMS'))
