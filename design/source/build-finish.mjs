import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootstrap} from './build-stages.mjs';
import {screens,overlays,desktopScreens} from './catalog.mjs';
const dir=path.dirname(fileURLToPath(import.meta.url));
let code=bootstrap+`
SetVariables({muted:{type:'color',value:'#586B5F'},'control-border':{type:'color',value:'#788878'}});
Update(components.input,{stroke:'$control-border'});
Get((n,c)=>{if(n.name==='更多'&&n.content?.includes('上一周'))Update(n.id,{width:150});if(n.name.startsWith('页签 · ')&&c.index===0)Update(n.id,{stroke:'$primary',strokeWidth:{bottom:2}});if(n.name==='研究范围')Update(n.id,{content:'12 个产品 · 8 张官方产品图（含界面与宣传图）· 2026 年 11 月 15 日 · 未部署实测'});if(n.name==='官方界面参考')Update(n.id,{name:'官方产品参考图'});});
Get(screenMap.D06,n=>{if(n.name==='入口 · 个人统计'||n.name==='入口 · 设置'){const selected=n.name==='入口 · 设置';Update(n.id,{fill:selected?'$tint':'#00000000'});Get(n.id,k=>{if(k.type==='icon'||k.type==='text')Update(k.id,{fill:selected?'$primary':'$muted',...(k.type==='text'?{fontWeight:selected?'600':'400'}:{})});});}});
Update(screenMap.S43,{metadata:{type:'screen',screenId:'S43',phase:'P0',requirements:'UX01'}});Update(screenMap.U08,{metadata:{type:'state',screenId:'U08',requirements:'UX01'}});
`;
const narrow=['S06','S08','S13','S21','S24','S28','S34','S43'];
code+=narrow.map((key,i)=>`{const q=Copy(screenMap.${key},document,{name:'Q${String(i+1).padStart(2,'0')} · 360 px 窄屏 · ${key}',x:${i*430},y:21000,width:360,placeholder:true,metadata:{type:'qa',scenario:'360px',source:'${key}'}});Update(q,{placeholder:false});}`).join('\n');
code+=`
const qa=Insert(document,{type:'frame',name:'02 · 双语与窄屏验收样式',x:0,y:23000,width:1780,height:'fit_content',layout:'vertical',padding:36,gap:24,fill:'$surface',placeholder:true});ui.t(qa,'测试标题','中文界面与英文长度适配',32,'$ink','600',{fontFamily:'$serif'});ui.t(qa,'测试说明','语言只有简体中文与 English；下列英文是布局验证样本。用户原文、时区、单位和币种保持独立。',15,'$muted');
const cols=ui.f(qa,'两种语言对照',{layout:'horizontal',gap:32});
for(const [title,labels]of [['简体中文',['导出完整恢复包','确认这次调整','已存本机']],['English',['Export a complete backup including attachments','Confirm these changes','Saved on this device']]]){const c=ui.f(cols,'语言样本 · '+title,{width:360,gap:16,padding:20,fill:'$canvas',cornerRadius:12});ui.head(c,title);ui.button(c,labels[0]);ui.button(c,labels[1],true);ui.notice(c,labels[2],title==='简体中文'?'不代表已同步。':'This does not mean synced.');}
ui.t(qa,'窄屏测试说明','上方 Q01–Q08 为 360 px 代表性页面；检查表单、采购、指标、份量、做饭步骤和语言选项。',14,'$muted');Update(qa,{placeholder:false});
Print('FINISH_APPLIED');
`;
fs.writeFileSync(path.join(dir,'generated/finish.js'),code);
const ids=[...screens,...overlays,...desktopScreens].map(s=>s.id);
let exportCode=bootstrap+`\nfor(const key of ${JSON.stringify(ids)}){if(!screenMap[key])throw new Error('Missing screen '+key);Export([screenMap[key]],'png','D:/workSpace/xdoli/shanjian/design/previews/screens/'+key,{scale:1});}\nGet((n,c)=>{if(c.depth===0&&n.name.startsWith('Q'))Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/previews/narrow/'+n.name.slice(0,3),{scale:1});if(c.depth===0&&n.name==='00 · 膳笺设计系统')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/previews/system',{scale:1});if(c.depth===0&&n.name==='02 · 双语与窄屏验收样式')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/previews/language',{scale:1});if(c.depth===0&&n.name==='01 · 竞品与视觉研究')Export([n.id],'png','D:/workSpace/xdoli/shanjian/design/previews/research-final',{scale:1});});`;
fs.writeFileSync(path.join(dir,'generated/export.js'),exportCode);
console.log('Finish and full-export scripts generated.');
