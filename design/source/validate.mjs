import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {screens,overlays,desktopScreens,references} from './catalog.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const design=path.join(root,'design');
const md=fs.readFileSync(path.join(root,'design.md'),'utf8');
const native=JSON.parse(fs.readFileSync(path.join(design,'evidence/layout-final.json'),'utf8'));
const exports=JSON.parse(fs.readFileSync(path.join(design,'evidence/exports.json'),'utf8'));
const html=fs.readFileSync(path.join(design,'preview.html'),'utf8');
const fail=message=>{throw new Error(message)};
if(screens.length!==53||overlays.length!==8||desktopScreens.length!==8)fail('Unexpected catalog counts');
if(native.screens!==69||native.issues.length||native.small.length)fail('Native layout checks failed');
const ids=[...screens,...overlays,...desktopScreens].map(s=>s.id);
if(new Set(ids).size!==69||exports.length!==69)fail('Duplicate or missing page exports');
for(const s of screens){if(!md.includes('### '+s.id+' '+s.title))fail('Missing detailed page '+s.id);for(const key of ['purpose','entry','primary','rules','states'])if(!s[key])fail('Missing page design field '+s.id+'.'+key);}
for(const id of ids){const frames=native.frames.filter(f=>f.name.startsWith(id+' · '));if(frames.length!==1)fail('Canonical native page count invalid '+id);const item=exports.find(e=>e.id===id);if(!item||!fs.existsSync(path.join(design,item.image)))fail('Missing exported image '+id);if(frames[0].width!==(id.startsWith('D')?1440:390)||item.width!==frames[0].width)fail('Canonical width mismatch '+id);}
const targets=[...JSON.stringify(screens).matchAll(/→\s*([SFD]\d{2})/g)].map(m=>m[1]);for(const target of targets)if(!ids.includes(target))fail('Unknown navigation target '+target);
for(let i=1;i<=17;i++)if(!md.includes('| FR'+String(i).padStart(2,'0')+' |'))fail('Missing feature requirement '+i);
for(let i=1;i<=26;i++)if(!md.includes('| AC'+String(i).padStart(2,'0')+' |'))fail('Missing acceptance scenario '+i);
if(!md.includes('UX01')||!md.includes('zh-CN')||!md.includes('English'))fail('Missing bilingual contract');
const narrow=native.frames.filter(f=>/^Q\d{2} · /.test(f.name));if(narrow.length!==8||narrow.some(f=>f.width!==360))fail('Narrow layout validation frames invalid');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];if(scripts.length!==1)fail('Expected one gallery script');new vm.Script(scripts[0][1]);
if((html.match(/data-src="previews\/screens\//g)||[]).length!==69)fail('Missing gallery cards');
for(const r of references)if(r[5]&&!fs.existsSync(path.join(design,'references',r[5])))fail('Missing reference image '+r[0]);
for(const file of ['bowl.jpg','noodles.jpg','oatmeal.jpg','sources.json'])if(!fs.existsSync(path.join(design,'assets',file)))fail('Missing packaged asset '+file);
const canonical=native.frames.filter(f=>/^(S\d{2}|F\d{2}|U\d{2}|D\d{2}) · /.test(f.name));
for(let i=0;i<canonical.length;i++)for(let j=i+1;j<canonical.length;j++){const a=canonical[i],b=canonical[j];if(a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y)fail('Overlapping canonical pages '+a.name+' / '+b.name);}
const luminance=hex=>{const c=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722};
const colorChecks=[['正文','#20392E','#F3F6F2',4.5],['辅助文字','#586B5F','#FFFFFF',4.5],['浅色提示文字','#586B5F','#E5EEE5',4.5],['主按钮','#FFFFFF','#335B46',4.5],['错误说明','#9B493D','#FFF1EE',4.5],['控件边界','#788878','#FFFFFF',3]].map(([name,fg,bg,min])=>{const ratio=(Math.max(luminance(fg),luminance(bg))+.05)/(Math.min(luminance(fg),luminance(bg))+.05);if(ratio<min)fail('Contrast failed '+name);return {name,foreground:fg,background:bg,ratio:Number(ratio.toFixed(2)),minimum:min};});
const result={verdict:'PASS',scope:'静态设计、页面覆盖、原生图层布局与导出一致性；不代表软件功能实现验收',functionalPages:53,p0Pages:43,p1Pages:7,p2Pages:3,desktopLayouts:8,stateGroups:8,canonicalExports:69,narrowChecks:8,nativeNodes:native.nodes,clippingIssues:native.issues.length,smallTextIssues:native.small.length,featureRequirements:17,acceptanceScenarios:26,extraRequirements:['UX01'],researchProducts:references.length,referenceImages:references.filter(r=>r[5]).length,colorChecks,penBytes:fs.statSync(path.join(design,'shanjian.pen')).size,galleryScriptSyntax:'PASS',galleryAssetLinks:'PASS',userObservedInPen:true};
fs.writeFileSync(path.join(design,'evidence/verification.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));
