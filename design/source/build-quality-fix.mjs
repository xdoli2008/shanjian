import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build-stages.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
const code=bootstrap+`
Get(screenMap.S04,n=>{if(n.name==='状态 · 每天'||n.name==='状态 · 每隔 3 天'){const active=n.name==='状态 · 每隔 3 天';Update(n.id,{fill:active?'$primary':'$tint'});Get(n.id,k=>k.type==='text'&&Update(k.id,{fill:active?'#FFFFFF':'$primary'}));}});
const duplicateDates=Get(screenMap.S12,n=>n.name==='选项组 · 选择日期'?n.id:undefined);for(const id of duplicateDates)Delete(id);
Get(n=>{if(n.type==='text'&&n.content==='待买 8')Update(n.id,{content:'待买 5'});if(n.name==='页签 · 待买 8')Update(n.id,{name:'页签 · 待买 5'});});
Print('PHOTO_URLS '+JSON.stringify(photoFills));
`;
fs.writeFileSync(path.join(dir,'generated/quality-fix.js'),code);
for(const [file,before,after]of [
 ['desktop.js',"'待买 8'","'待买 5'"],
 ['build-desktop.mjs','8 张官方界面图','8 张官方产品图（含界面与宣传图）'],
 ['build-desktop.mjs',"name:'官方界面参考'","name:'官方产品参考图'"],
]){const f=path.join(dir,file);const text=fs.readFileSync(f,'utf8');if(text.split(before).length!==2)throw new Error('Unexpected replacement count: '+before);fs.writeFileSync(f,text.replace(before,after));}
console.log('Prepared focused semantic consistency fixes.');
