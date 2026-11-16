import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { serviceWorkerSource } from '../src/pwa/service-worker.ts';
const root = resolve(import.meta.dirname, '../dist');
async function files(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else if (entry.isFile() && relative(root, path) !== 'service-worker.js') result.push(path);
  }
  return result.sort();
}
const paths = await files(root);
const hash = createHash('sha256');
const urls = [];
for (const path of paths) { const url = '/' + relative(root, path).split(sep).map(encodeURIComponent).join('/'); urls.push(url); hash.update(url); hash.update(await readFile(path)); }
// worker 的缓存策略本身也参与版本；中性 ID 避免自引用 hash。
hash.update(serviceWorkerSource(urls, '0'.repeat(64)));
const version = hash.digest('hex');
await writeFile(resolve(root, 'service-worker.js'), serviceWorkerSource(urls, version), 'utf8');
console.log(`App shell: ${urls.length} actual static files; cache ${version}`);
