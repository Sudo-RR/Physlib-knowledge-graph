import { validateGraph } from './validate.mjs';
import { buildDistricts } from '../site/city-model.js';
import { buildFloorIndex } from '../site/city-floors.js';
import { createMathlibDeclarations } from './mathlib-declarations.mjs';
import { createMathlibIndex } from '../site/mathlib-model.js';
import { neighborhood as moduleNeighborhood } from '../site/relationships.js';
import { clusterModules } from './cluster-modules.mjs';
import { compareSnapshots } from './diff-snapshots.mjs';
import { compareDeclarations } from './diff-declarations.mjs';

// This model has no renderer, DOM or WebGL; Physlib context is optional.
export function createMathlibCity(graph, { declarations, pilot, physlib, bridge } = {}) {
  const errors = validateGraph(graph);
  if (errors.length) throw Error(`Invalid Mathlib snapshot:\n${errors.join('\n')}`);
  if (graph.source.repository !== 'https://github.com/leanprover-community/mathlib4' ||
      graph.modules.some(m => m.library !== 'Mathlib' || !/^Mathlib(?:\.|$)/.test(m.id) || m.path !== `${m.id.replaceAll('.', '/')}.lean`)) {
    throw Error('Expected a Mathlib library snapshot with canonical module paths.');
  }
  const nodes = graph.modules.map(module => ({ id: module.id, library: 'Mathlib', module })).sort((a,b) => a.id.localeCompare(b.id));
  const modules = new Map(nodes.map(n => [n.id,n]));
  const incoming = new Map(nodes.map(n => [n.id,[]])), outgoing = new Map(nodes.map(n => [n.id,[]]));
  const edges = [], externalEdges = [], unresolvedEdges = [];
  for (const node of nodes) for (const imp of node.module.imports) {
    const edge = { from:node.id, to:imp.module, line:imp.line, kind:imp.kind };
    if (modules.has(edge.to)) { edges.push(edge); outgoing.get(edge.from).push(edge); incoming.get(edge.to).push(edge); }
    else if (/^Mathlib(?:\.|$)/.test(edge.to)) unresolvedEdges.push(edge);
    else externalEdges.push(edge);
  }
  const districts = buildDistricts(nodes);
  const folders = new Map([['Mathlib',{id:'Mathlib',parent:null,children:[],modules:[],count:0}]]);
  for (const node of nodes) {
    const parts = node.module.path.split('/').slice(0,-1);
    if (!parts.length) parts.push('Mathlib');
    let parent = null;
    for (let i=0;i<parts.length;i++) {
      const id=parts.slice(0,i+1).join('/');
      if (!folders.has(id)) { folders.set(id,{id,parent,children:[],modules:[],count:0}); folders.get(parent).children.push(id); }
      folders.get(id).count++; parent=id;
    }
    folders.get(parent).modules.push(node.id);
  }
  const sourceURL = (id,line) => {
    const node=modules.get(id); if(!node)return null;
    if(line!==undefined&&(!Number.isInteger(line)||line<1))throw Error('Invalid source line.');
    return `${graph.source.repository}/blob/${graph.source.revision}/${node.module.path}${line===undefined?'':`#L${line}`}`;
  };
  const declarationData=createMathlibDeclarations(graph,declarations,sourceURL);
  let cross=null;
  if(physlib||bridge||pilot){
    if(!physlib||!bridge)throw Error('Physlib integration requires both module snapshot and bridge.');
    const physlibErrors=validateGraph(physlib);if(physlibErrors.length)throw Error(`Invalid Physlib snapshot: ${physlibErrors.join('\n')}`);
    cross=createMathlibIndex(physlib,graph,bridge);
    const expectedEdges=[],expectedUnresolved=[];
    for(const m of physlib.modules)for(const imp of m.imports)if(/^Mathlib(?:\.|$)/.test(imp.module)){
      (modules.has(imp.module)?expectedEdges:expectedUnresolved).push({from:m.id,to:imp.module,line:imp.line});
    }
    const canonical=edges=>edges.map(e=>JSON.stringify([e.from,e.to,e.line])).sort().join('\n');
    if(canonical(bridge.edges)!==canonical(expectedEdges)||canonical(bridge.unresolved)!==canonical(expectedUnresolved))throw Error('Incomplete or invalid Physlib bridge.');
    if(pilot){
      if(pilot.schemaVersion!==1||pilot.source?.physlibRevision!==physlib.source.revision||pilot.source?.mathlibRevision!==graph.source.revision||pilot.source?.toolchain!==graph.source.toolchain||pilot.coverage!=='partial'||!Array.isArray(pilot.declarations)||!Array.isArray(pilot.targets)||!Array.isArray(pilot.edges))throw Error('Invalid declaration pilot provenance or format.');
      const ids=new Set(),targets=new Set();
      for(const d of pilot.declarations){if(!d||typeof d.id!=='string'||ids.has(d.id)||!cross.physlibModules.has(d.module))throw Error('Invalid pilot declaration.');ids.add(d.id);}
      for(const d of pilot.targets){if(!d||typeof d.id!=='string'||targets.has(d.id)||!modules.has(d.module)||
        (declarationData.index.declarations.has(d.id)&&declarationData.index.declarations.get(d.id).module!==d.module))throw Error('Invalid pilot target.');targets.add(d.id);}
      if(pilot.edges.some(e=>!e||!ids.has(e.from)||!targets.has(e.to)||!['statement','value'].includes(e.kind)))throw Error('Invalid pilot relationship.');
    }
  }
  const floors = buildFloorIndex(nodes,declarations,pilot);
  if(declarations)for(const building of floors.values())for(const item of building.items)if(declarationData.index.declarations.has(item.id))item.origin=declarations.source.extractor.name;
  const neighborhood = id => {
    const node=modules.get(id); if(!node)return null;
    return {node,imports:node.module.imports,importers:incoming.get(id),floors:floors.get(id),sourceURL:sourceURL(id),
      maps:graph.maps.filter(m=>m.references.includes(node.module.path)),physlibImporters:cross?.cross.get(id)??[]};
  };
  // Iterative traversals handle the complete library without recursion limits.
  const closure = (id,direction='imports') => {
    if(!['imports','importers'].includes(direction))throw Error('Invalid dependency direction.');
    if(!modules.has(id))return null;
    const adjacency=direction==='imports'?outgoing:incoming, key=direction==='imports'?'to':'from';
    const seen=new Set([id]), queue=[id];
    for(let i=0;i<queue.length;i++)for(const edge of adjacency.get(queue[i]))if(!seen.has(edge[key])){seen.add(edge[key]);queue.push(edge[key]);}
    return queue.slice(1);
  };
  const dependencyPath = (from,to,direction='imports') => {
    if(!['imports','importers'].includes(direction))throw Error('Invalid dependency direction.');
    if(!modules.has(from)||!modules.has(to))return null;
    const previous=new Map([[from,null]]),queue=[from];
    const adjacency=direction==='imports'?outgoing:incoming,key=direction==='imports'?'to':'from';
    for(let i=0;i<queue.length&&!previous.has(to);i++)for(const edge of adjacency.get(queue[i]))if(!previous.has(edge[key])){previous.set(edge[key],queue[i]);queue.push(edge[key]);}
    if(!previous.has(to))return null;
    const result=[];for(let id=to;id!==null;id=previous.get(id))result.push(id);
    return result.reverse();
  };
  const search = (text,{offset=0,limit=50}={}) => {
    if(typeof text!=='string'||!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>1000)throw Error('Invalid search parameters.');
    const query=text.toLowerCase(),matches=nodes.filter(n=>n.id.toLowerCase().includes(query)||n.module.path.toLowerCase().includes(query));
    return {total:matches.length,offset,limit,modules:matches.slice(offset,offset+limit)};
  };
  const inspectFloor=(id,index)=>{
    if(!Number.isInteger(index)||index<0)throw Error('Invalid floor index.');
    const building=floors.get(id),floor=building?.floors[index];if(!floor)return null;
    return {module:id,coverage:building.coverage,floor,sourceURL:sourceURL(id,floor.start),
      imports:floor.kind==='source-range'?modules.get(id).module.imports.filter(i=>i.line>=floor.start&&i.line<=floor.end):[],
      declarations:floor.items.map(d=>declarationData.detail(d.id)??{declaration:d,coverage:'partial'})};
  };
  const pilotNeighborhood=id=>{
    if(!pilot)return null;
    const edges=pilot.edges.filter(e=>e.from===id||e.to===id),from=new Set(edges.map(e=>e.from)),to=new Set(edges.map(e=>e.to));
    return {source:pilot.source,coverage:pilot.coverage,
      declarations:pilot.declarations.filter(d=>d.id===id||from.has(d.id)),targets:pilot.targets.filter(d=>d.id===id||to.has(d.id)),edges};
  };
  let clusterCache;
  const counts={modules:nodes.length,maps:graph.maps.length,districts:districts.length,folders:folders.size,imports:edges.length,externalImports:externalEdges.length,unresolvedLocalImports:unresolvedEdges.length,declarations:declarationData.snapshot.declarations.length,declarationDependencies:declarationData.snapshot.dependencies.length};
  const snapshot = () => ({schemaVersion:1,kind:'mathlib-city',source:graph.source,counts,
    nodes,edges,externalEdges,unresolvedEdges,maps:graph.maps,unresolvedMapReferences:graph.unresolvedMapReferences,
    declarationData:declarations??null,pilot:pilot??null,bridge:bridge??null,
    districts:districts.map(d=>({...d,nodes:d.nodes.map(n=>n.id)})),folders:[...folders.values()],floors:[...floors.values()]});
  return {nodes,edges,externalEdges,unresolvedEdges,districts,folders,floors,modules,incoming,outgoing,source:graph.source,counts,neighborhood,closure,dependencyPath,search,sourceURL,snapshot,
    declarations:declarationData,inspectFloor,pilotNeighborhood,maps:graph.maps,
    relations:(id,limit=24,mapLimit=6)=>{if(!Number.isInteger(limit)||limit<1||!Number.isInteger(mapLimit)||mapLimit<1)throw Error('Invalid relation limits.');return modules.has(id)?moduleNeighborhood(modules.get(id).module,graph.modules,graph.maps,limit,mapLimit):null;},
    clusters:()=>clusterCache??=clusterModules(graph),
    compare:(before,beforeDeclarations)=>{const errors=validateGraph(before);if(errors.length||before.source.repository!==graph.source.repository)throw Error('Invalid comparison snapshot.');
      const result={modules:compareSnapshots(before,graph)};
      if(beforeDeclarations){createMathlibDeclarations(before,beforeDeclarations,()=>null);if(!declarations)throw Error('Current declaration snapshot is unavailable.');result.declarations=compareDeclarations(beforeDeclarations,declarations);}return result;}};
}
