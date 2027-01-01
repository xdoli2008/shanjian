#!/usr/bin/env bash
# 发布健康看板到 Cloudflare Pages（固定地址 https://shanjian-health.pages.dev/）
#
# 用法：bash apps/health-diary/dashboard/deploy.sh [dist 目录] [--dry-run]
#   dist 目录：里面有 index.html 的目录，默认是本脚本旁边的 dist/（npm run diary:dash 的产物）。
#   --dry-run：只做发布前的准备并打印要执行的 wrangler 命令，不上传。
#             wrangler 4 的 pages deploy 没有 --dry-run，所以这一步由脚本自己做。
#
# 依赖：wrangler（npm i -g wrangler）已经登录（wrangler login，或设置 CLOUDFLARE_API_TOKEN）。
set -euo pipefail

usage() {
  sed -n '3,9p' "$0" | sed -e 's/^# \{0,1\}//'
}

DIST=""
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "不认识的参数：$arg" >&2; usage >&2; exit 1 ;;
    *) DIST="$arg" ;;
  esac
done
[ -n "$DIST" ] || DIST="$(cd "$(dirname "$0")" && pwd)/dist"
if [ ! -f "$DIST/index.html" ]; then
  echo "找不到 $DIST/index.html。先跑 npm run diary:dash 生成，或把 dist 目录当参数传进来。" >&2
  exit 1
fi
DIST="$(cd "$DIST" && pwd)"

STAGE="$(mktemp -d)"
WRANGLER_LOG="$(mktemp)"
trap 'rm -rf "$STAGE" "$WRANGLER_LOG"' EXIT
cp "$DIST/index.html" "$STAGE/index.html"
# 模板本身也能当 html 打开，但里面没有数据；发上去就是一张空看板。
if ! grep -Eq 'window\.__D[[:space:]]*=[[:space:]]*\{"days":\[' "$STAGE/index.html"; then
  echo "$DIST/index.html 里没有看板数据（window.__D 是空的），先跑 npm run diary:dash。" >&2
  exit 1
fi

STAGE_HOST="$STAGE"
STAGE_HTML_HOST="$STAGE/index.html"
if command -v cygpath >/dev/null 2>&1; then
  STAGE_HOST="$(cygpath -w "$STAGE")"
  STAGE_HTML_HOST="$(cygpath -w "$STAGE/index.html")"
fi

# 检查内嵌数据与整页隐私残留；错误只报字段位置或命中类别，不把健康原文或标识符打印到日志。
node --input-type=module - "$STAGE_HTML_HOST" <<'NODE'
import { readFile } from 'node:fs/promises';
const html = await readFile(process.argv[2], 'utf8');

function extractJsonObject(text, startIndex) {
  if (text[startIndex] !== '{') throw new Error('发布检查失败：JSON 对象起点异常。');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { json: text.slice(startIndex, i + 1), end: i + 1 };
    }
  }
  throw new Error('发布检查失败：JSON 对象未闭合。');
}

function extractAssignedJson(text, prefixRe, name) {
  const match = prefixRe.exec(text);
  if (!match) throw new Error(`发布检查失败：没有找到 ${name}。`);
  const start = match.index + match[0].length - 1;
  const { json, end } = extractJsonObject(text, start);
  if (!/^\s*;/.test(text.slice(end))) throw new Error(`发布检查失败：${name} 缺少结束分号。`);
  return JSON.parse(json);
}

const data = extractAssignedJson(html, /window\.__D\s*=\s*\{/, 'window.__D');
if (!html.includes('data-sj-ref')) throw new Error('缺少完整健康视图，请重新构建。');
const extra = extractAssignedJson(html, /window\.SJ\s*=\s*\{/, 'window.SJ');

const forbidden = new Set([
  'record_id', 'file_token', 'base_token', 'table_id',
  '病情说明', '原备注', '豆包原文或备注', '数据来源和备注',
  '备注', '来源和备注', '运动明细', '血糖采样详情', '消耗估算说明',
  '网页录入编号', '网页食品编号',
]);
const valueIdRe = /\b(?:bascn|boxcn)[A-Za-z0-9]{8,}\b|\b(?:rec|tbl)(?=[A-Za-z0-9]{10,}\b)(?=(?:[A-Za-z0-9]*\d|[A-Z0-9]))[A-Za-z0-9]{10,}\b/;
const valueDomainRe = /(?:feishu\.cn|larksuite\.com)/i;
const failures = [];

function inspect(value, path = 'window.__D') {
  if (Array.isArray(value)) return value.forEach((item, index) => inspect(item, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (forbidden.has(key)) failures.push(`${path}.${key} 含非展示字段`);
      else inspect(item, `${path}.${key}`);
    }
  } else if (typeof value === 'string') {
    if (valueIdRe.test(value)) failures.push(`${path} 含飞书标识符`);
    if (valueDomainRe.test(value)) failures.push(`${path} 含飞书域名`);
    if (/网页录入编号|网页食品编号/.test(value)) failures.push(`${path} 含内部幂等标记`);
  }
}
inspect(data, 'window.__D');
inspect(extra, 'window.SJ');

// 整份 HTML 扫描残留飞书 ID、域名及内部幂等标记（避免误报如 recordedLabel 等普通英文标识符）。
if (/\b(?:bascn|boxcn)[A-Za-z0-9]{8,}\b/.test(html)
  || /\b(?:rec|tbl)(?=[A-Za-z0-9]{10,}\b)(?=(?:[A-Za-z0-9]*\d|[A-Z0-9]))[A-Za-z0-9]{10,}\b/.test(html)) {
  failures.push('HTML 文本含飞书标识符残留');
}
if (valueDomainRe.test(html)) failures.push('HTML 文本含飞书域名残留');
if (/网页录入编号|网页食品编号/.test(html)) failures.push('HTML 文本含内部幂等标记残留');

if (failures.length) {
  console.error(`发布检查失败：发现 ${failures.length} 处非展示数据。请从构建输出移除后重试。`);
  console.error(failures.slice(0, 10).join('\n'));
  process.exit(1);
}
NODE

# 所有路径禁止缓存、搜索索引、传递来源网址及嗅探/嵌入。
printf '%s\n' \
  '/*' \
  '  Cache-Control: no-store' \
  '  X-Robots-Tag: noindex, nofollow, noarchive' \
  '  Referrer-Policy: no-referrer' \
  '  X-Content-Type-Options: nosniff' \
  '  X-Frame-Options: DENY' > "$STAGE/_headers"

# wrangler 会卡在本机代理上，所以必须清掉 HTTP_PROXY / HTTPS_PROXY / ALL_PROXY（含小写）再跑；
# 并且离开仓库目录执行，免得 wrangler 读到仓库里的配置。
PROXY_CLEAN=(env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy)
WRANGLER=(wrangler pages deploy "$STAGE_HOST" --project-name shanjian-health --branch main --commit-dirty=true)

if [ "$DRY_RUN" = 1 ]; then
  echo "[dry-run] 不上传。发布前的准备已完成，真正发布会执行："
  { printf '%q ' "${PROXY_CLEAN[@]}" "${WRANGLER[@]}"; echo; } | sed 's/^/  /'
  echo "[dry-run] 暂存目录 $STAGE："
  ls -l "$STAGE"
  echo "[dry-run] _headers："
  sed 's/^/  /' "$STAGE/_headers"
  RANGE="$(grep -o '"first":"[^"]*","last":"[^"]*"' "$STAGE/index.html" | head -1 || true)"
  echo "[dry-run] index.html：$(wc -c < "$STAGE/index.html" | tr -d ' ') 字节，数据区间 ${RANGE:-无}"
  exit 0
fi

cd "$(dirname "$STAGE")"
if "${PROXY_CLEAN[@]}" "${WRANGLER[@]}" >"$WRANGLER_LOG" 2>&1; then
  tail -n 8 "$WRANGLER_LOG"
else
  STATUS=$?
  cat "$WRANGLER_LOG" >&2
  exit "$STATUS"
fi

echo
echo "固定地址: https://shanjian-health.pages.dev/"
