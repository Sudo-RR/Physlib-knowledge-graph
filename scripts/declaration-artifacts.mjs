import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { validateDeclarations } from '../site/declarations.js';
import { closureIdentity } from './declaration-environment.mjs';

export const contract={id:'city-declaration-graph',version:1};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validateManifest(manifest) {
  if(manifest?.schemaVersion!==1||manifest.kind!=='mathlib-declaration-manifest'||!manifest.source||!Array.isArray(manifest.coverage)||!Array.isArray(manifest.shards)||!Number.isSafeInteger(manifest.counts?.declarations)||!Number.isSafeInteger(manifest.counts?.dependencies))throw Error('Invalid declaration manifest.');
  const modules=new Set();
  for(const c of manifest.coverage){if(typeof c?.module!=='string'||!['complete','partial'].includes(c.status)||modules.has(c.module))throw Error('Invalid or duplicate coverage.');modules.add(c.module);}
  return manifest;
}

export async function* iterateDeclarationShards(file,{expectedRevision,expectedRepository,expectedToolchain,maxShardBytes=256*1024*1024}={}) {
  if((await stat(file)).size>8*1024*1024)throw Error('Manifest exceeds byte limit.');
  const manifest=validateManifest(JSON.parse(await readFile(file,'utf8'))),source=manifest.source;
  if(source.contract&&['repository','revision','toolchain'].some(k=>source.environment?.[k]!==source[k]))throw Error('Environment evidence does not match source provenance.');
  if(source.contract&&(!source.environment||source.environmentId!==closureIdentity(source.environment)||source.environment.id!==source.environmentId))throw Error('Invalid environment closure identity.');
  for(const [name,expected] of [['revision',expectedRevision],['repository',expectedRepository],['toolchain',expectedToolchain]])if(expected&&source[name]!==expected)throw Error(`Declaration ${name} mismatch.`);
  const root=await realpath(path.dirname(path.resolve(file))),seenPaths=new Set(),covered=new Set(),expectedCoverage=new Map(manifest.coverage.map(c=>[c.module,c.status]));
  const graph={source,modules:manifest.coverage.map(c=>({id:c.module}))};let declarations=0,dependencies=0;
  for(const entry of manifest.shards){
    if(typeof entry?.path!=='string'||entry.path.includes('\\')||path.posix.isAbsolute(entry.path)||path.win32.isAbsolute(entry.path)||!/^[a-f0-9]{64}$/.test(entry.sha256??''))throw Error('Invalid shard reference.');
    const lexical=path.resolve(root,entry.path);if(!lexical.startsWith(root+path.sep))throw Error('Shard escapes artifact directory.');
    const target=await realpath(lexical);if(!target.startsWith(root+path.sep)||seenPaths.has(target))throw Error('Unsafe or duplicate shard.');seenPaths.add(target);
    const size=(await stat(target)).size;if(size>maxShardBytes||entry.bytes!==undefined&&entry.bytes!==size)throw Error('Shard size exceeds its bound or manifest.');
    const bytes=await readFile(target);if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('Shard checksum mismatch.');
    const part=JSON.parse(bytes);
    for(const field of ['repository','revision','toolchain','extractor','extractorSha256','adapterSha256','environmentAdapterSha256','buildVerified','sourceId','environment','environmentId','dependencyMathlib','contract'])if(!same(part.source?.[field],source[field]))throw Error(`Shard provenance mismatch: ${field}`);
    const errors=validateDeclarations(part,graph);if(errors.length)throw Error(`Invalid declaration shard: ${errors.join('; ')}`);
    const owned=new Set();for(const c of part.coverage){if(covered.has(c.module)||expectedCoverage.get(c.module)!==c.status)throw Error('Shard coverage overlaps or disagrees.');covered.add(c.module);owned.add(c.module);}
    if(part.declarations.some(d=>!owned.has(d.module)))throw Error('Declaration belongs outside shard coverage.');
    if(entry.declarations!==undefined&&entry.declarations!==part.declarations.length||entry.dependencies!==undefined&&entry.dependencies!==part.dependencies.length)throw Error('Shard counts mismatch.');
    if(source.contract){
      if(!same(source.contract,contract))throw Error('Unsupported graph contract version.');
      for(const d of part.declarations)if(typeof d.private!=='boolean'||typeof d.generated!=='boolean'||typeof d.namespace!=='string'||typeof d.path!=='string'||typeof d.directory!=='string'||!('sourceRange' in d)||!('docstring' in d))throw Error('Missing declaration contract metadata.');
      for(const e of part.dependencies)if(!['type','proof','value'].includes(e.referenceKind)||!['internal','external','unresolved'].includes(e.targetScope)||e.targetScope==='internal'&&(e.targetSource!==source.sourceId||e.targetRevision!==source.revision||e.targetEnvironmentId!==source.environmentId))throw Error('Invalid dependency contract metadata.');
    }
    declarations+=part.declarations.length;dependencies+=part.dependencies.length;
    yield {manifest,entry,...part};
  }
  if(covered.size!==expectedCoverage.size||declarations!==manifest.counts.declarations||dependencies!==manifest.counts.dependencies)throw Error('Incomplete declaration artifact counts or coverage.');
}
