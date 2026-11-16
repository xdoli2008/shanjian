import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {screens,overlays,desktopScreens} from '../../source/catalog.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url));
const base=path.resolve(dir,'..');
const previous=path.resolve(base,'..');
const generated=path.join(dir,'generated');fs.mkdirSync(generated,{recursive:true});
fs.mkdirSync(path.join(base,'assets'),{recursive:true});
for(const file of ['bowl.jpg','noodles.jpg','oatmeal.jpg','sources.json'])fs.copyFileSync(path.join(previous,'assets',file),path.join(base,'assets',file));
const uiSource=fs.readFileSync(path.join(previous,'source/pen-ui.js'),'utf8')+'\n'+fs.readFileSync(path.join(dir,'brand.js'),'utf8');
export const bootstrap=uiSource+`
components={nav:[]};screenMap={};photoFills={bowl:{type:'image',url:'./assets/bowl.jpg',mode:'cover'},noodles:{type:'image',url:'./assets/noodles.jpg',mode:'cover'},oatmeal:{type:'image',url:'./assets/oatmeal.jpg',mode:'cover'}};
Get((n,c)=>{if(c.depth===0&&n.metadata?.screenId&&n.name.startsWith(n.metadata.screenId+' · ')){if(screenMap[n.metadata.screenId])throw new Error('Duplicate page '+n.metadata.screenId);screenMap[n.metadata.screenId]=n.id;}if(n.name==='组件 / 主按钮')components.primary=n.id;if(n.name==='组件 / 次按钮')components.secondary=n.id;if(n.name==='组件 / 反白主按钮')components.inverse=n.id;if(n.name==='组件 / 反白次按钮')components.inverseSecondary=n.id;if(n.name==='组件 / 输入框')components.input=n.id;if(n.name==='组件 / 采购勾选')components.checkbox=n.id;for(let i=0;i<4;i++)if(n.name==='组件 / 导航 / '+['今天','计划','菜谱','买菜'][i])components.nav[i]=n.id;});
`;

const vars={canvas:['color','#FFFFFF'],surface:['color','#F1F4EE'],paper:['color','#F1F4EE'],ink:['color','#20251F'],muted:['color','#596153'],primary:['color','#20251F'],accent:['color','#D5F46C'],tint:['color','#D5F46C'],tomato:['color','#C64228'],danger:['color','#C64228'],link:['color','#415A1B'],line:['color','#D4D9D0'],'control-border':['color','#7A8372'],sans:['string','Noto Sans SC'],serif:['string','Noto Sans SC'],hand:['string','Ma Shan Zheng']};
let seed=bootstrap+`\nSetVariables(${JSON.stringify(Object.fromEntries(Object.entries(vars).map(([k,[type,value]])=>[k,{type,value}])))});`;
seed+=`
const board=Insert(document,{type:'frame',name:'00 · 餐桌日刊 · 视觉系统',x:3300,y:0,width:1400,height:'fit_content',layout:'vertical',padding:48,gap:32,fill:'$canvas',stroke:'$ink',strokeWidth:2,placeholder:true});
ui.t(board,'方向编号','膳笺 / 视觉基线 02',14,'$tomato','800');ui.t(board,'方向大标题','餐桌日刊',100,'$ink','900',{lineHeight:1.05,letterSpacing:-4});ui.note(board,'每一天，都是值得认真吃饭的一天。');ui.line(board,true);ui.t(board,'设计宣言',${JSON.stringify('大字有态度，食物有温度。\n把生活的秩序，写进一日三餐。')},34,'$ink','800',{lineHeight:1.3});
const swatches=ui.f(board,'印刷色板',{layout:'horizontal',gap:16});for(const [label,color]of [['墨黑','#20251F'],['青柠','#D5F46C'],['番茄红','#C64228'],['纸白','#FFFFFF']]){const c=ui.f(swatches,'色样 · '+label,{gap:8});Insert(c,{type:'rectangle',name:'色块 '+color,width:'fill_container',height:100,fill:color,stroke:'$ink',strokeWidth:1});ui.t(c,'颜色名称',label,14,'$ink','800');ui.t(c,'颜色值',color,12,'$muted');}
const buttons=ui.f(board,'基础动作组件',{layout:'horizontal',gap:24});
for(const [key,name,label,inverse,secondary]of [['primary','主按钮','记下这一餐',false,false],['secondary','次按钮','先保留原计划',false,true]]){const button=Insert(buttons,{type:'frame',name:'组件 / '+name,reusable:true,width:'fill_container',height:52,layout:'horizontal',padding:[0,16],gap:12,alignItems:'center',fill:secondary?'$canvas':'$ink',stroke:'$ink',strokeWidth:1.5,cornerRadius:2});ui.t(button,'按钮文字',label,16,secondary?'$ink':'#FFFFFF','800');const arrow=ui.f(button,'方向按钮',{width:28,height:28,alignItems:'center',justifyContent:'center',fill:secondary?'$canvas':'$accent',cornerRadius:14});ui.icon(arrow,'方向箭头','arrow-right',18,'$ink');components[key]=button;}
const inverseRow=ui.f(board,'深色模式动作',{layout:'horizontal',padding:20,gap:24,fill:'$ink'});for(const [key,name,secondary]of [['inverse','反白主按钮',false],['inverseSecondary','反白次按钮',true]]){const button=Insert(inverseRow,{type:'frame',name:'组件 / '+name,reusable:true,width:'fill_container',height:52,layout:'horizontal',padding:[0,16],gap:12,alignItems:'center',fill:secondary?'$ink':'$accent',stroke:secondary?'#FFFFFF':'$accent',strokeWidth:1.5,cornerRadius:2});ui.t(button,'按钮文字',secondary?'回到上一步':'继续下一步',16,secondary?'#FFFFFF':'$ink','800');ui.icon(button,'方向箭头','arrow-right',20,secondary?'#FFFFFF':'$ink');components[key]=button;}
const fieldRow=ui.f(board,'输入和勾选组件',{layout:'horizontal',gap:24,alignItems:'center'});components.input=Insert(fieldRow,{type:'frame',name:'组件 / 输入框',reusable:true,width:500,height:'fit_content',layout:'vertical',padding:[13,14],fill:'$canvas',stroke:'$control-border',strokeWidth:1,cornerRadius:2});ui.t(components.input,'输入内容','食材数量、单位与处理状态',15,'$ink');components.checkbox=Insert(fieldRow,{type:'frame',name:'组件 / 采购勾选',reusable:true,width:24,height:24,layout:'vertical',fill:'$canvas',stroke:'$ink',strokeWidth:2,cornerRadius:0});
const navRow=ui.f(board,'四入口导航',{layout:'horizontal',gap:16});for(let active=0;active<4;active++){const nav=Insert(navRow,{type:'frame',name:'组件 / 导航 / '+['今天','计划','菜谱','买菜'][active],reusable:true,width:'fill_container',height:80,layout:'horizontal',padding:[8,8,12,8],gap:4,fill:'$canvas',stroke:'$ink',strokeWidth:{top:2},cornerRadius:0});for(let i=0;i<4;i++){const item=ui.f(nav,'入口 · '+['今天','计划','菜谱','买菜'][i],{gap:4,padding:[5,0],alignItems:'center',fill:i===active?'$ink':'$canvas'});ui.icon(item,'入口图标',['sun','calendar-days','book-open','shopping-basket'][i],21,i===active?'$accent':'$ink');ui.t(item,'入口文字',['今天','计划','菜谱','买菜'][i],12,i===active?'$accent':'$ink',i===active?'800':'500',{textAlign:'center'});}components.nav.push(nav);}
ui.t(board,'字体与材料',${JSON.stringify('Noto Sans SC 粗黑标题 / Inter 数字 / 马善政手写批注\n不规则感只出现在封面与批注，表单、数字和错误保持清楚。')},15,'$muted');ui.notice(board,'色彩承担明确工作','青柠用于选择、下一步与餐票；番茄红用于批注与需关注提示；状态仍有文字说明。');Update(board,{placeholder:false});
`;
export const order=['S06','S12','S17','S28','S21','S24',...screens.map(s=>s.id).filter(id=>!['S06','S12','S17','S28','S21','S24'].includes(id))];
const keyIds=['S06','S12','S17','S28'];
seed+=keyIds.map(id=>`ui.mobile(${JSON.stringify(screens.find(s=>s.id===id))},${order.indexOf(id)});`).join('\n');
seed+=`\nfor(const key of ${JSON.stringify(keyIds)})Export([screenMap[key]],'png','D:/workSpace/xdoli/shanjian/design/v2/previews/seed/'+key,{scale:1});`;
new vm.Script(seed);
fs.writeFileSync(path.join(generated,'seed.js'),seed);
const stages=[];
const pending=order.filter(id=>!keyIds.includes(id));
for(let start=0;start<pending.length;start+=8){const ids=pending.slice(start,start+8);const name='mobile-'+String(stages.length+1).padStart(2,'0');const code=bootstrap+'\n'+ids.map(id=>`if(screenMap.${id})throw new Error('Page already exists ${id}');ui.mobile(${JSON.stringify(screens.find(s=>s.id===id))},${order.indexOf(id)});`).join('\n');const file=path.join(generated,name+'.js');fs.writeFileSync(file,code);stages.push({name,file});}
const stateFile=path.join(generated,'states.js');fs.writeFileSync(stateFile,bootstrap+'\n'+overlays.map((s,i)=>`ui.overlay(${JSON.stringify(s)},${i});`).join('\n'));stages.push({name:'states',file:stateFile});
fs.writeFileSync(path.join(generated,'stages.json'),JSON.stringify(stages,null,2));
console.log(JSON.stringify({direction:'餐桌日刊',seed:keyIds,pending:pending.length,stages:stages.length},null,2));
