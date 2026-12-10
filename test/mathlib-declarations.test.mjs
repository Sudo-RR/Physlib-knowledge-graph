import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createMathlibCity } from '../scripts/mathlib-city.mjs';
import { buildMathlibCityFile } from '../scripts/build-mathlib-city.mjs';
import { adaptLeanDeclarationRecords, readLeanRecords } from '../scripts/extract-mathlib-declarations.mjs';
import { declarationsForModule, declarationNeighborhood } from '../site/declarations.js';
import { createDeclarationPathIndex, findDeclarationPath, findDeclarationDependents } from '../site/declaration-paths.js';
import { readMathlibCityInputs, parseMathlibCityArgs } from '../scripts/mathlib-city-files.mjs';

const fixture=async()=>JSON.parse(await readFile(new URL('./fixtures/city/mathlib.json',import.meta.url),'utf8'));
function declarations(graph){
  const module=graph.modules[0].id;
  return {schemaVersion:1,source:{repository:graph.source.repository,revision:graph.source.revision,toolchain:graph.source.toolchain,extractor:{name:'test',version:'1'}},
    coverage:[{module,status:'partial'}],declarations:[
      {id:'example.definition',module,kind:'definition',statement:'example.definition : Nat',line:1,docstring:'Example.'},
      {id:'example.theorem',module,kind:'theorem',statement:'example.theorem : True',line:2}],
    dependencies:[{from:'example.theorem',to:'example.definition',kind:'proof'},{from:'example.definition',to:'Nat',kind:'statement'}]};
}

test('declaration and floor queries match Physlib backend semantics and retain external edges',async()=>{
  const graph=await fixture(),snapshot=declarations(graph),city=createMathlibCity(graph,{declarations:snapshot}),module=graph.modules[0].id;
  const shared=declarationsForModule(snapshot,module,{kind:'theorem'}),result=city.declarations.search('',{module,kind:'theorem'});
  assert.equal(result.total,shared.total);assert.deepEqual(result.declarations,shared.matches);assert.equal(result.coverage,shared.coverage);
  const detail=city.declarations.detail('example.definition');
  assert.deepEqual({incoming:detail.incoming,outgoing:detail.outgoing},declarationNeighborhood(snapshot,'example.definition'));
  assert.equal(detail.externalDependencies[0].to,'Nat');assert.match(detail.sourceURL,/#L1$/);
  const index=createDeclarationPathIndex(snapshot);
  assert.deepEqual(city.declarations.path('example.theorem','example.definition'),findDeclarationPath(index,'example.theorem','example.definition'));
  assert.deepEqual(city.declarations.dependents('example.definition'),findDeclarationDependents(index,'example.definition'));
  assert.equal(city.inspectFloor(module,0).floor.kind,'declarations');
  assert.equal(city.inspectFloor(module,0).declarations[0].declaration.id,'example.definition');
  assert.equal(city.floors.get(module).items[0].origin,'test');
  assert.deepEqual(city.snapshot().declarationData,snapshot);
  assert.equal(city.declarations.search('absent').matched,0);
  assert.equal(city.declarations.search('',{module:'missing'}),null);
  assert.throws(()=>city.declarations.search('',{kind:'bad'}),/Invalid/);
  assert.throws(()=>city.declarations.search('',{offset:-1}),/Invalid/);
  assert.equal(city.declarations.summary().partialModules,1);
  const projected=city.declarations.moduleRelations(module);
  assert.equal(projected.relations.find(e=>e.to==='Nat').toModule,null);
  assert.equal(projected.relations.find(e=>e.kind==='proof').toModule,module);
  assert.equal(createMathlibCity(graph).declarations.summary().available,false);
  assert.equal(city.compare(graph,snapshot).declarations.declarations.modified.length,0);
  assert.throws(()=>createMathlibCity(graph,{declarations:{...snapshot,source:{...snapshot.source,revision:'0'.repeat(40)}}}),/revision/);
});

test('module relations, reverse paths, source floors and maps have backend parity',async()=>{
  const graph=await fixture(),city=createMathlibCity(graph),edge=city.edges[0];
  assert.ok(edge);
  assert.deepEqual(city.dependencyPath(edge.to,edge.from,'importers'),[edge.to,edge.from]);
  const relations=city.relations(edge.to);assert.ok(relations.incoming.some(n=>n.id===edge.from));
  const node=city.nodes.find(n=>(n.module.lineCount??0)>0);
  if(node){const floor=city.inspectFloor(node.id,0);assert.equal(floor.floor.kind,'source-range');assert.ok(floor.imports.every(i=>i.line>=floor.floor.start&&i.line<=floor.floor.end));}
  assert.equal(city.inspectFloor('missing',0),null);
  assert.throws(()=>city.inspectFloor(edge.from,-1),/Invalid/);
  assert.throws(()=>city.dependencyPath(edge.from,edge.to,'bad'),/Invalid/);
  const map={path:'Mathlib/Example/API-map.md',title:'Example',abstract:'Map',references:[graph.modules[0].path]};
  const mapped=createMathlibCity({...graph,maps:[map],counts:{...graph.counts,maps:1}});
  assert.deepEqual(mapped.neighborhood(graph.modules[0].id).maps,[map]);
  assert.equal(mapped.relations(graph.modules[0].id).mapRefs.length,1);
});

test('build and server input loader auto-load declarations and reject corrupt companion data',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-declarations-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const graph=await fixture(),snapshot=declarations(graph),input=path.join(directory,'mathlib.json'),output=path.join(directory,'city.json'),companion=path.join(directory,'mathlib-declarations.json');
  await writeFile(input,JSON.stringify(graph));await writeFile(companion,JSON.stringify(snapshot));
  assert.equal((await readMathlibCityInputs(input)).options.declarations.declarations.length,2);
  await buildMathlibCityFile(input,output);assert.equal(JSON.parse(await readFile(output,'utf8')).counts.declarations,2);
  await assert.rejects(buildMathlibCityFile(input,companion),/overwrite/);
  await writeFile(companion,'{invalid');await assert.rejects(readMathlibCityInputs(input),SyntaxError);
  assert.deepEqual(parseMathlibCityArgs(['in.json','out.json','--declarations','d.json']),{positional:['in.json','out.json'],options:{declarationsFile:'d.json'}});
  assert.throws(()=>parseMathlibCityArgs(['--declarations']),/Invalid/);
  assert.throws(()=>parseMathlibCityArgs(['--unknown','x']),/Invalid/);
});

test('Lean record adapter distinguishes proof edges, deduplicates, and checks extraction completeness',async()=>{
  const graph=await fixture(),module=graph.modules[0].id,lean=graph.source.toolchain.split(':v')[1];
  const records=[{record:'module',module,lean},{record:'declaration',id:'test',module,kind:'theorem',line:1,statement:'test : True',statementDependencies:['True','True'],bodyDependencies:['True.intro'],bodyKind:'proof'}];
  const snapshot=await adaptLeanDeclarationRecords(records,graph,{extractor:{name:'test',version:'1'}},{expectedModules:[module],complete:true});
  assert.equal(snapshot.coverage[0].status,'complete');
  assert.deepEqual(snapshot.dependencies,[{from:'test',to:'True',kind:'statement'},{from:'test',to:'True.intro',kind:'proof'}]);
  await assert.rejects(adaptLeanDeclarationRecords(records.slice(1),graph,{}, {expectedModules:[module]}),/Malformed/);
  await assert.rejects(adaptLeanDeclarationRecords([{...records[0],lean:'wrong'}],graph,{}, {expectedModules:[module]}),/Lean version/);
  await assert.rejects(adaptLeanDeclarationRecords([],graph,{}, {expectedModules:[module]}),/every requested/);
  await assert.rejects(adaptLeanDeclarationRecords([...records,records[1]],graph,{}, {expectedModules:[module]}),/duplicate/);
});

test('NDJSON preserves Unicode line separators across UTF-8 chunk boundaries',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-unicode-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const file=path.join(directory,'records.ndjson'),records=[{statement:'x'.repeat(65530)+'\u2028inside\u2029JSON',docstring:'A normal\nnewline and   text.'},{id:'second',statement:'\u2028\u2029'}];
  await writeFile(file,records.map(JSON.stringify).join('\r\n'));
  const actual=[];for await(const record of readLeanRecords([file]))actual.push(record);
  assert.deepEqual(actual,records);
});

test('Lean extractor records real theorem proof references and generated constants', {skip:!process.env.LEAN_BIN},async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'mathlib-kernel-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  await mkdir(path.join(directory,'Mathlib'));
  const source=path.join(directory,'Mathlib','Probe.lean'),olean=source.replace('.lean','.olean');
  await writeFile(source,'namespace Probe\n/-- A value. -/\ndef value : Nat := 7\ntheorem value_eq : value = 7 := rfl\ntheorem base : True := True.intro\ntheorem uses_base : True := base\nend Probe\n');
  execFileSync(process.env.LEAN_BIN,['-o',olean,source],{cwd:directory,stdio:'pipe'});
  const privateSource=path.join(directory,'Mathlib','Private.lean'),emptySource=path.join(directory,'Mathlib','Empty.lean');
  await writeFile(privateSource,'module\nprivate def secret : Nat := 9\n');
  await writeFile(emptySource,'import Mathlib.Probe\n');
  const env={...process.env,LEAN_PATH:directory};
  for(const file of [privateSource,emptySource])execFileSync(process.env.LEAN_BIN,['-o',file.replace('.lean','.olean'),file],{cwd:directory,env,stdio:'pipe'});
  const list=path.join(directory,'modules.txt'),out=path.join(directory,'out.ndjson');
  await writeFile(list,'Mathlib.Probe\nMathlib.Private\nMathlib.Empty');
  execFileSync(process.env.LEAN_BIN,['--run',path.resolve('scripts/mathlib-declarations.lean'),list,out],{cwd:directory,env,stdio:'pipe'});
  const records=[];for await(const record of readLeanRecords([out]))records.push(record);
  const theorem=records.find(r=>r.id==='Probe.value_eq');assert.equal(theorem.kind,'theorem');assert.equal(theorem.bodyKind,'proof');
  assert.ok(theorem.statementDependencies.includes('Probe.value'));
  assert.ok(records.find(r=>r.id==='Probe.uses_base').bodyDependencies.includes('Probe.base'));
  assert.ok(theorem.line>0);assert.ok(theorem.statement.includes('Probe.value_eq'));
  assert.equal(theorem.upstreamKind,'theorem');assert.equal(theorem.namespace,'Probe');
  assert.equal(theorem.private,false);assert.ok(theorem.sourceRange.endLine>=theorem.sourceRange.line);
  assert.ok(theorem.referenceTargets.some(t=>t.id==='Probe.value'&&t.module==='Mathlib.Probe'&&t.resolved));
  assert.equal(records.find(r=>r.id==='Probe.value').docstring.trim(),'A value.');
  assert.ok(records.some(r=>r.module==='Mathlib.Private'&&r.id?.includes('secret')));
  assert.ok(records.some(r=>r.module==='Mathlib.Private'&&r.id?.includes('secret')&&r.private));
  assert.equal(records.filter(r=>r.module==='Mathlib.Empty').length,1);
});
