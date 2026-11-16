import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build-stages.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const code=bootstrap+`\nGet((n,c)=>{if(c.depth===0&&/^Q[0-9]{2} · /.test(n.name)){Print('QA_METADATA_BEFORE',n.name,n.metadata);Update(n.id,{metadata:{type:'qa',scenario:'360px',source:n.name.slice(-3),screenId:null}});}});for(const [key,id]of Object.entries(screenMap)){const node=Get(id,{depth:0});if(node.metadata.type==='qa'||!node.name.startsWith(key+' · '))throw new Error('QA frame used as canonical screen '+key);}Print('CANONICAL_SCREENS',Object.keys(screenMap).length);`;
fs.writeFileSync(path.join(dir,'generated/repair-export-identity.js'),code);
