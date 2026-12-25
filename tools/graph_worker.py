"""Disposable Linux worker: online preparation, then a separate networkless extraction."""
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import socket
import subprocess
import sys
import time

REPOSITORIES = {'mathlib': 'https://github.com/leanprover-community/mathlib4', 'physlib': 'https://github.com/leanprover-community/physlib',
                'frontier': 'https://frontier.physlib.io/PhyslibFrontier'}
ROOT = Path('/work/source')

def run(*args, cwd=ROOT):
    subprocess.run(args, cwd=cwd, check=True)

def main():
    phase, source, revision = sys.argv[1:]
    if source not in REPOSITORIES or len(revision) != 40 or any(c not in '0123456789abcdef' for c in revision):
        raise ValueError('Only full pinned official source revisions are supported')
    if os.getuid() == 0 or int(next(x.split()[1] for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('CapEff:')), 16):
        raise RuntimeError('Worker must be unprivileged with no capabilities')
    if any('TOKEN' in key or key.startswith(('AWS_', 'ACTIONS_', 'GITHUB_')) for key in os.environ):
        raise RuntimeError('Host credentials were passed to worker')
    if phase == 'prepare':
        Path('/work/home').mkdir(exist_ok=True)
        Path('/work/tmp').mkdir(exist_ok=True)
        shutil.copytree('/opt/elan', '/work/elan', dirs_exist_ok=True)
        run('git', 'init', str(ROOT), cwd='/work')
        run('git', 'remote', 'add', 'origin', REPOSITORIES[source])
        run('git', 'fetch', '--depth=1', 'origin', revision)
        run('git', 'checkout', '--detach', 'FETCH_HEAD')
        lock = json.loads((ROOT / 'lake-manifest.json').read_text())
        # Dependency URLs are executable inputs. Reject unreviewed GitHub owners and mutable locks.
        for package in lock['packages']:
            url = package.get('url', '').removesuffix('.git').lower()
            allowed = ('https://github.com/leanprover-community/', 'https://github.com/leanprover/')
            if not url.startswith(allowed) or len(package.get('rev', '')) != 40:
                raise RuntimeError(f'Unreviewed dependency: {package.get("name")} {url}')
        toolchain = (ROOT / 'lean-toolchain').read_text().strip()
        run('elan', 'toolchain', 'install', toolchain)
        # Cache restoration can execute Lean initializers; it remains inside this disposable container.
        run('lake', 'exe', 'cache', 'get')
        if source == 'physlib':
            # Optional Physlib cache; a miss falls back to the offline source build.
            tag = toolchain.replace('/', '-').replace(':', '-')
            subprocess.run(['lake', 'cache', 'get', f'--scope=physlib-master/{tag}/physlib'], cwd=ROOT, check=False)
        evidence = {'source': source, 'revision': revision, 'toolchain': toolchain,
                    'lakeManifestSha256': hashlib.sha256((ROOT / 'lake-manifest.json').read_bytes()).hexdigest(),
                    'cache': 'upstream lake exe cache get; executable upstream inputs, not independently trusted',
                    'network': 'enabled for pinned source, toolchain and cache preparation'}
        Path('/work/preparation.json').write_text(json.dumps(evidence, indent=2))
        return
    if phase != 'extract':
        raise ValueError('Unknown phase')
    try:
        with socket.create_connection(('1.1.1.1', 443), timeout=2):
            raise RuntimeError('Extraction network is unexpectedly available')
    except OSError:
        pass
    if os.access('/city', os.W_OK) or os.access('/', os.W_OK):
        raise RuntimeError('Code mount and container root must be read-only')
    start = time.monotonic()
    out = Path('/work/out') / f'{source}-{revision}'
    run('node', '--max-old-space-size=8192', '/city/scripts/physrag-worker.mjs', source, str(ROOT), str(out))
    license_file = next((ROOT / name for name in ('LICENSE', 'LICENSE.txt', 'LICENSE.md') if (ROOT / name).is_file()), None)
    if license_file is None:
        raise RuntimeError('Upstream license is missing; cannot package')
    shutil.copyfile(license_file, out / 'UPSTREAM-LICENSE.txt')
    measurement = {'extractionWallSeconds': time.monotonic()-start,
                   'peakChildRssBytes': resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss*1024,
                   'peakRssMethod': 'Linux getrusage RUSAGE_CHILDREN ru_maxrss: largest child, not sum',
                   'containerMemoryPeakBytes': None,
                   'isolation': {'uid': os.getuid(), 'capabilities': 0, 'extractionNetwork': 'none', 'rootReadOnly': True},
                   'preparation': json.loads(Path('/work/preparation.json').read_text())}
    peak = Path('/sys/fs/cgroup/memory.peak')
    if peak.exists():
        measurement['containerMemoryPeakBytes'] = int(peak.read_text())
    (out / 'measurements.json').write_text(json.dumps(measurement, indent=2))

if __name__ == '__main__':
    main()
