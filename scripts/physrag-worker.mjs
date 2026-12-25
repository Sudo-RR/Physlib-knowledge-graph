import { buildStandaloneMathlibGraph } from './extract-mathlib-library.mjs';
import { buildGraph } from './extract.mjs';
import { extractMathlibDeclarations } from './extract-mathlib-declarations.mjs';
import { writeJsonAtomic } from './mathlib-city-files.mjs';
import { sourceRepositories } from './declaration-environment.mjs';
import { mkdir } from 'node:fs/promises';
const [source,root,out]=process.argv.slice(2);
if(!['mathlib','physlib','frontier'].includes(source)||!root||!out)throw Error('Expected source, checkout and output directory');
await mkdir(out,{recursive:true});
const frontierRoots=['PhyslibFrontier'];
const graph=source==='mathlib'?await buildStandaloneMathlibGraph(root):
  source==='frontier'?await buildGraph(root,{roots:frontierRoots,localRoots:frontierRoots,repository:sourceRepositories.frontier}):await buildGraph(root);
await writeJsonAtomic(`${out}/modules.json`,graph);
await extractMathlibDeclarations({sourceId:source,root,graphFile:`${out}/modules.json`,output:`${out}/declarations.json`,batchSize:16});
