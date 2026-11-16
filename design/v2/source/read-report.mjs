import fs from 'node:fs';
const [file,out]=process.argv.slice(2);
const log=fs.readFileSync(file,'utf8');
const messages=[...log.matchAll(/"message":\s*("(?:[^"\\]|\\.)*")/g)].map(m=>JSON.parse(m[1]));
const lines=[...messages.flatMap(m=>m.split('\n')),...log.split(/\r?\n/)].filter(m=>m.startsWith('LAYOUT_REPORT '));
if(!lines.length)throw new Error('Native layout report missing: '+file);
const report=JSON.parse(lines.at(-1).slice('LAYOUT_REPORT '.length));
if(out)fs.writeFileSync(out,JSON.stringify(report,null,2));
console.log(JSON.stringify({screens:report.screens,nodes:report.nodes,issues:report.issues.length,firstIssues:report.issues.slice(0,15),small:report.small,tall:report.frames.filter(f=>f.width===390&&f.height>1850)},null,2));
