import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readMathlibCityInputs, parseMathlibCityArgs, writeJsonAtomic } from './mathlib-city-files.mjs';
import { createMathlibCity } from './mathlib-city.mjs';
import { mathlibCityServer } from './serve-mathlib-city.mjs';

// Whole-library acceptance check against real data, including the public JSON API.
export async function auditMathlibCity(input='site/data/mathlib.json',output='site/data/mathlib-city.json',options={}) {
  const protectedFiles=[input,path.join(path.dirname(input),'mathlib-declarations.json'),...['declarations','physlib','bridge','pilot'].map(key=>options[`${key}File`]).filter(Boolean)].map(file=>path.resolve(file));
  if([output,`${output}.audit.json`].some(file=>protectedFiles.includes(path.resolve(file))))throw Error('Audit output must not overwrite an input snapshot.');
  const loaded=await readMathlibCityInputs(input,options),city=createMathlibCity(loaded.graph,loaded.options),summary=city.declarations.summary();
  assert.equal(summary.completeModules,city.nodes.length,'Every Mathlib module must have complete declaration coverage.');
  assert.ok(summary.declarations>0,'Declaration data is required.');
  const dependencyKinds={statement:0,proof:0,unspecified:0};let example;
  for(const edge of city.declarations.snapshot.dependencies){
    dependencyKinds[edge.kind]++;
    if(!example&&edge.kind==='proof'&&city.declarations.index.declarations.has(edge.to)){
      const declaration=city.declarations.index.declarations.get(edge.from);
      if(!declaration.generated&&declaration.line)example={declaration,edge};
    }
  }
  assert.ok(example,'At least one source theorem must have an indexed proof prerequisite.');
  const server=mathlibCityServer(city);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const base=`http://127.0.0.1:${server.address().port}/api/mathlib-city`;
    const get=async(endpoint,params={})=>{const response=await fetch(`${base}${endpoint}?${new URLSearchParams(params)}`);assert.equal(response.status,200,endpoint);return response.json();};
    const live=await get('/summary');assert.equal(live.declarations.completeModules,city.nodes.length);assert.equal(live.counts.declarations,summary.declarations);
    const detail=await get('/declaration',{id:example.declaration.id});assert.ok(detail.outgoing.some(e=>e.to===example.edge.to&&e.kind==='proof'));
    const proofPath=await get('/declaration-path',{from:example.edge.from,to:example.edge.to});assert.equal(proofPath.status,'found');
    const dependents=await get('/declaration-dependents',{id:example.edge.to,depth:'1'});assert.equal(dependents.status,'ok');assert.ok(dependents.nodes.length>0);
    const moduleResult=await get('/module',{id:example.declaration.module});assert.equal(moduleResult.floors.coverage,'complete');
    const floor=await get('/floor',{id:example.declaration.module,index:'0'});assert.equal(floor.floor.kind,'declarations');
    const edge=city.edges[0],reverse=await get('/path',{from:edge.to,to:edge.from,direction:'importers'});assert.deepEqual(reverse,[edge.to,edge.from]);
  }finally{await new Promise(resolve=>server.close(resolve));}
  await writeJsonAtomic(output,city.snapshot());
  const report={schemaVersion:1,verifiedAt:new Date().toISOString(),source:city.source,counts:city.counts,
    coverage:summary,dependencyKinds,apiChecks:'passed',
    bridgeEdges:loaded.options.bridge?.edges.length??0,pilotEdges:loaded.options.pilot?.edges.length??0,
    example:{id:example.declaration.id,module:example.declaration.module,proofPrerequisite:example.edge.to,sourceURL:city.sourceURL(example.declaration.module,example.declaration.line)}};
  await writeJsonAtomic(`${output}.audit.json`,report);
  return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const {positional:[input,output],options}=parseMathlibCityArgs(process.argv.slice(2));
  console.log(JSON.stringify(await auditMathlibCity(input,output,options),null,2));
}
