import { readdir, readFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const units = [
  { path: 'packages/core', name: '@shanjian/core', allowed: ['@shanjian/core'] },
  { path: 'packages/platform-browser', name: '@shanjian/platform-browser', allowed: ['@shanjian/core', '@shanjian/platform-browser', 'idb'] },
  { path: 'apps/web', name: '@shanjian/web', allowed: null }
];
const failures = [];
let count = 0;
async function inspect(directory, unit) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) { if (entry.name !== '__tests__') await inspect(path, unit); continue; }
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
    count += 1;
    const source = await readFile(path, 'utf8');
    const report = message => failures.push(`${relative(root, path)}: ${message}`);
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      if (specifier.startsWith('.')) {
        const target = resolve(dirname(path), specifier);
        if (!target.startsWith(resolve(root, unit.path) + sep)) report(`relative import leaves workspace: ${specifier}`);
      } else {
        const dependency = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
        if (unit.allowed && !unit.allowed.includes(dependency)) report(`dependency outside boundary: ${specifier}`);
        if (/^@shanjian\/[^/]+\/src\//.test(specifier)) report(`use package exports: ${specifier}`);
      }
    }
    if (unit.name === '@shanjian/core' && /\b(?:window|document|navigator|localStorage|sessionStorage|indexedDB|IDBDatabase|BroadcastChannel|FileReader|HTMLElement)\b/.test(source)) report('browser-specific API belongs in a platform implementation');
    if (unit.name !== '@shanjian/platform-browser' && /\.database\s*\(/.test(source)) report('native database access belongs in a platform implementation');
  }
}
for (const unit of units) {
  const manifest = JSON.parse(await readFile(resolve(root, unit.path, 'package.json'), 'utf8'));
  if (manifest.name !== unit.name) failures.push(`${unit.path}: unexpected package name`);
  if (unit.allowed) for (const dependency of Object.keys(manifest.dependencies ?? {})) {
    if (!unit.allowed.includes(dependency)) failures.push(`${unit.path}: dependency outside boundary: ${dependency}`);
  }
  await inspect(resolve(root, unit.path, 'src'), unit);
}
if (failures.length) throw new Error(`WORKSPACE_BOUNDARY_VIOLATION\n${failures.join('\n')}`);
console.log(`Workspace boundaries: ${count} source files checked; core → ports, platform-browser → core, web → packages.`);
