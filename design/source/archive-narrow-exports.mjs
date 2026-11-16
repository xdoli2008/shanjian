import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const dir=path.dirname(fileURLToPath(import.meta.url));
const design=path.resolve(dir,'..');
const sharp=(await import(pathToFileURL('C:/Users/xdoli/.cache/shanjian-pen-cli/node_modules/sharp/lib/index.js').href)).default;
const archive=path.join(design,'evidence/superseded-narrow-exports');fs.mkdirSync(archive,{recursive:true});
const moved=[];
for(const id of ['S06','S08','S13','S21','S24','S28','S34','S43']){
  const folder=path.join(design,'previews/screens',id);
  for(const name of fs.readdirSync(folder).filter(n=>n.endsWith('.png'))){
    const source=path.resolve(folder,name);const metadata=await sharp(source).metadata();
    if(metadata.width===390)continue;
    if(metadata.width!==360)throw new Error('Unexpected export width '+source);
    const target=path.resolve(archive,id+'-'+name);
    if(!source.startsWith(path.resolve(design,'previews/screens')+path.sep)||!target.startsWith(archive+path.sep))throw new Error('Archive path outside design workspace');
    if(fs.existsSync(target))throw new Error('Archive target already exists '+target);
    fs.renameSync(source,target);moved.push({source,target});
  }
}
console.log(JSON.stringify({archivedGeneratedNarrowCopies:moved.length,moved},null,2));
