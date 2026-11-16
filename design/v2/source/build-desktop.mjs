import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {desktopScreens} from '../../source/catalog.mjs';
import {bootstrap} from './build.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url));
const source=bootstrap+'\n'+fs.readFileSync(path.join(dir,'desktop.js'),'utf8')+'\n'+desktopScreens.map((s,i)=>`if(screenMap.${s.id})throw new Error('Page already exists ${s.id}');ui.desktop(${JSON.stringify(s)},${i});`).join('\n');
new vm.Script(source);
fs.writeFileSync(path.join(dir,'generated/desktop.js'),source);
console.log(JSON.stringify({desktopPages:desktopScreens.length}));
