import { validateDeclarations, declarationKinds } from '../site/declarations.js';
import { createDeclarationPathIndex, findDeclarationPath, findDeclarationDependents } from '../site/declaration-paths.js';

export function createMathlibDeclarations(graph, snapshot, sourceURL) {
  if (snapshot) {
    const errors=validateDeclarations(snapshot,graph);
    if(snapshot.source?.repository && snapshot.source.repository!==graph.source.repository)errors.push('Declaration repository does not match.');
    if(errors.length)throw Error(`Invalid Mathlib declarations:\n${errors.join('\n')}`);
  }
  const data=snapshot??{schemaVersion:1,source:null,coverage:[],declarations:[],dependencies:[]};
  const index=createDeclarationPathIndex(data),byModule=new Map(),coverage=new Map(data.coverage.map(c=>[c.module,c.status]));
  const outgoing=new Map(),incoming=new Map();
  for(const declaration of data.declarations){
    if(!byModule.has(declaration.module))byModule.set(declaration.module,[]);
    byModule.get(declaration.module).push(declaration);
  }
  for(const items of byModule.values())items.sort((a,b)=>a.id.localeCompare(b.id));
  for(const edge of data.dependencies){
    if(!outgoing.has(edge.from))outgoing.set(edge.from,[]);
    if(!incoming.has(edge.to))incoming.set(edge.to,[]);
    outgoing.get(edge.from).push(edge);incoming.get(edge.to).push(edge);
  }
  const search=(query='',{module,kind='all',offset=0,limit=50}={})=>{
    if(typeof query!=='string'||!['all',...declarationKinds].includes(kind)||!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>1000)throw Error('Invalid declaration search parameters.');
    if(module&&!graph.modules.some(m=>m.id===module))return null;
    const needle=query.trim().toLowerCase(),all=module?byModule.get(module)??[]:data.declarations;
    const matches=all.filter(d=>(kind==='all'||d.kind===kind)&&(!needle||d.id.toLowerCase().includes(needle)));
    return {coverage:module?coverage.get(module)??'unavailable':summary(),total:all.length,matched:matches.length,offset,limit,declarations:matches.slice(offset,offset+limit)};
  };
  const detail=id=>{
    const declaration=index.declarations.get(id);if(!declaration)return null;
    return {declaration,coverage:coverage.get(declaration.module),source:data.source,
      sourceURL:sourceURL(declaration.module,declaration.line??undefined),
      outgoing:outgoing.get(id)??[],incoming:incoming.get(id)??[],
      externalDependencies:(outgoing.get(id)??[]).filter(e=>!index.declarations.has(e.to))};
  };
  const summary=()=>({available:!!snapshot,indexedModules:coverage.size,totalModules:graph.modules.length,
    completeModules:data.coverage.filter(c=>c.status==='complete').length,partialModules:data.coverage.filter(c=>c.status==='partial').length,
    unavailableModules:graph.modules.length-coverage.size,declarations:data.declarations.length,dependencies:data.dependencies.length,source:data.source});
  const moduleRelations=(module,direction='both')=>{
    if(!['dependencies','dependents','both'].includes(direction))throw Error('Invalid declaration relation direction.');
    if(!graph.modules.some(m=>m.id===module))return null;
    const relations=[],seen=new Set();
    for(const declaration of byModule.get(module)??[]){
      const edges=[...(direction==='dependents'?[]:outgoing.get(declaration.id)??[]),...(direction==='dependencies'?[]:incoming.get(declaration.id)??[])];
      for(const edge of edges){const key=JSON.stringify([edge.from,edge.to,edge.kind]);if(seen.has(key))continue;seen.add(key);
        const from=index.declarations.get(edge.from),to=index.declarations.get(edge.to);
        relations.push({...edge,fromModule:from.module,toModule:to?.module??null,targetIndexed:!!to});
      }
    }
    return {module,coverage:coverage.get(module)??'unavailable',relations};
  };
  return {snapshot:data,index,byModule,coverage,outgoing,incoming,search,detail,summary,moduleRelations,
    path:(from,to,options)=>findDeclarationPath(index,from,to,options),
    dependents:(id,options)=>findDeclarationDependents(index,id,options)};
}
