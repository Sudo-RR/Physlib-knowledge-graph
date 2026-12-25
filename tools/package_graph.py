"""Validate and package bounded shards; never import code from the extracted source."""
import argparse
from collections import Counter
import json
from pathlib import Path
import tarfile
import time
from physrag_artifacts import ArtifactError, digest, iter_shards, load_manifest, safe_path

def package(directory, destination):
    directory, destination = Path(directory), Path(destination)
    manifest = load_manifest(directory / 'declarations.json')
    source = manifest['source']
    if directory.name != f'{source["sourceId"]}-{source["revision"]}':
        raise ArtifactError('Library directory does not match source identity')
    if not source.get('buildVerified') or any(c['status'] != 'complete' for c in manifest['coverage']) or len(manifest['coverage']) != source['moduleInventoryModules']:
        raise ArtifactError('Publication requires a built, full-library extraction')
    start = time.monotonic()
    kinds, edges, metadata = Counter(), Counter(), Counter()
    for shard in iter_shards(directory / 'declarations.json'):
        for row in shard['declarations']:
            kinds[row['upstreamKind']] += 1
            for field in ('private', 'generated', 'sourceRange', 'statement', 'docstring'):
                metadata[field] += bool(row.get(field))
        for row in shard['dependencies']:
            edges[f'{row["referenceKind"]}:{row["targetScope"]}'] += 1
    module_file = directory / 'modules.json'
    modules = json.loads(module_file.read_text(encoding='utf-8'))
    if any(modules['source'][key] != source[key] for key in ('repository', 'revision', 'toolchain')) or {m['id'] for m in modules['modules']} != {c['module'] for c in manifest['coverage']}:
        raise ArtifactError('Module graph and declaration inventory disagree')
    metrics = {'modules': len(manifest['coverage']), **manifest['counts'], 'declarationKinds': dict(kinds),
               'dependencyKindAndScope': dict(edges), 'metadataPresent': dict(metadata), 'validationWallSeconds': time.monotonic()-start}
    (directory / 'metrics.json').write_text(json.dumps(metrics, indent=2))
    # Explicit allowlist: no raw caches, source files, executables or symlinks.
    files = [directory / name for name in ('declarations.json', 'modules.json', 'metrics.json', 'measurements.json', 'UPSTREAM-LICENSE.txt')]
    files += [safe_path(directory, entry['path']) for entry in manifest['shards']]
    destination.mkdir(parents=True, exist_ok=True)
    archive = destination / f'{directory.name}.tar.gz'
    if archive.exists():
        raise ArtifactError('Refusing to replace an existing archive')
    root = Path(__file__).resolve().parent.parent
    with tarfile.open(archive, 'w:gz') as output:
        for file in files:
            if not file.is_file() or file.is_symlink():
                raise ArtifactError('Only regular artifact files can be published')
            output.add(file, arcname=f'{directory.name}/{file.relative_to(directory).as_posix()}', recursive=False)
        for file in ('tools/physrag_artifacts.py', 'schemas/city-declaration-graph-v1.schema.json', 'LICENSE.txt'):
            output.add(root / file, arcname=f'{directory.name}/sdk/{Path(file).name}', recursive=False)
    receipt = {'schemaVersion': 1, 'sourceId': source['sourceId'], 'revision': source['revision'], 'toolchain': source['toolchain'],
               'environmentId': source['environmentId'], 'dependencyMathlib': source.get('dependencyMathlib'), 'dependencyPhyslib': source.get('dependencyPhyslib'),
               'manifest': f'{directory.name}/declarations.json', 'sha256': digest(directory / 'declarations.json'),
               'archive': archive.name, 'archiveSha256': digest(archive), 'compressedBytes': archive.stat().st_size,
               'uncompressedDataBytes': sum(file.stat().st_size for file in files), 'metrics': metrics,
               'measurements': json.loads((directory / 'measurements.json').read_text()),
               'cityCommit': __import__('subprocess').check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip()}
    (destination / f'{source["sourceId"]}.receipt.json').write_text(json.dumps(receipt, indent=2))
    (destination / f'{archive.name}.sha256').write_text(f'{receipt["archiveSha256"]}  {archive.name}\n')
    return receipt

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory'); parser.add_argument('destination')
    args = parser.parse_args()
    print(json.dumps(package(args.directory, args.destination), indent=2))
