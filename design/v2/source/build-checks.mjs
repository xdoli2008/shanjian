import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build.mjs';
import {screens,overlays,desktopScreens} from '../../source/catalog.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url));
const write=(name,source)=>{new vm.Script(source);fs.writeFileSync(path.join(dir,'generated',name+'.js'),source);};
const inspect=`
const issues=[],small=[],frames=[];let nodes=0;
Get((n,c)=>{nodes++;if(c.problems)issues.push({id:n.id,name:n.name,parent:c.parentCtx?.node.name,problem:c.problems,bounds:c.bounds});if(n.type==='text'&&typeof n.fontSize==='number'&&n.fontSize<12)small.push({id:n.id,name:n.name,size:n.fontSize});if(c.depth===0)frames.push({id:n.id,name:n.name,key:n.metadata?.screenId,width:c.bounds.width,height:c.bounds.height,x:c.bounds.x,y:c.bounds.y});},{resolveInstances:true,resolveVariables:true});
Print('LAYOUT_REPORT '+JSON.stringify({screens:Object.keys(screenMap).length,nodes,issues,small,frames}));
`;
write('inspect',bootstrap+inspect+`for(const key of ['D01','D02','D03','D07','S21','S24','S34','S43'])Export([screenMap[key]],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/review/'+key,{scale:1});`);
write('polish',bootstrap+`
for(const [id,content]of Object.entries({U03:'目前的菜谱，\\n还排不满 7 天',U06:'已存本机，\\n离线也能接着用',U08:'现在使用\\n简体中文'}))Get(screenMap[id],n=>{if(n.name==='状态标题')Update(n.id,{content});});
Get(screenMap.D02,n=>{if(n.name==='手写批注')Update(n.id,{content:'其他安排照旧。'});if(n.name==='日期 0'||n.name==='日期 1'){const active=n.name==='日期 1';Update(n.id,{fill:active?'$ink':'$canvas'});Get(n.id,k=>{if(k.type==='text')Update(k.id,{fill:active?'$accent':k.name==='星期'?'$muted':'$ink'});});}});
`);
let finish=bootstrap+`
Get(screenMap.S06,n=>{if(n.name==='圆盘封面')Update(n.id,{layout:'horizontal',justifyContent:'end',alignItems:'center'});if(n.name==='圆盘食物主图')Update(n.id,{x:undefined,y:undefined});if(n.name==='斜放餐票')Update(n.id,{layoutPosition:'absolute'});});
Get(n=>{if(n.name==='搜索框')Update(n.id,{cornerRadius:2,stroke:'$control-border',fill:'$canvas'});});
`;
const narrow=['S06','S08','S13','S21','S24','S28','S34','S43'];
finish+=narrow.map((key,i)=>`{const q=Copy(screenMap.${key},document,{name:'Q${String(i+1).padStart(2,'0')} · 360 px 窄屏 · ${key}',x:${(i%6)*430},y:${24000+Math.floor(i/6)*2000},width:360,placeholder:true,metadata:{type:'qa',scenario:'360px',source:'${key}'}});Update(q,{placeholder:false});}`).join('\n');
finish+=`
const qa=Insert(document,{type:'frame',name:'02 · 双语与窄屏 · 餐桌日刊',x:3300,y:8000,width:1400,height:'fit_content',layout:'vertical',padding:40,gap:28,fill:'$canvas',stroke:'$ink',strokeWidth:2,placeholder:true});ui.t(qa,'验证大标题','中文有态度，英文也舒展。',42,'$ink','900',{lineHeight:1.2});ui.line(qa,true);ui.t(qa,'验证范围','以下英文只用于长度适配；正式页面以简体中文展示。实际产品只支持简体中文与 English。',15,'$muted');const cols=ui.f(qa,'语言对照',{layout:'horizontal',gap:32});for(const [title,labels]of [['简体中文',['导出完整恢复包','确认这次调整','已存本机']],['English',['Export a complete backup including attachments','Confirm these changes','Saved on this device']]]){const col=ui.f(cols,'语言样本 · '+title,{width:360,gap:20,padding:20,stroke:'$ink',strokeWidth:1.5});ui.head(col,title);ui.button(col,labels[0]);ui.button(col,labels[1],true);ui.notice(col,labels[2],title==='简体中文'?'不代表已经同步。':'This does not mean synced.');}ui.note(qa,'字再长，也不丢掉意思。');Update(qa,{placeholder:false});
`;
write('finish',finish);
const ids=[...screens,...overlays,...desktopScreens].map(s=>s.id);
write('export',bootstrap+`for(const key of ${JSON.stringify(ids)}){if(!screenMap[key])throw new Error('Missing screen '+key);Export([screenMap[key]],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/screens/'+key,{scale:1});}Get((n,c)=>{if(c.depth===0&&/^Q\\d{2} · /.test(n.name))Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/narrow/'+n.name.slice(0,3),{scale:1});if(c.depth===0&&n.name==='00 · 餐桌日刊 · 视觉系统')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/system',{scale:1});if(c.depth===0&&n.name==='02 · 双语与窄屏 · 餐桌日刊')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/language',{scale:1});});`+inspect);
console.log(JSON.stringify({scripts:['inspect','finish','export'],narrow:narrow.length,canonicalPages:ids.length}));
