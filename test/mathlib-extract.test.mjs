import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { buildMathlibGraph } from '../scripts/extract-mathlib.mjs';
import { buildStandaloneMathlibGraph } from '../scripts/extract-mathlib-library.mjs';

const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:'pipe'}).trim();
const commit=root=>{git(root,'add','.');git(root,'-c','user.name=Snapshot test','-c','user.email=snapshot@example.invalid','commit','-qm','fixture');};

test('independent extraction covers root, disconnected modules and evidence; paired extraction retains pin guards',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-source-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const physlib=path.join(directory,'physlib'),mathlib=path.join(physlib,'.lake','packages','mathlib'),toolchain='leanprover/lean4:v4.35.0';
  await mkdir(path.join(mathlib,'Mathlib'),{recursive:true});
  for(const [file,text] of Object.entries({'lean-toolchain':toolchain,'Mathlib.lean':'public import Mathlib.A\n','Mathlib/A.lean':'import Mathlib.B\nimport Lean\n','Mathlib/B.lean':'-- empty\n','Mathlib/Disconnected.lean':'def independent := 1\n'}))await writeFile(path.join(mathlib,file),text);
  git(mathlib,'init','-q');commit(mathlib);const revision=git(mathlib,'rev-parse','HEAD');
  const standalone=await buildStandaloneMathlibGraph(mathlib);
  assert.deepEqual(standalone.modules.map(m=>m.id),['Mathlib','Mathlib.A','Mathlib.B','Mathlib.Disconnected']);
  assert.equal(standalone.source.physlibRevision,undefined);assert.equal(standalone.source.revision,revision);
  assert.equal(standalone.counts.imports,3);assert.equal(standalone.counts.externalImports,1);
  assert.deepEqual(standalone.externalImports,[{source:'Mathlib.A',target:'Lean',line:2}]);
  assert.equal(standalone.modules.find(m=>m.id==='Mathlib.A').lineCount,2);
  const manifest=rev=>JSON.stringify({packages:[{name:'mathlib',url:'https://github.com/leanprover-community/mathlib4.git',rev}]});
  await writeFile(path.join(physlib,'.gitignore'),'.lake/\n');await writeFile(path.join(physlib,'lean-toolchain'),toolchain);await writeFile(path.join(physlib,'lake-manifest.json'),manifest(revision));
  git(physlib,'init','-q');commit(physlib);
  const paired=await buildMathlibGraph(physlib);assert.deepEqual(paired.modules,standalone.modules);assert.equal(paired.source.physlibRevision,git(physlib,'rev-parse','HEAD'));
  await writeFile(path.join(physlib,'lean-toolchain'),'leanprover/lean4:v4.36.0');commit(physlib);
  await assert.rejects(buildMathlibGraph(physlib),/toolchains do not match/);
  await writeFile(path.join(physlib,'lean-toolchain'),toolchain);await writeFile(path.join(physlib,'lake-manifest.json'),manifest('a'.repeat(40)));commit(physlib);
  await assert.rejects(buildMathlibGraph(physlib),/does not match Physlib manifest/);
  await writeFile(path.join(mathlib,'Mathlib','A.lean'),'-- changed\n');
  await assert.rejects(buildStandaloneMathlibGraph(mathlib),/uncommitted changes/);
});
