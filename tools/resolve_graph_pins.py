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
tag = f'city-{profile}-{version}-m{rows[0]["revision"]}-p{rows[1]["revision"]}'
with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
    output.write('matrix=' + json.dumps({'include': rows}) + '\ntag=' + tag + '\n')
