"""Contract corruption, packaging and frozen-index boundary tests; no upstream execution."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tools'))
from physrag_artifacts import ArtifactError, digest, iter_shards, open_bundle
from package_graph import package
from check_physrag_join import check

class ArtifactsTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.library = self.root / ('mathlib-' + 'a'*40)
        self.library.mkdir()
        environment = dict(repository='https://github.com/leanprover-community/mathlib4', revision='a'*40, toolchain='leanprover/lean4:v4.36.0', dependencies=[])
        closure = dict(version=1, **environment)
        identity = 'sha256:' + hashlib.sha256(json.dumps(closure, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        environment['id'] = identity
        self.source = dict(environment, sourceId='mathlib', environment=environment, environmentId=identity,
                           contract=dict(id='city-declaration-graph', version=1), buildVerified=True, moduleInventoryModules=1)
        self.part = dict(schemaVersion=1, source=self.source, coverage=[dict(module='Mathlib.Probe', status='complete')],
                         declarations=[dict(id='Probe.value', module='Mathlib.Probe', kind='definition', upstreamKind='definition', statement='Probe.value : Nat', namespace='Probe', private=False, generated=False, sourceRange=None, docstring=None, path='Mathlib/Probe.lean', directory='Mathlib')],
                         dependencies=[dict(**{'from':'Probe.value'}, to='Nat', kind='statement', referenceKind='type', targetScope='external')])
        self.manifest = dict(schemaVersion=1, kind='mathlib-declaration-manifest', source=self.source, coverage=self.part['coverage'], counts=dict(declarations=1, dependencies=1))
        self.write_part()
        self.write_manifest()
        (self.library / 'modules.json').write_text(json.dumps(dict(source=self.source, modules=[dict(id='Mathlib.Probe') ])))
        (self.library / 'measurements.json').write_text('{}')
        (self.library / 'UPSTREAM-LICENSE.txt').write_text('fixture only')

    def write_part(self):
        file = self.library / 'one.json'
        file.write_text(json.dumps(self.part))
        self.manifest['shards'] = [dict(path='one.json', sha256=digest(file), bytes=file.stat().st_size)]

    def write_manifest(self):
        self.file = self.library / 'declarations.json'
        self.file.write_text(json.dumps(self.manifest))

    def test_package_real_counts_and_refuse_overwrite(self):
        receipt = package(self.library, self.root / 'dist')
        self.assertEqual(receipt['metrics']['declarations'], 1)
        self.assertEqual(receipt['metrics']['dependencyKindAndScope'], {'type:external':1})
        self.assertGreater(receipt['compressedBytes'], 0)
        with self.assertRaisesRegex(ArtifactError, 'replace'):
            package(self.library, self.root / 'dist')

    def test_reject_cross_environment_edge(self):
        self.part['dependencies'][0].update(targetScope='internal', targetSource='physlib', targetRevision='b'*40)
        self.write_part(); self.write_manifest()
        with self.assertRaisesRegex(ArtifactError, 'environment boundary'):
            list(iter_shards(self.file))

    def test_reject_partial_publication(self):
        self.source['buildVerified'] = False
        self.write_part(); self.write_manifest()
        with self.assertRaisesRegex(ArtifactError, 'full-library'):
            package(self.library, self.root / 'dist')

    def test_reject_tamper_overlap_and_traversal(self):
        self.manifest['shards'].append(self.manifest['shards'][0])
        self.write_manifest()
        with self.assertRaisesRegex(ArtifactError, 'Duplicate'):
            list(iter_shards(self.file))
        self.manifest['shards'] = [dict(path='../outside.json', sha256='0'*64)]
        (self.root / 'outside.json').write_text('{}'); self.write_manifest()
        with self.assertRaisesRegex(ArtifactError, 'escapes'):
            list(iter_shards(self.file))

    def test_frozen_index_rejected_before_join(self):
        index = self.root / 'index'; index.mkdir()
        (index / 'manifest.json').write_text('{"digest":"wrong","count":1}')
        config = self.root / 'config.json'; config.write_text('{"indexDigest":"frozen","indexDeclarations":2}')
        with self.assertRaisesRegex(ArtifactError, 'not the frozen'):
            check('missing-bundle', index, config)

    def test_compatible_bundle_requires_both_verified_environments(self):
        bundle = dict(kind='city-graph-bundle', schemaVersion=1, compatibility=dict(mode='dependency-compatible'), libraries=dict(mathlib=dict(manifest=f'{self.library.name}/declarations.json', sha256=digest(self.file), revision=self.source['revision'], environmentId=self.source['environmentId'])))
        file = self.root / 'bundle.json'; file.write_text(json.dumps(bundle))
        with self.assertRaisesRegex(ArtifactError, 'Falsely compatible'):
            open_bundle(file)

if __name__ == '__main__':
    unittest.main()
