import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildMathlibGraph } from './extract-mathlib.mjs';
import { writeJsonAtomic } from './mathlib-city-files.mjs';

export const buildStandaloneMathlibGraph=root=>buildMathlibGraph(root,{standalone:true});

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const [root='.physlib-source/.lake/packages/mathlib',output='site/data/mathlib.json']=process.argv.slice(2);
  if(path.resolve(output).startsWith(path.resolve(root)+path.sep))throw Error('Write snapshots outside the source checkout.');
  const graph=await buildStandaloneMathlibGraph(root);
  await writeJsonAtomic(output,graph);
  console.log(`Extracted ${graph.modules.length} Mathlib modules at ${graph.source.revision}; no Physlib checkout required.`);
}
