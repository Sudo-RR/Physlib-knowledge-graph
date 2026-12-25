import { execFileSync } from 'node:child_process';
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const sourceRepositories={mathlib:'https://github.com/leanprover-community/mathlib4',physlib:'https://github.com/leanprover-community/physlib',frontier:'https://frontier.physlib.io/PhyslibFrontier'};
// Frontier imports Physlib; its links must name that Physlib environment, not an unknown owner.
const physlibModule=/^(?:Physlib|PhyslibAlpha|QuantumInfo)(?:\.|$)/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
const canonicalRepository=url=>url.replace(/\.git\/?$/,'').replace(/\/$/,'').toLowerCase();
const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`:JSON.stringify(value);

export function closureIdentity({repository,revision,toolchain,dependencies}) {
  const locks=dependencies.map(({name,repository,revision})=>({name,repository,revision})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  return `sha256:${sha(canonical({version:1,repository,revision,toolchain,dependencies:locks}))}`;
}

export async function declarationEnvironment(root,repository,{verifyCheckouts=false}={}) {
  root=path.resolve(root);
  const bytes=await readFile(path.join(root,'lake-manifest.json'));
  const lock=JSON.parse(bytes),toolchain=(await readFile(path.join(root,'lean-toolchain'),'utf8')).trim(),revision=git(root,'rev-parse','HEAD');
  if(!Array.isArray(lock.packages))throw Error('A pinned Lake package manifest is required.');
  const dependencies=lock.packages.map(p=>{
    if(!p||typeof p.name!=='string'||!/^[\w][\w.-]*$/.test(p.name)||!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?:\.git)?\/?$/.test(p.url??'')||!/^[a-f0-9]{40}$/.test(p.rev??''))throw Error('Unsupported or unpinned dependency lock.');
    return {name:p.name,repository:canonicalRepository(p.url),revision:p.rev,inherited:!!p.inherited};
  }).sort((a,b)=>a.name.localeCompare(b.name));
  const packagesDirectory=path.resolve(root,lock.packagesDir??'.lake/packages');
  if(!packagesDirectory.startsWith(root+path.sep))throw Error('Dependency directory escapes the source checkout.');
  if(verifyCheckouts)for(const dep of dependencies){
    const directory=path.join(packagesDirectory,dep.name);
    await access(directory);
    if(path.resolve(git(directory,'rev-parse','--show-toplevel')).toLowerCase()!==directory.toLowerCase()||git(directory,'rev-parse','HEAD')!==dep.revision||git(directory,'status','--porcelain'))throw Error(`Dependency checkout does not match its lock: ${dep.name}`);
  }
  const environment={repository,revision,toolchain,dependencies,lakeManifestSha256:sha(bytes)};
  return {...environment,id:closureIdentity(environment),packagesDirectory};
}

export async function extractionContext(root,graph,sourceId,{verifyCheckouts=false,selectedModules=graph.modules.map(m=>m.id)}={}) {
  if(sourceRepositories[sourceId]!==graph.source.repository)throw Error('Unsupported source repository.');
  const environment=await declarationEnvironment(root,graph.source.repository,{verifyCheckouts});
  if(environment.revision!==graph.source.revision||environment.toolchain!==graph.source.toolchain)throw Error('Source environment does not match the module snapshot.');
  const localModules=new Set(selectedModules);
  const mathlib=environment.dependencies.find(d=>d.name==='mathlib');
  let mathlibEnvironment=null;
  if(mathlib){
    if(mathlib.repository!==sourceRepositories.mathlib)throw Error('The Mathlib dependency must be the official repository.');
    try{mathlibEnvironment=await declarationEnvironment(path.join(environment.packagesDirectory,'mathlib'),mathlib.repository);}
    catch(error){if(verifyCheckouts)throw error;}
    if(mathlibEnvironment&&mathlibEnvironment.revision!==mathlib.revision)throw Error('Mathlib dependency environment mismatch.');
    if(mathlibEnvironment&&mathlibEnvironment.toolchain!==environment.toolchain)throw Error('Physlib and its dependency Mathlib toolchains differ.');
    if(verifyCheckouts&&mathlibEnvironment)for(const dep of mathlibEnvironment.dependencies){
      const actual=environment.dependencies.find(d=>d.name===dep.name);
      if(!actual||actual.revision!==dep.revision||actual.repository!==dep.repository)throw Error(`Physlib overrides a Mathlib dependency: ${dep.name}`);
    }
  }
  const physlib=environment.dependencies.find(d=>d.repository===sourceRepositories.physlib);
  let physlibEnvironment=null;
  if(physlib){
    try{physlibEnvironment=await declarationEnvironment(path.join(environment.packagesDirectory,physlib.name),physlib.repository);}
    catch(error){if(verifyCheckouts)throw error;}
    if(physlibEnvironment&&(physlibEnvironment.revision!==physlib.revision||physlibEnvironment.toolchain!==environment.toolchain))throw Error('Physlib dependency environment mismatch.');
  }
  const publicEnvironment=({packagesDirectory,...value})=>value;
  return {sourceId,environment:publicEnvironment(environment),dependencyMathlib:mathlib?{...mathlib,environmentId:mathlibEnvironment?.id??null}:null,
    ...(physlib&&{dependencyPhyslib:{...physlib,environmentId:physlibEnvironment?.id??null}}),
    dependencySearchPaths:environment.dependencies.map(d=>path.join(environment.packagesDirectory,d.name,'.lake/build/lib/lean')),
    target(target){
      if(!target||!target.resolved||!target.module)return {targetScope:'unresolved',targetResolved:target?.resolved??false,targetModule:target?.module??null,targetSource:null,targetRevision:null,targetEnvironmentId:null};
      if(localModules.has(target.module))return {targetScope:'internal',targetResolved:true,targetModule:target.module,targetSource:sourceId,targetRevision:graph.source.revision,targetEnvironmentId:environment.id};
      if(mathlib&&/^Mathlib(?:\.|$)/.test(target.module))return {targetScope:'external',targetResolved:true,targetModule:target.module,targetSource:'mathlib',targetRevision:mathlib.revision,targetEnvironmentId:mathlibEnvironment?.id??null};
      if(physlib&&physlibModule.test(target.module))return {targetScope:'external',targetResolved:true,targetModule:target.module,targetSource:'physlib',targetRevision:physlib.revision,targetEnvironmentId:physlibEnvironment?.id??null};
      return {targetScope:'external',targetResolved:true,targetModule:target.module,targetSource:null,targetRevision:null,targetEnvironmentId:null};
    }};
}
