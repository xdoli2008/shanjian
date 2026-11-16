import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build-stages.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const code=bootstrap+`
const issues=[];const small=[];const frames=[];let nodes=0;
Get((n,c)=>{nodes++;if(c.problems)issues.push({id:n.id,name:n.name,parent:c.parentCtx?.node.name,problem:c.problems,bounds:c.bounds});if(n.type==='text'&&typeof n.fontSize==='number'&&n.fontSize<12)small.push({id:n.id,name:n.name,size:n.fontSize});if(c.depth===0)frames.push({id:n.id,name:n.name,key:n.metadata?.screenId,width:c.bounds.width,height:c.bounds.height,x:c.bounds.x,y:c.bounds.y});},{resolveInstances:true,resolveVariables:true});
Print('LAYOUT_REPORT '+JSON.stringify({screens:Object.keys(screenMap).length,nodes,issues,small,frames}));
for(const key of ['D01','D02','D04','D06','D07','S13','S34','S43'])Export([screenMap[key]],'png','D:/workSpace/xdoli/shanjian/design/previews/review/'+key,{scale:1});
Get((n,c)=>{if(c.depth===0&&n.name==='01 · 竞品与视觉研究')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/previews/research',{scale:1});});
`;
fs.writeFileSync(path.join(dir,'generated/inspect.js'),code);
console.log('Layout inspection script generated.');
