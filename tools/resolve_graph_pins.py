import json
import os
import re
import subprocess
import tempfile

REPOSITORIES = {'mathlib': 'https://github.com/leanprover-community/mathlib4', 'physlib': 'https://github.com/leanprover-community/physlib'}
FRONTIER = 'https://frontier.physlib.io/PhyslibFrontier'


def locked(manifest):
    """The Mathlib and Physlib commits a Frontier lock file names, from the official repositories only."""
    found = {}
    for package in manifest['packages']:
        url = package.get('url', '').removesuffix('.git').lower()
        for source, repository in REPOSITORIES.items():
            if url == repository:
                found[source] = package['rev']
    if set(found) != set(REPOSITORIES):
        raise ValueError('Frontier must lock the official Mathlib and Physlib')
    return found


def frontier_lock(revision):
    with tempfile.TemporaryDirectory() as directory:
        git = ['git', '-C', directory]
        subprocess.run([*git, 'init', '-q'], check=True)
        subprocess.run([*git, 'fetch', '-q', '--depth=1', os.environ.get('FRONTIER_REPOSITORY', FRONTIER), revision], check=True)
        return json.loads(subprocess.check_output([*git, 'show', 'FETCH_HEAD:lake-manifest.json'], text=True))


profile, version = os.environ['PROFILE'], os.environ['VERSION']
if profile not in ('frozen', 'historical', 'upstream') or not re.fullmatch(r'v[0-9]+', version):
    raise ValueError('Invalid profile/version')
config = json.load(open('config/physrag-frozen-v1.json'))
frontier = os.environ.get('FRONTIER', '')
if frontier and (profile != 'historical' or not re.fullmatch('[a-f0-9]{40}', frontier)):
    raise ValueError('Frontier needs the historical profile and a full SHA')
# Frontier decides the other two, so the three libraries are always the ones it was built against.
pins = locked(frontier_lock(frontier)) if frontier else {}
rows = []
for source in ('mathlib', 'physlib'):
    repository = config['sources'][source]['repository']
    if source in pins:
        revision = pins[source]
    elif profile == 'frozen':
        revision = config['sources'][source]['revision']
    elif profile == 'historical':
        revision = os.environ[source.upper()]
    else:
        revision = subprocess.check_output(['git', 'ls-remote', repository, 'HEAD'], text=True).split()[0]
    if not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Full SHA required')
    rows.append(dict(source=source, revision=revision))
if frontier:
    rows.append(dict(source='frontier', revision=frontier))
tag = f'city-{profile}-{version}-m{rows[0]["revision"]}-p{rows[1]["revision"]}' + (f'-f{frontier}' if frontier else '')
with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
    output.write('matrix=' + json.dumps({'include': rows}) + '\ntag=' + tag + '\n')
