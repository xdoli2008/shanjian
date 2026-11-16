import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { screens, overlays } from './catalog.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url));
const out=path.join(dir,'generated');
fs.mkdirSync(out,{recursive:true});
const ui=fs.readFileSync(path.join(dir,'pen-ui.js'),'utf8');
export const bootstrap=ui+`\nscreenMap={};components={nav:[]};photoFills={};
Get((n,c)=>{if(c.depth===0&&n.metadata?.screenId&&['screen','state','desktop'].includes(n.metadata.type)&&n.name.startsWith(n.metadata.screenId+' · ')){if(screenMap[n.metadata.screenId])throw new Error('Duplicate canonical screen '+n.metadata.screenId);screenMap[n.metadata.screenId]=n.id;}if(n.name==='组件 / 主按钮')components.primary=n.id;if(n.name==='组件 / 次按钮')components.secondary=n.id;if(n.name==='组件 / 输入框')components.input=n.id;if(n.name==='组件 / 未勾选采购')components.checkbox=n.id;for(let i=0;i<4;i++)if(n.name==='组件 / 主导航 / '+['今天','计划','菜谱','买菜'][i])components.nav[i]=n.id;if(n.name==='摄影 · bowl')photoFills.bowl=n.fill;if(n.name==='摄影 · noodles')photoFills.noodles=n.fill;if(n.name==='摄影 · oatmeal')photoFills.oatmeal=n.fill;});
if(!components.primary||!components.input||components.nav.length!==4)throw new Error('Missing design components');
for(const [key,fill]of Object.entries(photoFills))if(!fill?.url||fill.url.startsWith('pencil:'))throw new Error('Unresolved photo '+key);
`;

const pending=screens.map((s,i)=>({s,i})).filter(({s})=>!['S06','S17','S28'].includes(s.id));
const stages=[];
for(let start=0;start<pending.length;start+=8){
  const batch=pending.slice(start,start+8);
  const name=`mobile-${String(stages.length+1).padStart(2,'0')}`;
  const code=bootstrap+'\n'+batch.map(({s,i})=>`if(screenMap.${s.id})throw new Error('Duplicate ${s.id}');ui.mobile(${JSON.stringify(s)},${i});`).join('\n')+`\nPrint('CREATED',${JSON.stringify(batch.map(({s})=>s.id))});`;
  const file=path.join(out,name+'.js');fs.writeFileSync(file,code);stages.push({name,file});
}
const stateCode=bootstrap+'\n'+overlays.map((s,i)=>`if(screenMap.${s.id})throw new Error('Duplicate ${s.id}');ui.overlay(${JSON.stringify(s)},${i});`).join('\n');
const stateFile=path.join(out,'states.js');fs.writeFileSync(stateFile,stateCode);stages.push({name:'states',file:stateFile});
fs.writeFileSync(path.join(out,'stages.json'),JSON.stringify(stages,null,2));
console.log(JSON.stringify(stages,null,2));
