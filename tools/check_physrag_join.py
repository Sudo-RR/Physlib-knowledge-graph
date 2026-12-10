"""Exact frozen-index joins. No changes to PhysRAG and no retrieval evaluation."""
import argparse
import hashlib
from collections import Counter
import json
from pathlib import Path
from physrag_artifacts import ArtifactError, digest, iter_shards, open_bundle, safe_path

def check(bundle_file, index_directory, config_file):
    bundle_file, index_directory = Path(bundle_file), Path(index_directory)
    config = json.loads(Path(config_file).read_text(encoding='utf-8'))
    index = json.loads((index_directory / 'manifest.json').read_text(encoding='utf-8'))
    if index.get('digest') != config['indexDigest'] or index.get('count') != config['indexDeclarations']:
        raise ArtifactError('This is not the frozen PhysRAG index; no join coverage was measured')
    core = {key: value for key, value in index.items() if key not in ('digest', 'measurements')}
    actual_digest = 'sha256:' + hashlib.sha256(json.dumps(core, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()).hexdigest()
    if actual_digest != config['indexDigest']:
        raise ArtifactError('Frozen index manifest content does not match its digest')
    corpus = {row['source']: row['commit'] for row in index['corpus']}
    for source, expected in config['sources'].items():
        if corpus.get(source) != expected['revision']:
            raise ArtifactError('Frozen index source revision mismatch')
    records = index_directory / 'records.json'
    expected = index['files']['records.json']
    expected = expected.get('sha256') if isinstance(expected, dict) else expected
    if digest(records) != expected.removeprefix('sha256:'):
        raise ArtifactError('Frozen records checksum mismatch')
    rows = json.loads(records.read_text(encoding='utf-8'))['rows']
    if len(rows) != config['indexDeclarations']:
        raise ArtifactError('Frozen row count mismatch')
    bundle = open_bundle(bundle_file)
    wanted = {}
    for source, path, line, kind, name in rows:
        wanted.setdefault((source, name), []).append(path)
    matches, path_mismatches = set(), set()
    for source, library in bundle['libraries'].items():
        if library['revision'] != config['sources'][source]['revision']:
            raise ArtifactError('Graph does not match frozen source revision')
        for shard in iter_shards(safe_path(bundle_file.parent, library['manifest'])):
            for declaration in shard['declarations']:
                key = (source, declaration['id'])
                if key in wanted:
                    matches.add(key)
                    if any(path != declaration['path'] for path in wanted[key]):
                        path_mismatches.add(key)
    missing = sorted(set(wanted)-matches)
    return {'status': 'measured', 'indexDigest': config['indexDigest'], 'rows': len(rows),
            'uniqueNames': len(wanted), 'exactNamesMatched': len(matches),
            'matchedRows': sum(len(wanted[key]) for key in matches), 'pathMismatches': sorted(path_mismatches),
            'missingNames': missing, 'missingBySource': dict(Counter(key[0] for key in missing)),
            'limitations': ['Exact canonical names only; no private-name demangling or fuzzy lexical joins.',
                            'City includes kernel-generated constants that are absent from lexical index rows.',
                            'PhysRAG excludes PhyslibAlpha.Mathematics.TauCeti; this tool does not widen its trust policy.']}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bundle', required=True); parser.add_argument('--index', required=True)
    parser.add_argument('--config', default='config/physrag-frozen-v1.json')
    args = parser.parse_args()
    try:
        result = check(args.bundle, args.index, args.config)
    except (ArtifactError, FileNotFoundError) as error:
        print(json.dumps({'status': 'blocked', 'reason': str(error)}, indent=2))
        raise SystemExit(2)
    print(json.dumps(result, indent=2))
