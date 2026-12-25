import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { readFile, writeFile, mkdtemp, rm, readdir, access, mkdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateGraph } from './validate.mjs';
import { validateDeclarations } from '../site/declarations.js';
import { writeJsonAtomic } from './mathlib-city-files.mjs';
import { extractionContext, sourceRepositories } from './declaration-environment.mjs';

const extractor=fileURLToPath(new URL('./mathlib-declarations.lean',import.meta.url));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function adaptLeanDeclarationRecords(records,graph,source,{expectedModules=graph.modules.map(m=>m.id),complete=false,context}={}) {
  const moduleById=new Map(graph.modules.map(m=>[m.id,m])),moduleIds=new Set(moduleById.keys()),expected=new Set(expectedModules),covered=new Set(),ids=new Set(),declarations=[],dependencies=[];
  const lean=graph.source.toolchain.match(/:v(.+)$/)?.[1];
  for await(const item of records){
    if(!item||!expected.has(item.module)||!moduleIds.has(item.module))throw Error('Unexpected declaration module.');
    if(item.record==='module'){
      if(covered.has(item.module)||item.lean!==lean)throw Error('Duplicate module or mismatched Lean version.');
      covered.add(item.module);continue;
    }
    if(item.record!=='declaration'||!covered.has(item.module)||typeof item.id!=='string'||!item.id||ids.has(item.id)||
       !Array.isArray(item.statementDependencies)||!Array.isArray(item.bodyDependencies)||
       [...item.statementDependencies,...item.bodyDependencies].some(id=>typeof id!=='string'||!id)||
       !['proof','unspecified'].includes(item.bodyKind))throw Error('Malformed or duplicate Lean declaration record.');
    ids.add(item.id);
    const {record,statementDependencies,bodyDependencies,bodyKind,referenceTargets,...declaration}=item;
    const module=moduleById.get(item.module);
    if(referenceTargets){
      if(!Array.isArray(referenceTargets)||referenceTargets.some(t=>typeof t?.id!=='string'||!(t.module===null||typeof t.module==='string')||typeof t.resolved!=='boolean'))throw Error('Malformed dependency ownership metadata.');
      declaration.path=module.path;declaration.directory=path.posix.dirname(module.path);
    }
    declarations.push(declaration);
    const targets=new Map((referenceTargets??[]).map(t=>[t.id,t]));
    const edge=(target,kind,referenceKind)=>({from:item.id,to:target,kind,...(referenceTargets?{referenceKind,...(context?context.target(targets.get(target)):{targetModule:targets.get(target)?.module??null,targetScope:targets.get(target)?.resolved?'external':'unresolved'})}:{})});
    for(const target of new Set(statementDependencies))dependencies.push(edge(target,'statement','type'));
    for(const target of new Set(bodyDependencies))dependencies.push(edge(target,bodyKind,bodyKind==='proof'?'proof':'value'));
  }
  if(covered.size!==expected.size)throw Error('Declaration extraction did not cover every requested module.');
  declarations.sort((a,b)=>a.id.localeCompare(b.id));
  dependencies.sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to)||a.kind.localeCompare(b.kind));
  const result={schemaVersion:1,source:{...source,repository:graph.source.repository,revision:graph.source.revision,toolchain:graph.source.toolchain},
    coverage:[...covered].sort().map(module=>({module,status:complete?'complete':'partial'})),declarations,dependencies};
  const errors=validateDeclarations(result,graph);if(errors.length)throw Error(`Invalid extracted declarations: ${errors.join('\n')}`);
  return result;
}

export async function* readLeanLines(files){
  for(const file of files){
    const input=createReadStream(file,{encoding:'utf8'});let pending='';
    // Node readline also splits U+2028/U+2029, which are valid literal JSON string characters.
    // NDJSON records are delimited by LF only; preserve every other Unicode character.
    try{
      for await(const chunk of input){pending+=chunk;let start=0,end;
        while((end=pending.indexOf('\n',start))!==-1){yield pending.slice(start,end).replace(/\r$/,'');start=end+1;}
        pending=pending.slice(start);
      }
      if(pending)yield pending.replace(/\r$/,'');
    }finally{input.destroy();}
  }
}
export async function* readLeanRecords(files){for await(const line of readLeanLines(files))if(line.trim())yield JSON.parse(line);}

async function hashFile(file){const digest=createHash('sha256');for await(const chunk of createReadStream(file))digest.update(chunk);return digest.digest('hex');}

const run=(command,args,options)=>new Promise((resolve,reject)=>{
  const child=spawn(command,args,{stdio:'inherit',...options});
  child.once('error',reject);child.once('exit',(code,signal)=>code===0?resolve():reject(Error(`${command} failed (${signal??code}).`)));
});

export async function extractMathlibDeclarations({root='.physlib-source/.lake/packages/mathlib',graphFile='site/data/mathlib.json',output='site/data/mathlib-declarations.json',lean=process.env.LEAN_BIN||'lean',lake=process.env.LAKE_BIN||'lake',skipBuild=false,batchSize=64,multiPass=false,modules,sourceId='mathlib'}={}) {
  root=path.resolve(root);graphFile=path.resolve(graphFile);output=path.resolve(output);
  if(output===graphFile)throw Error('Declaration output must not overwrite the module snapshot.');
  if(!Number.isInteger(batchSize)||batchSize<1)throw Error('Invalid batch size.');
  const graph=JSON.parse(await readFile(graphFile,'utf8')),errors=validateGraph(graph);
  if(errors.length||graph.source.repository!==sourceRepositories[sourceId])throw Error('Invalid library module snapshot.');
  const check=()=>{if(git(root,'rev-parse','HEAD')!==graph.source.revision||git(root,'status','--porcelain'))throw Error('Mathlib checkout is dirty or does not match the module snapshot.');};
  check();
  if((await readFile(path.join(root,'lean-toolchain'),'utf8')).trim()!==graph.source.toolchain)throw Error('Mathlib toolchain mismatch.');
  const version=execFileSync(lean,['--version'],{encoding:'utf8'}),expectedVersion=graph.source.toolchain.match(/:v(.+)$/)?.[1];
  if(!expectedVersion||!version.includes(`version ${expectedVersion},`))throw Error('Lean executable does not match the snapshot toolchain.');
  const requested=modules??graph.modules.map(m=>m.id),valid=new Set(graph.modules.map(m=>m.id));
  if(!requested.length||new Set(requested).size!==requested.length||requested.some(m=>!valid.has(m)))throw Error('Invalid module selection.');
  let context=await extractionContext(root,graph,sourceId,{selectedModules:requested});
  const temporary=await mkdtemp(path.join(tmpdir(),'mathlib-declarations-'));
  try{
    const searchPaths=[path.join(root,'.lake','build','lib','lean'),...context.dependencySearchPaths];
    // Both standalone and Physlib-pinned Lake dependency layouts are supported.
    for(const directory of [path.join(root,'.lake','packages'),path.resolve(root,'..')]){
      let entries;try{entries=await readdir(directory,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')continue;throw error;}
      for(const entry of entries)if(entry.isDirectory()){
        const lib=path.join(directory,entry.name,'.lake','build','lib','lean');
        try{await access(lib);searchPaths.push(lib);}catch(error){if(error.code!=='ENOENT')throw error;}
      }
    }
    const env={...process.env,LEAN_PATH:[...new Set(searchPaths),process.env.LEAN_PATH].filter(Boolean).join(path.delimiter)};
    const source={repository:graph.source.repository,revision:graph.source.revision,toolchain:graph.source.toolchain,
      extractor:{name:'lean-kernel-declarations',version:'1.1.0'},extractorSha256:hash(await readFile(extractor)),
      adapterSha256:hash(await readFile(fileURLToPath(import.meta.url))),
      environmentAdapterSha256:hash(await readFile(new URL('./declaration-environment.mjs',import.meta.url))),
      generatedAt:new Date().toISOString(),scope:'all kernel constants owned by requested modules, including generated constants',
      buildVerified:!skipBuild,
      sourceId,environment:context.environment,environmentId:context.environment.id,dependencyMathlib:context.dependencyMathlib,...(context.dependencyPhyslib&&{dependencyPhyslib:context.dependencyPhyslib}),
      contract:{id:'city-declaration-graph',version:1},
      moduleInventoryModules:graph.modules.length,selectedModuleCount:requested.length,
      dependencySemantics:'Direct constants in types (statement), theorem values (proof), and other values (unspecified); external names remain unindexed.'};
    const shards=[],coverage=[],counts={declarations:0,dependencies:0};
    const shardDirectory=`${output}.shards`;
    const keyFor=selected=>hash(JSON.stringify([sourceId,graph.source.revision,graph.source.toolchain,source.environmentId,source.extractorSha256,source.adapterSha256,source.environmentAdapterSha256,skipBuild,selected]));
    const cacheFiles=selected=>{const key=keyFor(selected),file=path.join(shardDirectory,`${key}.json`);return {key,file,meta:`${file}.meta`};};
    const hasCheckpoint=async selected=>{
      const cache=cacheFiles(selected);
      try{const meta=JSON.parse(await readFile(cache.meta,'utf8')),bytes=await readFile(cache.file),part=JSON.parse(bytes);
        return meta.key===cache.key&&hash(bytes)===meta.sha256&&!validateDeclarations(part,graph).length&&part.coverage.length===selected.length&&part.coverage.every(c=>selected.includes(c.module));}
      catch(error){if(error.code&&error.code!=='ENOENT')throw error;return false;}
    };
    if(!multiPass){
      const pending=[],moduleBatch=new Map();
      for(let offset=0;offset<requested.length;offset+=batchSize){
        const selected=requested.slice(offset,offset+batchSize);
        if(await hasCheckpoint(selected))continue;
        pending.push(...selected);for(const module of selected)moduleBatch.set(module,offset);
      }
      if(pending.length){
        // Build import roots once. Validate reachability before relying on an umbrella target.
        if(!skipBuild){
          const wanted=new Set(pending),byId=new Map(graph.modules.map(m=>[m.id,m])),imported=new Set();
          for(const module of pending)for(const imp of byId.get(module).imports)if(wanted.has(imp.module))imported.add(imp.module);
          const roots=pending.filter(m=>!imported.has(m)),seen=new Set(roots),queue=[...roots];
          for(let i=0;i<queue.length;i++)for(const imp of byId.get(queue[i]).imports)if(byId.has(imp.module)&&!seen.has(imp.module)){seen.add(imp.module);queue.push(imp.module);}
          for(const module of pending)if(!seen.has(module))roots.push(module);
          for(let i=0;i<roots.length;i+=64)await run(lake,['build',...roots.slice(i,i+64).map(m=>`+${m}`)],{cwd:root});
        }
        context=await extractionContext(root,graph,sourceId,{verifyCheckouts:!skipBuild,selectedModules:requested});
        source.environment=context.environment;source.environmentId=context.environment.id;source.dependencyMathlib=context.dependencyMathlib;if(context.dependencyPhyslib)source.dependencyPhyslib=context.dependencyPhyslib;
        const list=path.join(temporary,'all.txt'),temporaryRaw=path.join(temporary,'all.ndjson');
        const rawKey=hash(JSON.stringify([graph.source.revision,graph.source.toolchain,source.extractorSha256,skipBuild,pending]));
        const raw=path.join(`${output}.raw`,`${rawKey}.ndjson`),rawMeta=`${raw}.meta`;
        let reuse=false;
        try{const meta=JSON.parse(await readFile(rawMeta,'utf8'));reuse=meta.key===rawKey&&meta.sha256===await hashFile(raw);}
        catch(error){if(error.code&&error.code!=='ENOENT')throw error;}
        if(reuse)console.error('Reusing complete, hashed Lean export.');
        else{
          await writeFile(list,pending.join('\n'));
          console.error(`Importing ${pending.length} modules in one Lean pass.`);
          await run(lean,['--run',extractor,list,temporaryRaw],{cwd:root,env});
          check();
          if(hash(await readFile(extractor))!==source.extractorSha256)throw Error('Lean exporter changed during extraction.');
          await mkdir(path.dirname(raw),{recursive:true});await rename(temporaryRaw,raw);
          await writeJsonAtomic(rawMeta,{key:rawKey,sha256:await hashFile(raw),completedAt:new Date().toISOString()});
        }
        const streams=new Map();
        try{
          for await(const line of readLeanLines([raw])){if(!line.trim())continue;const item=JSON.parse(line),offset=moduleBatch.get(item.module);
            if(offset===undefined)throw Error('Unexpected module in full declaration export.');
            if(!streams.has(offset)){
              const stream=createWriteStream(path.join(temporary,`${offset}.ndjson`),{encoding:'utf8'});
              stream.on('error',()=>{});streams.set(offset,stream);
            }
            const stream=streams.get(offset);if(stream.errored)throw stream.errored;if(!stream.write(`${line}\n`))await once(stream,'drain');
          }
          for(const stream of streams.values())stream.end();
          await Promise.all([...streams.values()].map(stream=>finished(stream)));
        }finally{for(const stream of streams.values())stream.destroy();}
      }
    }
    for(let offset=0;offset<requested.length;offset+=batchSize){
      const selected=requested.slice(offset,offset+batchSize),list=path.join(temporary,`${offset}.txt`),file=path.join(temporary,`${offset}.ndjson`);
      const key=keyFor(selected);
      const shardFile=path.join(shardDirectory,`${key}.json`),metaFile=`${shardFile}.meta`;
      console.error(`Mathlib declarations ${offset+1}–${offset+selected.length} / ${requested.length}`);
      let part,bytes;
      try{
        bytes=await readFile(shardFile);const meta=JSON.parse(await readFile(metaFile,'utf8'));
        if(meta.key!==key||meta.sha256!==hash(bytes))throw Error('Invalid checkpoint hash.');
        part=JSON.parse(bytes);
        if(validateDeclarations(part,graph).length||part.coverage.length!==selected.length||part.coverage.some(c=>!selected.includes(c.module)))throw Error('Invalid checkpoint data.');
        console.error('Reusing verified extraction checkpoint.');
      }catch(error){
        if(error.code && !['ENOENT'].includes(error.code))throw error;
        part=null;
      }
      if(!part){
        if(multiPass){
          if(!skipBuild)await run(lake,['build',...selected.map(m=>`+${m}`)],{cwd:root});
          context=await extractionContext(root,graph,sourceId,{verifyCheckouts:!skipBuild,selectedModules:requested});
          source.environment=context.environment;source.environmentId=context.environment.id;source.dependencyMathlib=context.dependencyMathlib;if(context.dependencyPhyslib)source.dependencyPhyslib=context.dependencyPhyslib;
          await writeFile(list,selected.join('\n'));
          await run(lean,['--run',extractor,list,file],{cwd:root,env});
        }
        const rawHash=createHash('sha256');for await(const chunk of createReadStream(file))rawHash.update(chunk);
        part=await adaptLeanDeclarationRecords(readLeanRecords([file]),graph,{...source,rawSha256:rawHash.digest('hex')},{expectedModules:selected,complete:!skipBuild,context});
        await writeJsonAtomic(shardFile,part);bytes=await readFile(shardFile);
        await writeJsonAtomic(metaFile,{key,sha256:hash(bytes)});
        await rm(file,{force:true});
      }
      shards.push({path:path.relative(path.dirname(output),shardFile).split(path.sep).join('/'),sha256:hash(bytes),bytes:bytes.length,modules:part.coverage.map(c=>c.module),declarations:part.declarations.length,dependencies:part.dependencies.length});
      coverage.push(...part.coverage);counts.declarations+=part.declarations.length;counts.dependencies+=part.dependencies.length;
    }
    check();
    if(!skipBuild)await extractionContext(root,graph,sourceId,{verifyCheckouts:true,selectedModules:requested});
    if(hash(await readFile(extractor))!==source.extractorSha256||hash(await readFile(fileURLToPath(import.meta.url)))!==source.adapterSha256||hash(await readFile(new URL('./declaration-environment.mjs',import.meta.url)))!==source.environmentAdapterSha256)throw Error('Extractor code changed during extraction.');
    const snapshot={schemaVersion:1,kind:'mathlib-declaration-manifest',source,coverage,counts,shards};
    await writeJsonAtomic(output,snapshot);
    console.log(`Wrote ${counts.declarations} Mathlib declarations and ${counts.dependencies} dependencies (${coverage.length}/${graph.modules.length} modules).`);
    return snapshot;
  }finally{await rm(temporary,{recursive:true,force:true});}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const positional=[],options={},modules=[];
  const keys={'--lean':'lean','--lake':'lake','--batch-size':'batchSize','--module':'module','--source':'sourceId'};
  for(let i=2;i<process.argv.length;i++){
    const arg=process.argv[i];
    if(arg==='--skip-build')options.skipBuild=true;
    else if(arg==='--multi-pass')options.multiPass=true;
    else if(arg.startsWith('--')){const key=keys[arg],value=process.argv[++i];if(!key||!value)throw Error(`Invalid option ${arg}`);if(key==='module')modules.push(value);else options[key]=key==='batchSize'?Number(value):value;}
    else positional.push(arg);
  }
  if(positional.length>3)throw Error('Usage: extract-mathlib-declarations.mjs [checkout] [graph.json] [output.json] [--source mathlib|physlib|frontier] [--skip-build] [--multi-pass] [--module name] [--lean executable] [--lake executable] [--batch-size n]');
  const [root,graphFile,output]=positional;
  await extractMathlibDeclarations({...options,root,graphFile,output,...(modules.length?{modules}:{} )});
}
