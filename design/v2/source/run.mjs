import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const dir=path.dirname(fileURLToPath(import.meta.url));
const base=path.resolve(dir,'..');
const design=path.join(base,'shanjian-v2.pen');
const [stage,script,...flags]=process.argv.slice(2);
if(!stage||!script)throw new Error('Usage: run.mjs stage script [--new|--app]');
const cli='C:/Users/xdoli/.cache/shanjian-pen-cli/node_modules/@pen.dev/cli/dist/index.mjs';
const args=[cli,'interactive'];
if(flags.includes('--app'))args.push('--app','desktop','--in',design);
else if(flags.includes('--new')){if(fs.existsSync(design))throw new Error('Refusing to overwrite an existing v2 design');args.push('--out',design);}
else args.push('--in',design,'--out',design);
const source=fs.readFileSync(script,'utf8');
const payload=flags.includes('--edits')?JSON.parse(source):{description:stage,input:source+`\nPrint('STAGE_OK ${stage}');`};
const child=spawn(process.execPath,args,{cwd:base,stdio:['pipe','pipe','pipe'],windowsHide:true});
let output='';
for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk.toString('utf8');});
child.stdin.on('error',error=>{if(error.code!=='EPIPE')throw error;});
child.stdin.end(`execute(${JSON.stringify(payload)})\nsave()\nexit()\n`);
const exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
fs.mkdirSync(path.join(base,'evidence'),{recursive:true});
const log=path.join(base,'evidence',stage+'.log');fs.writeFileSync(log,output);
if(exitCode!==0||!output.includes('STAGE_OK '+stage)||!output.includes('Saved ')){console.error(output.slice(-8000));throw new Error('Pen CLI stage failed; '+log);}
console.log(JSON.stringify({stage,mode:flags.includes('--app')?'desktop live':'headless',bytes:fs.statSync(design).size,warnings:output.split('\n').filter(line=>/warning/i.test(line)),log},null,2));
