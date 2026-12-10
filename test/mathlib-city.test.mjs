import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMathlibCity } from '../scripts/mathlib-city.mjs';
import { mathlibCityServer } from '../scripts/serve-mathlib-city.mjs';
import { buildMathlibCityFile } from '../scripts/build-mathlib-city.mjs';

const fixture=async()=>JSON.parse(await readFile(new URL('./fixtures/city/mathlib.json',import.meta.url),'utf8'));

test('full city preserves every module, including modules outside the Physlib bridge',async()=>{
  const graph=await fixture(),city=createMathlibCity(graph);
  assert.equal(city.nodes.length,graph.modules.length);
  assert.equal(city.folders.get('Mathlib').count,graph.modules.length);
  assert.equal(city.districts.reduce((n,d)=>n+d.nodes.length,0),graph.modules.length);
  assert.equal(city.edges.length+city.externalEdges.length+city.unresolvedEdges.length,graph.counts.imports);
  for(const node of city.nodes){
    const result=city.neighborhood(node.id);
    assert.deepEqual(result.imports,node.module.imports);
    assert.ok(result.sourceURL.includes(graph.source.revision));
    assert.equal(result.floors.lineCount,node.module.lineCount??null);
    for(const edge of city.outgoing.get(node.id))assert.ok(city.incoming.get(edge.to).includes(edge));
  }
  assert.deepEqual(city.snapshot(),createMathlibCity({...graph,modules:[...graph.modules].reverse()}).snapshot());
  assert.equal(city.search('mathlib',{limit:1}).total,graph.modules.length);
  assert.equal(city.neighborhood('Mathlib.Unknown'),null);
  assert.throws(()=>city.search('',{limit:0}),/Invalid/);
  assert.throws(()=>city.closure(city.nodes[0].id,'wrong'),/direction/);
});

test('dependency traversal handles cycles, disconnected nodes and shortest paths',async()=>{
  const graph=await fixture();
  graph.modules=['A','B','C','D'].map((name,i)=>({id:`Mathlib.${name}`,path:`Mathlib/${name}.lean`,library:'Mathlib',lineCount:80,imports:(i===0?['B','C']:i===1?['C']:i===2?['A']:[]).map(target=>({module:`Mathlib.${target}`,line:1,kind:'import'}))}));
  graph.maps=[];graph.externalImports=[];graph.unresolvedLocalImports=[];graph.unresolvedMapReferences=[];
  graph.counts={modules:4,maps:0,imports:4,externalImports:0,unresolvedLocalImports:0,unresolvedMapReferences:0};
  const city=createMathlibCity(graph);
  assert.deepEqual(city.closure('Mathlib.A'),['Mathlib.B','Mathlib.C']);
  assert.deepEqual(city.dependencyPath('Mathlib.A','Mathlib.C'),['Mathlib.A','Mathlib.C']);
  assert.deepEqual(city.dependencyPath('Mathlib.A','Mathlib.A'),['Mathlib.A']);
  assert.equal(city.dependencyPath('Mathlib.A','Mathlib.D'),null);
  assert.deepEqual(new Set(city.closure('Mathlib.A','importers')),new Set(['Mathlib.C','Mathlib.B']));
});

test('rejects stale diagnostics and foreign library snapshots',async()=>{
  const graph=await fixture();
  assert.throws(()=>createMathlibCity({...graph,counts:{...graph.counts,modules:0}}),/Incorrect count/);
  assert.throws(()=>createMathlibCity({...graph,source:{...graph.source,repository:'https://github.com/leanprover-community/physlib'}}),/Expected a Mathlib/);
});

test('artifact build preserves existing output on invalid input and rejects overwriting source',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-city-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const input=path.join(directory,'mathlib.json'),output=path.join(directory,'city.json');
  await writeFile(input,JSON.stringify(await fixture()));
  const city=await buildMathlibCityFile(input,output);
  assert.deepEqual(JSON.parse(await readFile(output,'utf8')),city.snapshot());
  await assert.rejects(buildMathlibCityFile(input,input),/overwrite/);
  const previous=await readFile(output,'utf8');
  await writeFile(input,'{}');
  await assert.rejects(buildMathlibCityFile(input,output),/Invalid Mathlib/);
  assert.equal(await readFile(output,'utf8'),previous);
});

test('HTTP backend exposes JSON queries with validation and no frontend',async t=>{
  const city=createMathlibCity(await fixture()),server=mathlibCityServer(city);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}`;
  const summary=await fetch(`${base}/api/mathlib-city/summary`);
  assert.equal((await summary.json()).counts.modules,city.nodes.length);
  const module=await fetch(`${base}/api/mathlib-city/module?id=${encodeURIComponent(city.nodes[0].id)}`);
  assert.equal((await module.json()).node.id,city.nodes[0].id);
  assert.equal((await fetch(`${base}/api/mathlib-city/search?limit=-1`)).status,400);
  assert.equal((await fetch(`${base}/api/mathlib-city/module`)).status,400);
  assert.equal((await fetch(`${base}/api/mathlib-city/module?id=missing`)).status,404);
  assert.equal((await fetch(`${base}/`)).status,404);
  assert.equal((await fetch(`${base}/api/mathlib-city`,{method:'POST'})).status,405);
});
