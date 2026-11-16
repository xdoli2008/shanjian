import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
const root = resolve(import.meta.dirname, '../src');
const keys = (messages, label) => { if (!messages || typeof messages !== 'object' || Object.values(messages).some(value => typeof value !== 'string' || !value.trim())) throw new Error(`I18N_EMPTY_MESSAGE:${label}`); return Object.keys(messages).sort(); };
async function core(filename, name) { return keys((await import(pathToFileURL(resolve(root, 'i18n', filename)).href))[name], filename); }
const zh = await core('zh-CN.ts', 'zhCN'); const en = await core('en.ts', 'en');
if (JSON.stringify(zh) !== JSON.stringify(en)) throw new Error('I18N_CORE_KEY_MISMATCH');
let featureSets = 0;
const files = [];
async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name); if (entry.isDirectory()) await inspect(path); else if (entry.name === 'messages.ts' && (await readFile(path, 'utf8')).includes('defineMessages')) files.push(path);
  }
}
await inspect(resolve(root, 'features'));
// 复用现有 Vite 转译；TS 7 的顶层导出仅提供版本信息，不使用已移除的旧 compiler API。
const server = await createServer({ configFile: false, root: resolve(root, '..'), appType: 'custom', server: { middlewareMode: true } });
try {
  for (const path of files) { const { messages } = await server.ssrLoadModule(path); if (JSON.stringify(keys(messages?.['zh-CN'], path)) !== JSON.stringify(keys(messages?.en, path))) throw new Error(`I18N_FEATURE_KEY_MISMATCH:${path}`); featureSets += 1; }
} finally { await server.close(); }
console.log(`i18n: ${zh.length} identical zh-CN/en core keys; ${featureSets} identical feature key sets. Inline copy uses the typed bilingual helper.`);
