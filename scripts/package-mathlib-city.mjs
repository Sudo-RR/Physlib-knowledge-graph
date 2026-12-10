import { readFile, mkdir, cp, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyDeclarationSnapshot } from './mathlib-city-files.mjs';
import { validateGraph } from './validate.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

// A separate runnable Node package: no HTML, CSS, renderer or Physlib deployment changes.
export async function packageMathlibCity(destination,dataDirectory=path.join(workspace,'site','data')) {
  const graph=JSON.parse(await readFile(path.join(dataDirectory,'mathlib.json'),'utf8'));
  if(validateGraph(graph).length||graph.source.repository!=='https://github.com/leanprover-community/mathlib4')throw Error('Invalid Mathlib snapshot.');
  const declarationInput=path.join(dataDirectory,'mathlib-declarations.json');
  const declarations=JSON.parse(await readFile(declarationInput,'utf8'));
  if(declarations.source?.revision!==graph.source.revision||declarations.source?.toolchain!==graph.source.toolchain)throw Error('Declaration package provenance mismatch.');
  await mkdir(path.join(destination,'scripts'),{recursive:true});
  await mkdir(path.join(destination,'site','data'),{recursive:true});
  const files={scripts:['mathlib-city.mjs','mathlib-declarations.mjs','mathlib-city-files.mjs','build-mathlib-city.mjs','serve-mathlib-city.mjs','validate.mjs','declaration-query.mjs','validate-declarations.mjs','diff-declarations.mjs','diff-snapshots.mjs','graph-query.mjs','cluster-modules.mjs','extract-mathlib.mjs','extract-mathlib-declarations.mjs','mathlib-declarations.lean','mathlib-pin.mjs','extract.mjs','adapt-lean-vouch.mjs','run-lean-vouch.mjs','adapt-result-city.mjs'],site:['city-model.js','city-floors.js','mathlib-model.js','relationships.js','declarations.js','declaration-paths.js']};
  for(const [directory,names] of Object.entries(files))for(const name of names)await cp(path.join(workspace,directory,name),path.join(destination,directory,name));
  await cp(path.join(workspace,'scripts','audit-mathlib-city.mjs'),path.join(destination,'scripts','audit-mathlib-city.mjs'));
  await cp(path.join(workspace,'scripts','extract-mathlib-library.mjs'),path.join(destination,'scripts','extract-mathlib-library.mjs'));
  await cp(path.join(workspace,'scripts','declaration-environment.mjs'),path.join(destination,'scripts','declaration-environment.mjs'));
  await cp(path.join(workspace,'scripts','declaration-artifacts.mjs'),path.join(destination,'scripts','declaration-artifacts.mjs'));
  await cp(path.join(dataDirectory,'mathlib.json'),path.join(destination,'site','data','mathlib.json'));
  await copyDeclarationSnapshot(declarationInput,path.join(destination,'site','data','mathlib-declarations.json'));
  for(const name of ['graph.json','mathlib-bridge.json','city-declarations.json']){
    const file=path.join(dataDirectory,name);let exists=true;
    try{await access(file);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
    if(exists)await cp(file,path.join(destination,'site','data',name));
  }
  await writeFile(path.join(destination,'package.json'),JSON.stringify({name:'mathlib-city-backend',private:true,type:'module',engines:{node:'>=24'},scripts:{start:'node --max-old-space-size=12288 scripts/serve-mathlib-city.mjs',build:'node --max-old-space-size=12288 scripts/build-mathlib-city.mjs'}},null,2));
  return destination;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const { randomUUID }=await import('node:crypto');
  const { rename, rm }=await import('node:fs/promises');
  const dist=path.join(workspace,'dist'),root=path.join(dist,'mathlib-city-backend'),staging=`${root}.${randomUUID()}.tmp`,backup=`${root}.${randomUUID()}.backup`;
  // Every directory moved or recursively removed is a checked child of this workspace's dist.
  for(const target of [root,staging,backup])if(path.dirname(path.resolve(target))!==dist)throw Error('Invalid backend staging path.');
  let replaced=false;
  try{
    await packageMathlibCity(staging);
    try{await rename(root,backup);replaced=true;}catch(error){if(error.code!=='ENOENT')throw error;}
    try{await rename(staging,root);}catch(error){if(replaced)await rename(backup,root);throw error;}
    if(replaced)await rm(backup,{recursive:true,force:true});
    console.log(`Packaged headless Mathlib City at ${root}`);
  }finally{await rm(staging,{recursive:true,force:true});}
}
