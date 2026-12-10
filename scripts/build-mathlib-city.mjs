import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMathlibCity } from './mathlib-city.mjs';
import { readMathlibCityInputs, parseMathlibCityArgs, writeJsonAtomic } from './mathlib-city-files.mjs';

export async function buildMathlibCityFile(input='site/data/mathlib.json',output='site/data/mathlib-city.json',options={}) {
  if(path.resolve(input)===path.resolve(output))throw Error('City output must not overwrite its source snapshot.');
  const loaded=await readMathlibCityInputs(input,options);
  const protectedFiles=[input,...['declarations','physlib','bridge','pilot'].map(key=>options[`${key}File`]).filter(Boolean)];
  if(protectedFiles.some(file=>path.resolve(file)===path.resolve(output)))throw Error('City output must not overwrite an input snapshot.');
  if(path.resolve(output)===path.resolve(path.dirname(input),'mathlib-declarations.json'))throw Error('City output must not overwrite declarations.');
  const city=createMathlibCity(loaded.graph,loaded.options);
  await writeJsonAtomic(output,city.snapshot());
  return city;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const {positional:[input,output],options}=parseMathlibCityArgs(process.argv.slice(2));
  const city=await buildMathlibCityFile(input,output,options);
  console.log(`Mathlib City: ${city.nodes.length} modules, ${city.edges.length} local imports, ${city.districts.length} districts (${city.source.revision}).`);
}
