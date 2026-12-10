import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMathlibCity } from './mathlib-city.mjs';
import { readMathlibCityInputs, parseMathlibCityArgs, jsonChunks } from './mathlib-city-files.mjs';

export function mathlibCityServer(city) {
  return createServer((req,res)=>{
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'});const stream=Readable.from(jsonChunks(data));stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);};
    if(req.method!=='GET'){res.setHeader('Allow','GET');send(405,{error:'Method not allowed'});return;}
    try {
      const url=new URL(req.url,'http://localhost'),q=url.searchParams,id=q.get('id');
      const integer=(key,fallback)=>q.has(key)?Number(q.get(key)):fallback;
      let result;
      switch(url.pathname){
        case '/api/mathlib-city': result=city.snapshot();break;
        case '/api/mathlib-city/summary': result={source:city.source,counts:city.counts,declarations:city.declarations.summary()};break;
        case '/api/mathlib-city/search': result=city.search(q.get('q')??'',{offset:integer('offset',0),limit:integer('limit',50)});break;
        case '/api/mathlib-city/module': if(!id)throw Error('id is required.');result=city.neighborhood(id);break;
        case '/api/mathlib-city/dependencies': if(!id)throw Error('id is required.');result=city.closure(id,q.get('direction')??'imports');break;
        case '/api/mathlib-city/path': if(!q.get('from')||!q.get('to'))throw Error('from and to are required.');result=city.dependencyPath(q.get('from'),q.get('to'),q.get('direction')??'imports');break;
        case '/api/mathlib-city/relations': if(!id)throw Error('id is required.');result=city.relations(id,integer('limit',24),integer('mapLimit',6));break;
        case '/api/mathlib-city/floor': if(!id||!q.has('index'))throw Error('id and index are required.');result=city.inspectFloor(id,integer('index'));break;
        case '/api/mathlib-city/maps': result=city.maps;break;
        case '/api/mathlib-city/clusters': result=city.clusters();break;
        case '/api/mathlib-city/declarations': result=city.declarations.search(q.get('q')??'',{module:q.get('module')??undefined,kind:q.get('kind')??'all',offset:integer('offset',0),limit:integer('limit',50)});break;
        case '/api/mathlib-city/declaration': if(!id)throw Error('id is required.');result=city.declarations.detail(id);break;
        case '/api/mathlib-city/declaration-relations': if(!q.get('module'))throw Error('module is required.');result=city.declarations.moduleRelations(q.get('module'),q.get('direction')??'both');break;
        case '/api/mathlib-city/declaration-path': if(!q.get('from')||!q.get('to'))throw Error('from and to are required.');result=city.declarations.path(q.get('from'),q.get('to'),{direction:q.get('direction')??'dependencies',limit:integer('limit',2000)});break;
        case '/api/mathlib-city/declaration-dependents': if(!id)throw Error('id is required.');result=city.declarations.dependents(id,{depth:integer('depth',2),limit:integer('limit',100)});break;
        case '/api/mathlib-city/pilot': if(!id)throw Error('id is required.');result=city.pilotNeighborhood(id);break;
        case '/api/mathlib-city/districts': result=city.districts.map(d=>({...d,nodes:d.nodes.map(n=>n.id)}));break;
        case '/api/mathlib-city/folders': result=[...city.folders.values()];break;
        default: send(404,{error:'Unknown endpoint'});return;
      }
      if(result===null)send(404,{error:'Module or dependency path not found'});else send(200,result);
    }catch(error){send(400,{error:error.message});}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const {positional:[file='site/data/mathlib.json',port='4174'],options}=parseMathlibCityArgs(process.argv.slice(2));
  if(!/^\d+$/.test(port)||Number(port)<1||Number(port)>65535)throw Error('Invalid port.');
  const loaded=await readMathlibCityInputs(file,options),city=createMathlibCity(loaded.graph,loaded.options);
  mathlibCityServer(city).listen(Number(port),'127.0.0.1',()=>console.log(`Mathlib City backend: http://127.0.0.1:${port}/api/mathlib-city/summary`));
}
