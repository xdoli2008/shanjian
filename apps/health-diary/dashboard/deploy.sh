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
trap 'rm -rf "$STAGE"' EXIT
cp "$DIST/index.html" "$STAGE/index.html"
# 模板本身也能当 html 打开，但里面没有数据；发上去就是一张空看板。
if ! grep -q 'window.__D={"days":\[' "$STAGE/index.html"; then
  echo "$DIST/index.html 里没有看板数据（window.__D 是空的），先跑 npm run diary:dash。" >&2
  exit 1
fi

# 不让浏览器缓存旧版本；搜索引擎不索引
printf '%s\n' \
  '/index.html' \
  '  Cache-Control: no-cache, must-revalidate' \
  '  X-Robots-Tag: noindex, nofollow' \
  '/*' \
  '  Cache-Control: no-cache' > "$STAGE/_headers"

# wrangler 会卡在本机代理上，所以必须清掉 HTTP_PROXY / HTTPS_PROXY / ALL_PROXY（含小写）再跑；
# 并且离开仓库目录执行，免得 wrangler 读到仓库里的配置。
PROXY_CLEAN=(env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy)
WRANGLER=(wrangler pages deploy "$STAGE" --project-name shanjian-health --branch main --commit-dirty=true)

if [ "$DRY_RUN" = 1 ]; then
  echo "[dry-run] 不上传。发布前的准备已完成，真正发布会执行："
  { printf '%q ' "${PROXY_CLEAN[@]}" "${WRANGLER[@]}"; echo; } | sed 's/^/  /'
  echo "[dry-run] 暂存目录 $STAGE："
  ls -l "$STAGE"
  echo "[dry-run] _headers："
  sed 's/^/  /' "$STAGE/_headers"
  echo "[dry-run] index.html：$(wc -c < "$STAGE/index.html" | tr -d ' ') 字节，数据区间 $(grep -o '"first":"[^"]*","last":"[^"]*"' "$STAGE/index.html" | head -1)"
  exit 0
fi

cd "$(dirname "$STAGE")"
"${PROXY_CLEAN[@]}" "${WRANGLER[@]}" 2>&1 | tail -n 8

echo
echo "固定地址: https://shanjian-health.pages.dev/"
