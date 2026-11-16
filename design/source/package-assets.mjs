import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build-stages.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(dir,'../..');
const log=fs.readFileSync(path.join(root,'design/evidence/quality-fix.log'),'utf8');
const line=log.split('\n').find(x=>x.startsWith('PHOTO_URLS '));
if(!line)throw new Error('Missing native photo provenance');
const photos=JSON.parse(line.slice('PHOTO_URLS '.length));
const assets=path.join(root,'design/assets');fs.mkdirSync(assets,{recursive:true});
const manifest=[];
for(const [key,fill]of Object.entries(photos)){
  const url=new URL(fill.url);if(url.hostname!=='images.unsplash.com')throw new Error('Unexpected photo source '+url.hostname);
  const response=await fetch(url);if(!response.ok)throw new Error(`Photo download failed: ${key} HTTP ${response.status}`);
  const bytes=Buffer.from(await response.arrayBuffer());if(!response.headers.get('content-type')?.startsWith('image/'))throw new Error('Unexpected response type');
  fs.writeFileSync(path.join(assets,key+'.jpg'),bytes);manifest.push({key,source:fill.url,local:'./assets/'+key+'.jpg',purpose:'设计构图占位，非对应菜谱实拍',bytes:bytes.length});
}
fs.writeFileSync(path.join(assets,'sources.json'),JSON.stringify(manifest,null,2));
const replacements=Object.fromEntries(manifest.map(x=>[x.source,x.local]));
const code=bootstrap+`\nconst replacements=${JSON.stringify(replacements)};let changed=0;Get(n=>{if(n.fill&&typeof n.fill==='object'&&!Array.isArray(n.fill)&&n.fill.type==='image'&&replacements[n.fill.url]){Update(n.id,{fill:{...n.fill,url:replacements[n.fill.url]}});changed++;}});Print('PACKAGED_PHOTOS',changed);`;
fs.writeFileSync(path.join(dir,'generated/package-assets.js'),code);
console.log(JSON.stringify(manifest.map(({key,local,bytes})=>({key,local,bytes})),null,2));
