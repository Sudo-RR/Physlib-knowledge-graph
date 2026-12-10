import { readFile, mkdir, rm, access, cp } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export async function readDeclarationSnapshot(file) {
  const data=JSON.parse(await readFile(file,'utf8'));
  if(data.kind!=='mathlib-declaration-manifest')return data;
  if(data.schemaVersion!==1||!data.source||!Array.isArray(data.shards)||!Array.isArray(data.coverage)||!data.counts)throw Error('Invalid declaration manifest.');
  const directory=path.dirname(path.resolve(file)),snapshot={schemaVersion:1,source:data.source,coverage:[],declarations:[],dependencies:[]},seen=new Set(),strings=new Map();
  // Dependency endpoints repeat millions of times. Share name strings between shards and records.
  const intern=value=>{if(typeof value!=='string')return value;const previous=strings.get(value);if(previous!==undefined)return previous;strings.set(value,value);return value;};
  for(const shard of data.shards){
    if(!shard||typeof shard.path!=='string'||path.isAbsolute(shard.path)||! /^[a-f0-9]{64}$/.test(shard.sha256??''))throw Error('Invalid declaration shard reference.');
    const target=path.resolve(directory,shard.path);
    if(!target.startsWith(directory+path.sep)||seen.has(target))throw Error('Unsafe or duplicate declaration shard.');seen.add(target);
    const bytes=await readFile(target);
    if(createHash('sha256').update(bytes).digest('hex')!==shard.sha256)throw Error('Declaration shard hash mismatch.');
    const part=JSON.parse(bytes);
    if(part.schemaVersion!==1||part.source?.repository!==data.source.repository||part.source?.revision!==data.source.revision||part.source?.toolchain!==data.source.toolchain||part.source?.extractorSha256!==data.source.extractorSha256||part.source?.adapterSha256!==data.source.adapterSha256||part.source?.buildVerified!==data.source.buildVerified||JSON.stringify(part.source?.extractor)!==JSON.stringify(data.source.extractor)||!Array.isArray(part.coverage)||!Array.isArray(part.declarations)||!Array.isArray(part.dependencies))throw Error('Declaration shard provenance mismatch.');
    for(const item of part.coverage){item.module=intern(item.module);snapshot.coverage.push(item);}
    for(const item of part.declarations){item.id=intern(item.id);item.module=intern(item.module);item.kind=intern(item.kind);snapshot.declarations.push(item);}
    for(const item of part.dependencies){item.from=intern(item.from);item.to=intern(item.to);item.kind=intern(item.kind);snapshot.dependencies.push(item);}
  }
  if(snapshot.declarations.length!==data.counts.declarations||snapshot.dependencies.length!==data.counts.dependencies||snapshot.coverage.length!==data.coverage.length||JSON.stringify([...snapshot.coverage].sort((a,b)=>a.module.localeCompare(b.module)))!==JSON.stringify([...data.coverage].sort((a,b)=>a.module.localeCompare(b.module))))throw Error('Declaration manifest counts or coverage mismatch.');
  return snapshot;
}

export async function copyDeclarationSnapshot(input,output) {
  const manifest=JSON.parse(await readFile(input,'utf8'));
  if(manifest.kind==='mathlib-declaration-manifest'){
    if(!Array.isArray(manifest.shards))throw Error('Invalid declaration manifest.');
    const source=path.dirname(path.resolve(input)),destination=path.dirname(path.resolve(output));
    for(const shard of manifest.shards){
      if(typeof shard?.path!=='string'||path.isAbsolute(shard.path))throw Error('Invalid declaration shard reference.');
      const from=path.resolve(source,shard.path),to=path.resolve(destination,shard.path);
      if(!from.startsWith(source+path.sep)||!to.startsWith(destination+path.sep))throw Error('Unsafe declaration shard.');
      const {createReadStream}=await import('node:fs'),hash=createHash('sha256');
      for await(const chunk of createReadStream(from))hash.update(chunk);
      if(hash.digest('hex')!==shard.sha256)throw Error('Declaration shard hash mismatch.');
      await mkdir(path.dirname(to),{recursive:true});await cp(from,to);
    }
  }
  await mkdir(path.dirname(path.resolve(output)),{recursive:true});await cp(input,output);
}

export async function readMathlibCityInputs(input,options={}) {
  const read=async file=>JSON.parse(await readFile(file,'utf8'));
  const graph=await read(input),directory=path.dirname(input);
  let declarations=options.declarations;
  if(options.declarationsFile)declarations=await readDeclarationSnapshot(options.declarationsFile);
  else if(declarations===undefined){
    const file=path.join(directory,'mathlib-declarations.json');let exists=true;
    try{await access(file);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
    if(exists)declarations=await readDeclarationSnapshot(file);
  }
  const loaded={...options,declarations};
  for(const key of ['physlib','bridge','pilot'])if(options[`${key}File`])loaded[key]=await read(options[`${key}File`]);
  return {graph,options:loaded};
}

export function parseMathlibCityArgs(args) {
  const positional=[],options={},keys={'--declarations':'declarationsFile','--physlib':'physlibFile','--bridge':'bridgeFile','--pilot':'pilotFile'};
  for(let i=0;i<args.length;i++){
    if(args[i].startsWith('--')){const key=keys[args[i]];if(!key||!args[i+1]||args[i+1].startsWith('--'))throw Error(`Invalid option: ${args[i]}`);options[key]=args[++i];}
    else positional.push(args[i]);
  }
  if(positional.length>2)throw Error('Expected at most two positional arguments.');
  return {positional,options};
}

// Stream large arrays instead of hitting V8's maximum string size on a full library.
export async function* jsonChunks(value) {
  function* encode(item,depth=0){
    if(Array.isArray(item)){
      yield '[';for(let i=0;i<item.length;i++){if(i)yield ',';yield JSON.stringify(item[i]);}yield ']';
    }else if(item&&typeof item==='object'&&depth<2){
      yield '{';let first=true;for(const [key,value] of Object.entries(item)){if(value===undefined)continue;if(!first)yield ',';first=false;yield `${JSON.stringify(key)}:`;yield* encode(value,depth+1);}yield '}';
    }else yield JSON.stringify(item);
  }
  let chunk='';for(const token of encode(value)){chunk+=token;if(chunk.length>=65536){yield chunk;chunk='';}}if(chunk)yield chunk;
}

export async function writeJsonAtomic(output,value) {
  const { randomUUID }=await import('node:crypto');
  const { createWriteStream }=await import('node:fs');
  const { Readable }=await import('node:stream');
  const { pipeline }=await import('node:stream/promises');
  const { rename }=await import('node:fs/promises');
  await mkdir(path.dirname(path.resolve(output)),{recursive:true});
  const temporary=`${output}.${randomUUID()}.tmp`;
  try{await pipeline(Readable.from(jsonChunks(value)),createWriteStream(temporary,{encoding:'utf8'}));await rename(temporary,output);}
  finally{await rm(temporary,{force:true});}
}
