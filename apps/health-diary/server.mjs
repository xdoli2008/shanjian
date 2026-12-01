import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createDiaryCache } from './cache.mjs';
import { InputError, validDate } from './diary.mjs';
import { localBinding } from './feishu.mjs';

const port = Number(process.env.SHANJIAN_DIARY_PORT ?? 4178);
const host = '127.0.0.1';
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SHANJIAN_DIARY_PORT 需要是 1024–65535。');
const localUrl = `http://${host}:${port}`;
const assets = new Map([
  ['/', ['index.html', 'text/html']], ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']], ['/charts.mjs', ['charts.mjs', 'text/javascript']],
  ['/pricing.mjs', ['pricing.mjs', 'text/javascript']],
]);

function write(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'",
  });
  response.end(body);
}

function json(response, value, status = 200) {
  write(response, status, 'application/json', JSON.stringify(value));
}

async function body(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 65536) throw new InputError('记录内容过长，请分次保存。');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new InputError('保存请求格式无效。');
    throw error;
  }
}

const cache = createDiaryCache({
  location: async () => {
    const url = await localBinding();
    const source = createHash('sha256').update(url.origin + url.pathname.replace(/\/$/, '')).digest('hex');
    const profile = process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
    return join(profile, 'Shanjian', 'HealthDiary', source, 'cache.json');
  },
});

const server = createServer(async (request, response) => {
  if (request.headers.host !== `${host}:${port}`) return json(response, { error: '请从本机地址打开健康日记。' }, 403);
  try {
    const url = new URL(request.url, localUrl);
    if (request.method === 'GET') {
      if (url.pathname === '/api/diary') return json(response, await cache.load());
      if (url.pathname === '/api/curve') {
        const date = url.searchParams.get('date');
        if (!validDate(date)) throw new InputError('查询日期无效。');
        return json(response, await cache.curve(date));
      }
      const asset = assets.get(url.pathname);
      if (asset) return write(response, 200, asset[1], await readFile(new URL(`./public/${asset[0]}`, import.meta.url), 'utf8'));
    }
    if (request.method === 'POST' && ['/api/meals', '/api/purchases', '/api/refresh', '/api/catalog'].includes(url.pathname)) {
      if (request.headers.origin !== localUrl || request.headers['content-type']?.split(';')[0] !== 'application/json') {
        return json(response, { error: '请在本机健康日记页面提交。' }, 403);
      }
      if (url.pathname === '/api/refresh') return json(response, await cache.load(true));
      if (url.pathname === '/api/catalog') return json(response, await cache.saveFood(await body(request)), 200);
      if (url.pathname === '/api/purchases') return json(response, await cache.savePurchase(await body(request)), 201);
      return json(response, await cache.save(await body(request)), 201);
    }
    return json(response, { error: '页面不存在。' }, 404);
  } catch (error) {
    return json(response, { error: error.message }, error instanceof InputError ? 400 : 502);
  }
});

server.listen(port, host, () => {
  console.log(`膳笺 · 健康日记 ${localUrl}`);
});
