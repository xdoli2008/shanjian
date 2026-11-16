import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {screens,overlays,desktopScreens} from '../../source/catalog.mjs';

const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const md=fs.readFileSync(path.resolve(base,'../../design.md'),'utf8');
const original=fs.readFileSync(path.join(base,'evidence/design-v1.md'),'utf8');
const layout=JSON.parse(fs.readFileSync(path.join(base,'evidence/layout-final.json'),'utf8'));
const exports=JSON.parse(fs.readFileSync(path.join(base,'evidence/exports.json'),'utf8'));
const html=fs.readFileSync(path.join(base,'preview.html'),'utf8');
const fail=message=>{throw new Error(message);};
const entries=[...screens,...overlays,...desktopScreens];
if(entries.length!==69||new Set(entries.map(s=>s.id)).size!==69||layout.screens!==69)fail('Unexpected page counts');
if(layout.issues.length||layout.small.length)fail('Native layout or minimum type-size check failed');
if(exports.length!==69)fail('Missing canonical exports');
for(const s of entries){const frames=layout.frames.filter(f=>f.name.startsWith(s.id+' · '));if(frames.length!==1)fail('Canonical frame identity invalid '+s.id);const e=exports.find(e=>e.id===s.id);if(!e||!fs.existsSync(path.join(base,e.image)))fail('Missing image '+s.id);if(frames[0].width!==(s.id.startsWith('D')?1440:390)||e.width!==frames[0].width||e.height!==Math.ceil(frames[0].height))fail('Native/export dimensions inconsistent '+s.id);}
for(const s of screens){if(!md.includes('### '+s.id+' '+s.title))fail('Missing detailed page design '+s.id);for(const k of ['purpose','entry','primary','rules','states'])if(!s[k])fail('Missing behavioral field '+s.id+'.'+k);}
for(let i=1;i<=17;i++)if(!md.includes('| FR'+String(i).padStart(2,'0')+' |'))fail('Missing feature requirement '+i);
for(let i=1;i<=26;i++)if(!md.includes('| AC'+String(i).padStart(2,'0')+' |'))fail('Missing acceptance scenario '+i);
if(!md.includes('UX01')||!md.includes('zh-CN')||!md.includes('English'))fail('Missing bilingual contract');
const behavior=doc=>doc.split('## 6 页面总目录')[1]?.split('## 9 桌面重点布局')[0];
if(!behavior(md)||!behavior(original))fail('Detailed design section missing');
const normalize=s=>s.replace(/\r\n/g,'\n').split('\n').filter(l=>!l.startsWith('**电脑布局**')).join('\n');
if(normalize(behavior(md))!==normalize(behavior(original)))fail('Original functional page or state rules changed unexpectedly');
const qa=layout.frames.filter(f=>/^Q\d{2} · /.test(f.name));if(qa.length!==8||qa.some(f=>f.width!==360))fail('Narrow layout coverage invalid');
for(const q of qa){const folder=path.join(base,'previews/narrow',q.name.slice(0,3));if(!fs.existsSync(folder)||fs.readdirSync(folder).filter(f=>f.endsWith('.png')).length!==1)fail('Missing narrow export '+q.name);}
for(let i=0;i<layout.frames.length;i++)for(let j=i+1;j<layout.frames.length;j++){const a=layout.frames[i],b=layout.frames[j];if(a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y)fail('Overlapping root frames '+a.name+' / '+b.name);}
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];if(script.length!==1)fail('Gallery script missing');new vm.Script(script[0][1]);
if((html.match(/data-src="previews\/screens\//g)||[]).length!==69)fail('Gallery cards missing');
for(const file of ['bowl.jpg','noodles.jpg','oatmeal.jpg','sources.json'])if(!fs.existsSync(path.join(base,'assets',file)))fail('Packaged asset missing '+file);
for(const link of [...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1]))if(!fs.existsSync(path.resolve(base,link)))fail('Gallery link target missing '+link);
const lum=hex=>{const c=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
const colors=[['正文','#20251F','#FFFFFF',4.5],['主按钮','#FFFFFF','#20251F',4.5],['青柠票据','#20251F','#D5F46C',4.5],['辅助文字','#596153','#FFFFFF',4.5],['边注说明','#596153','#F1F4EE',4.5],['选项辅助文字','#596153','#D5F46C',4.5],['手写批注','#C64228','#FFFFFF',4.5],['错误文字','#C64228','#FFF5F1',4.5],['补充链接','#415A1B','#FFFFFF',4.5],['输入轮廓','#7A8372','#FFFFFF',3]].map(([name,fg,bg,min])=>{const ratio=(Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05);if(ratio<min)fail('Contrast failed '+name+': '+ratio);return {name,foreground:fg,background:bg,ratio:Number(ratio.toFixed(2)),minimum:min};});
const result={verdict:'PASS',direction:'餐桌日刊',scope:'静态设计、原生布局、需求覆盖与导出一致性；不代表软件功能已实现',functionalPages:screens.length,stateGroups:overlays.length,desktopLayouts:desktopScreens.length,canonicalExports:exports.length,narrowSamples:qa.length,nativeNodes:layout.nodes,nativeLayoutEngine:'Pen CLI headless',clippingIssues:layout.issues.length,smallTextIssues:layout.small.length,featureRequirements:17,acceptanceScenarios:26,extraRequirements:['UX01'],functionalDesignPreserved:true,galleryScriptSyntax:'PASS',galleryAssetLinks:'PASS',rootOverlap:'PASS',colorChecks:colors,penBytes:fs.statSync(path.join(base,'shanjian-v2.pen')).size};
fs.writeFileSync(path.join(base,'evidence/verification.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
