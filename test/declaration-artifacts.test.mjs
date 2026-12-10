import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closureIdentity } from '../scripts/declaration-environment.mjs';
import { iterateDeclarationShards } from '../scripts/declaration-artifacts.mjs';
const hash=value=>createHash('sha256').update(value).digest('hex');

test('offline readers verify bounded, consistent shards and exact environment identity',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'city-offline-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const environment={repository:'https://github.com/leanprover-community/mathlib4',revision:'a'.repeat(40),toolchain:'leanprover/lean4:v4.36.0',dependencies:[]};environment.id=closureIdentity(environment);
  const source={...environment,sourceId:'mathlib',environment,environmentId:environment.id,extractor:{name:'test',version:'1'},buildVerified:true,contract:{id:'city-declaration-graph',version:1}};
  const declaration={id:'Probe.value',module:'Mathlib.Probe',kind:'definition',upstreamKind:'definition',statement:'Probe.value : Nat',line:1,namespace:'Probe',path:'Mathlib/Probe.lean',directory:'Mathlib',private:false,generated:false,sourceRange:null,docstring:null};
  const part={schemaVersion:1,source,coverage:[{module:'Mathlib.Probe',status:'complete'}],declarations:[declaration],dependencies:[{from:'Probe.value',to:'Nat',kind:'statement',referenceKind:'type',targetScope:'external'}]};
  const bytes=JSON.stringify(part);await mkdir(path.join(root,'shards'));await writeFile(path.join(root,'shards','one.json'),bytes);
  const manifest={schemaVersion:1,kind:'mathlib-declaration-manifest',source,coverage:part.coverage,counts:{declarations:1,dependencies:1},shards:[{path:'shards/one.json',sha256:hash(bytes),bytes:Buffer.byteLength(bytes)}]};
  const file=path.join(root,'declarations.json');await writeFile(file,JSON.stringify(manifest));
  const collect=async options=>{const results=[];for await(const p of iterateDeclarationShards(file,options))results.push(p);return results;};
  assert.equal((await collect())[0].declarations[0].id,'Probe.value');
  await assert.rejects(collect({expectedRevision:'b'.repeat(40)}),/revision mismatch/);
  await assert.rejects(collect({maxShardBytes:8}),/bound/);
  if(process.env.PYTHON_BIN){
    const code='import sys; sys.path.insert(0,"tools"); from physrag_artifacts import iter_shards; print(sum(len(s["declarations"]) for s in iter_shards(sys.argv[1])))';
    assert.equal(execFileSync(process.env.PYTHON_BIN,['-c',code,file],{encoding:'utf8'}).trim(),'1');
  }
  await writeFile(path.join(root,'shards','one.json'),bytes.replace('Probe.value','Probe.wrong'));
  await assert.rejects(collect(),/checksum/);
  manifest.shards[0].path='../escape.json';await writeFile(file,JSON.stringify(manifest));await assert.rejects(collect(),/escapes/);
});

test('closure identity ignores lock ordering but distinguishes independent revisions',()=>{
  const base={repository:'r',revision:'a',toolchain:'t',dependencies:[{name:'z',repository:'z',revision:'1'},{name:'a',repository:'a',revision:'2'}]};
  assert.equal(closureIdentity(base),closureIdentity({...base,dependencies:[...base.dependencies].reverse()}));
  assert.notEqual(closureIdentity(base),closureIdentity({...base,revision:'b'}));
  assert.notEqual(closureIdentity(base),closureIdentity({...base,toolchain:'u'}));
});

test('Python packaging and corruption guards',{skip:!process.env.PYTHON_BIN},()=>{
  execFileSync(process.env.PYTHON_BIN,['test/physrag_artifacts_test.py'],{stdio:'pipe'});
});
