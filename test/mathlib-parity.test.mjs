import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { createMathlibCity } from '../scripts/mathlib-city.mjs';
import { buildMathlibBridge } from '../scripts/extract-mathlib.mjs';
import { mathlibCityServer } from '../scripts/serve-mathlib-city.mjs';
import { readDeclarationSnapshot, readMathlibCityInputs, copyDeclarationSnapshot } from '../scripts/mathlib-city-files.mjs';
import { compareSnapshots } from '../scripts/diff-snapshots.mjs';
import { clusterModules } from '../scripts/cluster-modules.mjs';
import { packageMathlibCity } from '../scripts/package-mathlib-city.mjs';
import { execFileSync } from 'node:child_process';
import { auditMathlibCity } from '../scripts/audit-mathlib-city.mjs';

const read=async name=>JSON.parse(await readFile(new URL(`./fixtures/city/${name}.json`,import.meta.url),'utf8'));

test('optional Physlib bridge and declaration pilot retain both relationship directions',async()=>{
  const physlib=await read('graph'),mathlib=await read('mathlib'),bridge=buildMathlibBridge(physlib,mathlib),edge=bridge.edges[0];
  assert.ok(edge);
  const pilot={schemaVersion:1,source:{physlibRevision:physlib.source.revision,mathlibRevision:mathlib.source.revision,toolchain:mathlib.source.toolchain},coverage:'partial',
    declarations:[{id:'phys.example',module:edge.from,kind:'theorem'}],targets:[{id:'math.example',module:edge.to,kind:'theorem'}],edges:[{from:'phys.example',to:'math.example',kind:'value'}]};
  const city=createMathlibCity(mathlib,{physlib,bridge,pilot});
  assert.ok(city.neighborhood(edge.to).physlibImporters.some(i=>i.module===edge.from));
  assert.deepEqual(city.pilotNeighborhood('phys.example').targets,pilot.targets);
  assert.deepEqual(city.pilotNeighborhood('math.example').declarations,pilot.declarations);
  assert.equal(city.floors.get(edge.to).items[0].id,'math.example');
  assert.deepEqual(city.snapshot().bridge,bridge);assert.deepEqual(city.snapshot().pilot,pilot);
  assert.throws(()=>createMathlibCity(mathlib,{physlib,bridge:{...bridge,edges:[]}}),/Incomplete/);
  assert.throws(()=>createMathlibCity(mathlib,{physlib,bridge,pilot:{...pilot,source:{...pilot.source,mathlibRevision:'wrong'}}}),/provenance/);
  assert.throws(()=>createMathlibCity(mathlib,{pilot}),/both/);
  assert.deepEqual(city.clusters(),clusterModules(mathlib));
  assert.deepEqual(city.compare(mathlib).modules,compareSnapshots(mathlib,mathlib));
});

test('sharded declaration data verifies hashes, provenance and coverage; packaging retains shards',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-shards-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const graph=await read('mathlib'),module=graph.modules[0].id,input=path.join(directory,'mathlib.json'),manifestFile=path.join(directory,'mathlib-declarations.json');
  const source={repository:graph.source.repository,revision:graph.source.revision,toolchain:graph.source.toolchain,extractor:{name:'test',version:'1'}};
  const snapshot={schemaVersion:1,source,coverage:[{module,status:'complete'}],declarations:[],dependencies:[]};
  const bytes=JSON.stringify(snapshot),sha256=createHash('sha256').update(bytes).digest('hex'),shard={path:'shards/one.json',sha256};
  const manifest={schemaVersion:1,kind:'mathlib-declaration-manifest',source,coverage:snapshot.coverage,counts:{declarations:0,dependencies:0},shards:[shard]};
  await mkdir(path.join(directory,'shards'));await writeFile(path.join(directory,shard.path),bytes);await writeFile(manifestFile,JSON.stringify(manifest));await writeFile(input,JSON.stringify(graph));
  assert.deepEqual(await readDeclarationSnapshot(manifestFile),snapshot);
  const copied=path.join(directory,'packaged','mathlib-declarations.json');await copyDeclarationSnapshot(manifestFile,copied);
  assert.deepEqual(await readDeclarationSnapshot(copied),snapshot);
  await writeFile(path.join(directory,shard.path),bytes+' ');
  await assert.rejects(readDeclarationSnapshot(manifestFile),/hash/);
  await assert.rejects(copyDeclarationSnapshot(manifestFile,copied),/hash/);
  await rm(path.join(directory,shard.path));
  await assert.rejects(readMathlibCityInputs(input),/ENOENT/);
  await writeFile(manifestFile,JSON.stringify({...manifest,shards:[{...shard,path:'../outside.json'}]}));
  await assert.rejects(readDeclarationSnapshot(manifestFile),/Unsafe/);
});

test('JSON API exposes declaration queries, floor inspection and reverse module paths',async t=>{
  const graph=await read('mathlib'),module=graph.modules[0].id;
  const declarations={schemaVersion:1,source:{revision:graph.source.revision,toolchain:graph.source.toolchain,extractor:{name:'test',version:'1'}},coverage:[{module,status:'partial'}],
    declarations:[{id:'example',module,kind:'theorem',statement:'example : True',line:1},{id:'prerequisite',module,kind:'definition',statement:null,line:null}],dependencies:[{from:'example',to:'prerequisite',kind:'proof'}]};
  const city=createMathlibCity(graph,{declarations}),server=mathlibCityServer(city);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const get=async endpoint=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/mathlib-city${endpoint}`);return {status:response.status,data:await response.json()};};
  assert.equal((await get('/declarations?kind=theorem')).data.matched,1);
  assert.equal((await get('/declaration?id=example')).data.outgoing[0].kind,'proof');
  assert.equal((await get('/declaration-path?from=example&to=prerequisite')).data.status,'found');
  assert.equal((await get('/declaration-dependents?id=prerequisite')).data.nodes[0].id,'example');
  assert.equal((await get(`/floor?id=${module}&index=0`)).data.floor.kind,'declarations');
  assert.equal((await get('/declarations?kind=unknown')).status,400);
  assert.equal((await get('/floor?id=missing&index=0')).status,404);
  assert.equal((await get('/declaration?id=missing')).status,404);
  assert.equal((await get('')).data.declarationData.declarations.length,2);
  assert.equal((await get('/summary')).data.declarations.partialModules,1);
  const edge=city.edges[0];assert.deepEqual((await get(`/path?from=${edge.to}&to=${edge.from}&direction=importers`)).data,[edge.to,edge.from]);
});

test('separate backend package runs without any frontend files or external packages',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-package-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const graph=await read('mathlib'),data=path.join(directory,'data'),output=path.join(directory,'backend');
  await mkdir(data);
  await writeFile(path.join(data,'mathlib.json'),JSON.stringify(graph));
  await writeFile(path.join(data,'mathlib-declarations.json'),JSON.stringify({schemaVersion:1,source:{revision:graph.source.revision,toolchain:graph.source.toolchain,extractor:{name:'test',version:'1'}},coverage:[],declarations:[],dependencies:[]}));
  await packageMathlibCity(output,data);
  const {readdir}=await import('node:fs/promises'),files=await readdir(path.join(output,'site'));
  assert.ok(files.every(file=>file==='data'||file.endsWith('.js')));
  execFileSync(process.execPath,['scripts/build-mathlib-city.mjs'],{cwd:output,stdio:'pipe'});
  const city=JSON.parse(await readFile(path.join(output,'site','data','mathlib-city.json'),'utf8'));
  assert.equal(city.counts.modules,graph.modules.length);
});

test('acceptance audit requires whole-library coverage and exercises proof APIs before publication',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-audit-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const graph=await read('mathlib'),input=path.join(directory,'mathlib.json'),output=path.join(directory,'city.json'),module=graph.modules[0].id;
  await writeFile(input,JSON.stringify(graph));
  await assert.rejects(auditMathlibCity(input,output),/complete declaration coverage/);
  await assert.rejects(auditMathlibCity(input,input),/overwrite/);
  const declarations={schemaVersion:1,source:{revision:graph.source.revision,toolchain:graph.source.toolchain,extractor:{name:'test',version:'1'}},
    coverage:graph.modules.map(m=>({module:m.id,status:'complete'})),
    declarations:[{id:'example',module,kind:'theorem',statement:'example : True',line:1,generated:false},{id:'prerequisite',module,kind:'definition',statement:null,line:null}],
    dependencies:[{from:'example',to:'prerequisite',kind:'proof'}]};
  const report=await auditMathlibCity(input,output,{declarations});
  assert.equal(report.coverage.completeModules,graph.modules.length);assert.equal(report.dependencyKinds.proof,1);assert.equal(report.apiChecks,'passed');
  assert.equal(JSON.parse(await readFile(output,'utf8')).counts.declarations,2);
  assert.equal(JSON.parse(await readFile(`${output}.audit.json`,'utf8')).apiChecks,'passed');
});
