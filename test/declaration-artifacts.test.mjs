import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile,mkdir,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closureIdentity,extractionContext,sourceRepositories } from '../scripts/declaration-environment.mjs';
import { iterateDeclarationShards } from '../scripts/declaration-artifacts.mjs';
import { buildGraph } from '../scripts/extract.mjs';
import { validateGraph } from '../scripts/validate.mjs';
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

test('Physlib references retain their locked Mathlib environment and reject mismatched toolchains',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'city-environment-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const mathlib=path.join(root,'.lake','packages','mathlib');await mkdir(mathlib,{recursive:true});
  const git=(directory,...args)=>execFileSync('git',['-C',directory,...args],{encoding:'utf8',stdio:'pipe'}).trim();
  const commit=directory=>{git(directory,'add','.');git(directory,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');return git(directory,'rev-parse','HEAD');};
  const toolchain='leanprover/lean4:v4.36.0';
  await writeFile(path.join(mathlib,'lean-toolchain'),toolchain);await writeFile(path.join(mathlib,'lake-manifest.json'),'{"packages":[]}');
  git(mathlib,'init','-q');let mathlibRevision=commit(mathlib);
  const writeLock=()=>writeFile(path.join(root,'lake-manifest.json'),JSON.stringify({packages:[{name:'mathlib',url:sourceRepositories.mathlib,rev:mathlibRevision}]}));
  await writeFile(path.join(root,'.gitignore'),'.lake/\n');await writeFile(path.join(root,'lean-toolchain'),toolchain);await writeLock();
  git(root,'init','-q');const revision=commit(root),graph={source:{repository:sourceRepositories.physlib,revision,toolchain},modules:[{id:'Physlib.Probe'}]};
  const context=await extractionContext(root,graph,'physlib',{verifyCheckouts:true});
  const external=context.target({resolved:true,module:'Mathlib.Probe'});
  assert.equal(external.targetRevision,mathlibRevision);assert.equal(external.targetEnvironmentId,context.dependencyMathlib.environmentId);assert.equal(external.targetScope,'external');
  assert.notEqual(external.targetEnvironmentId,context.environment.id);
  assert.equal(context.target({resolved:true,module:'Physlib.Probe'}).targetScope,'internal');
  assert.equal(context.target({resolved:false,module:null}).targetScope,'unresolved');
  await writeFile(path.join(mathlib,'lean-toolchain'),'leanprover/lean4:v4.37.0-rc2');mathlibRevision=commit(mathlib);await writeLock();graph.source.revision=commit(root);
  await assert.rejects(extractionContext(root,graph,'physlib'),/toolchains differ/);
});

test('Frontier links name the exact Physlib and Mathlib environments they were built against',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'city-frontier-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const packages=path.join(root,'.lake','packages'),physlib=path.join(packages,'Physlib'),mathlib=path.join(packages,'mathlib');
  const git=(directory,...args)=>execFileSync('git',['-C',directory,...args],{encoding:'utf8',stdio:'pipe'}).trim();
  const commit=directory=>{git(directory,'init','-q');git(directory,'add','.');git(directory,'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');return git(directory,'rev-parse','HEAD');};
  const project=async(directory,dependencies)=>{await mkdir(directory,{recursive:true});await writeFile(path.join(directory,'.gitignore'),'.lake/\n');await writeFile(path.join(directory,'lean-toolchain'),'leanprover/lean4:v4.37.1');await writeFile(path.join(directory,'lake-manifest.json'),JSON.stringify({packages:dependencies}));};
  await project(mathlib,[]);const mathlibLock={name:'mathlib',url:sourceRepositories.mathlib,rev:commit(mathlib)};
  await project(physlib,[mathlibLock]);const physlibLock={name:'Physlib',url:`${sourceRepositories.physlib}.git`,rev:commit(physlib)};
  await project(root,[physlibLock,mathlibLock]);await mkdir(path.join(root,'PhyslibFrontier'));
  await writeFile(path.join(root,'PhyslibFrontier.lean'),'import PhyslibFrontier.Probe\n');
  await writeFile(path.join(root,'PhyslibFrontier','Probe.lean'),'public import Physlib.Probe\n');
  const revision=commit(root),roots=['PhyslibFrontier'];
  const graph=await buildGraph(root,{roots,localRoots:roots,repository:sourceRepositories.frontier});
  assert.deepEqual(validateGraph(graph),[]);assert.equal(graph.source.revision,revision);
  assert.deepEqual(graph.modules.map(m=>m.id),['PhyslibFrontier','PhyslibFrontier.Probe']);assert.equal(graph.externalImports[0].target,'Physlib.Probe');
  const context=await extractionContext(root,graph,'frontier',{verifyCheckouts:true});
  assert.equal(context.dependencyPhyslib.revision,physlibLock.rev);
  const link=module=>context.target({resolved:true,module});
  // The same identity a standalone Physlib extraction records, so a consumer can join the two.
  const standalone=closureIdentity({repository:sourceRepositories.physlib,revision:physlibLock.rev,toolchain:'leanprover/lean4:v4.37.1',dependencies:[{name:'mathlib',repository:sourceRepositories.mathlib,revision:mathlibLock.rev}]});
  for(const module of ['Physlib.Probe','PhyslibAlpha.Probe','QuantumInfo.Probe']){
    const target=link(module);assert.equal(target.targetSource,'physlib');assert.equal(target.targetRevision,physlibLock.rev);assert.equal(target.targetEnvironmentId,standalone);assert.equal(target.targetScope,'external');
  }
  assert.equal(link('Mathlib.Probe').targetSource,'mathlib');assert.equal(link('PhyslibFrontier.Probe').targetSource,'frontier');assert.equal(link('PhyslibFrontier.Probe').targetScope,'internal');
  assert.equal(link('Lean.Meta').targetSource,null);
});

test('Frontier joins only an explicitly pinned historical selection',{skip:!process.env.PYTHON_BIN},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'city-pins-'));t.after(()=>rm(root,{recursive:true,force:true}));
  // A local stand-in for Frontier, whose lock file names other revisions than the inputs do.
  const [m,p,typed]=['a','b','c'].map(c=>c.repeat(40)),origin=path.join(root,'origin');let run=0;
  const git=(...args)=>execFileSync('git',['-C',origin,...args],{encoding:'utf8',stdio:'pipe'}).trim();
  const publish=async packages=>{await writeFile(path.join(origin,'lake-manifest.json'),JSON.stringify({packages}));git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');return git('rev-parse','HEAD');};
  await mkdir(origin);git('init','-q');git('config','uploadpack.allowAnySHA1InWant','true');
  const lock=[{name:'Physlib',url:`${sourceRepositories.physlib}.git`,rev:p},{name:'mathlib',url:sourceRepositories.mathlib,rev:m}],f=await publish(lock);
  const resolve=async environment=>{const output=path.join(root,`${run++}`);
    execFileSync(process.env.PYTHON_BIN,['tools/resolve_graph_pins.py'],{stdio:'pipe',env:{...process.env,VERSION:'v1',MATHLIB:typed,PHYSLIB:typed,FRONTIER_REPOSITORY:origin,GITHUB_OUTPUT:output,...environment}});return readFile(output,'utf8');};
  const pinned=await resolve({PROFILE:'historical',FRONTIER:f});
  assert.match(pinned,new RegExp(`tag=city-historical-v1-m${m}-p${p}-f${f}\\n`));assert.match(pinned,/"source": "frontier"/);
  const without=await resolve({PROFILE:'historical',FRONTIER:''});
  assert.match(without,new RegExp(`-m${typed}-p${typed}\\n`));assert.doesNotMatch(without,/frontier/);
  await assert.rejects(resolve({PROFILE:'frozen',FRONTIER:f}),/historical profile/);
  await assert.rejects(resolve({PROFILE:'historical',FRONTIER:'main'}),/full SHA/);
  const unofficial=await publish([lock[0],{...lock[1],url:'https://github.com/someone/mathlib4'}]);
  await assert.rejects(resolve({PROFILE:'historical',FRONTIER:unofficial}),/official Mathlib and Physlib/);
});

test('a bundle with Frontier is refused unless all three libraries are aligned',{skip:!process.env.PYTHON_BIN},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'city-aligned-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const library=(sourceId,letter,extra={})=>({sourceId,revision:letter.repeat(40),environmentId:`sha256:${letter.repeat(64)}`,toolchain:'leanprover/lean4:v4.37.1',...extra});
  const used=({revision,environmentId})=>({revision,environmentId});
  const assemble=async libraries=>{for(const value of libraries){const name=`${value.sourceId}-${value.revision}`;await writeFile(path.join(root,`${name}.tar.gz`),name);
      await writeFile(path.join(root,`${value.sourceId}.receipt.json`),JSON.stringify({...value,archive:`${name}.tar.gz`,archiveSha256:hash(name),manifest:`${name}/declarations.json`}));}
    execFileSync(process.env.PYTHON_BIN,['tools/assemble_graph_bundle.py',root],{stdio:'pipe'});return JSON.parse(await readFile(path.join(root,'bundle.json'),'utf8'));};
  const mathlib=library('mathlib','a'),physlib=library('physlib','b',{dependencyMathlib:used(mathlib)}),frontier=library('frontier','c',{dependencyMathlib:used(mathlib),dependencyPhyslib:used(physlib)});
  assert.equal((await assemble([mathlib,{...physlib,dependencyMathlib:null}])).compatibility.mode,'independent');
  const bundle=await assemble([mathlib,physlib,frontier]);assert.equal(bundle.compatibility.mode,'dependency-compatible');assert.deepEqual(Object.keys(bundle.libraries),['mathlib','physlib','frontier']);
  const other='d'.repeat(40);
  await assert.rejects(assemble([mathlib,physlib,{...frontier,dependencyPhyslib:{...used(physlib),revision:other}}]),/frontier was not built against the physlib/);
  await assert.rejects(assemble([mathlib,{...physlib,dependencyMathlib:{...used(mathlib),environmentId:null}},frontier]),/physlib was not built against the mathlib/);
  await assert.rejects(assemble([mathlib,physlib,{...frontier,toolchain:'leanprover/lean4:v4.38.0'}]),/different Lean toolchains/);
});
