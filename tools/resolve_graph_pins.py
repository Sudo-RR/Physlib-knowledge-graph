import json
import os
import re
import subprocess

profile, version = os.environ['PROFILE'], os.environ['VERSION']
if profile not in ('frozen', 'historical', 'upstream') or not re.fullmatch(r'v[0-9]+', version):
    raise ValueError('Invalid profile/version')
config = json.load(open('config/physrag-frozen-v1.json'))
rows = []
for source in ('mathlib', 'physlib'):
    repository = config['sources'][source]['repository']
    if profile == 'frozen':
        revision = config['sources'][source]['revision']
    elif profile == 'historical':
        revision = os.environ[source.upper()]
    else:
        revision = subprocess.check_output(['git', 'ls-remote', repository, 'HEAD'], text=True).split()[0]
    if not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Full SHA required')
    rows.append(dict(source=source, revision=revision))
# Frontier is optional and only joins a historical selection, pinned by full SHA.
frontier = os.environ.get('FRONTIER', '')
if frontier:
    if profile != 'historical' or not re.fullmatch('[a-f0-9]{40}', frontier):
        raise ValueError('Frontier needs the historical profile and a full SHA')
    rows.append(dict(source='frontier', revision=frontier))
tag = f'city-{profile}-{version}-m{rows[0]["revision"]}-p{rows[1]["revision"]}' + (f'-f{frontier}' if frontier else '')
with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
    output.write('matrix=' + json.dumps({'include': rows}) + '\ntag=' + tag + '\n')
