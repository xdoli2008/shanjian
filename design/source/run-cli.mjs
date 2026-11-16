import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stage = process.argv[2];
const script = process.argv[3];
if (!stage || !script) throw new Error('Usage: run-cli.mjs <stage> <execute-script.js>');
const cli = 'C:/Users/xdoli/.cache/shanjian-pen-cli/node_modules/@pen.dev/cli/dist/index.mjs';
const design = path.join(root, 'design/shanjian.pen');
const evidence = path.join(root, 'design/evidence');
fs.mkdirSync(evidence, {recursive:true});
const logPath = path.join(evidence, `${stage}.log`);
const code = fs.readFileSync(path.resolve(script), 'utf8');
const payload=process.argv[4]==='--edits'?JSON.parse(code):{description:stage,input:code+`\nPrint("STAGE_OK ${stage}");`};
const commands = [
  `execute(${JSON.stringify(payload)})`,
  'save()',
  'exit()',
].join('\n')+'\n';
const child = spawn(process.execPath,[cli,'interactive','--in',design,'--out',design],{cwd:root,stdio:['pipe','pipe','pipe'],windowsHide:true});
let output = '';
for (const stream of [child.stdout,child.stderr]) stream.on('data',c=>{output+=c.toString('utf8');});
child.stdin.on('error',e=>{if(e.code!=='EPIPE')throw e;});
child.stdin.end(commands);
const exitCode = await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
fs.writeFileSync(logPath,output,'utf8');
if(exitCode!==0 || !output.includes(`STAGE_OK ${stage}`) || !output.includes('Saved ')) {
  console.error(output.slice(-9000));
  throw new Error(`Pen stage failed: ${stage}; exit=${exitCode}; log=${logPath}`);
}
console.log(JSON.stringify({stage,exitCode,log:logPath,bytes:fs.statSync(design).size,warnings:output.split('\n').filter(line=>/warning/i.test(line))},null,2));
