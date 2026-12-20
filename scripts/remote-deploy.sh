#!/usr/bin/env bash
# 服务器端部署脚本：由 GitHub Actions 通过 ssh 喂给远端 bash 执行。
# 用法（一般不用手动跑）：
#   ssh user@host "DEPLOY_DIR=/www/wwwroot/forum APP_NAME=forum TARBALL=/tmp/x.tar.gz bash -s" < scripts/remote-deploy.sh
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:?缺少 DEPLOY_DIR}"
APP_NAME="${APP_NAME:-forum}"
TARBALL="${TARBALL:?缺少 TARBALL}"
ENV_FILE="$DEPLOY_DIR/.env"

echo "==> 部署目录：$DEPLOY_DIR"
echo "==> 应用名：$APP_NAME"

[ -f "$TARBALL" ] || { echo "✗ 找不到产物包 $TARBALL"; exit 1; }
if [ ! -f "$ENV_FILE" ]; then
  echo "✗ 找不到 $ENV_FILE"
  echo "  服务器上的 .env 不由 CI 管理，请手动放好（DATABASE_URL / NEXTAUTH_SECRET / NEXTAUTH_URL / COS 等）"
  exit 1
fi

command -v pm2 >/dev/null 2>&1 || { echo "✗ 服务器上没装 pm2：npm i -g pm2"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "✗ 服务器上没装 node"; exit 1; }

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node 版本过低（当前 $(node -v)），Next.js 16 需要 Node >= 20.9"
  exit 1
fi

mkdir -p "$DEPLOY_DIR"

# 先停再换文件：避免服务半途中读到被删的 chunk
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  echo "==> 停止旧进程"
  pm2 stop "$APP_NAME" >/dev/null 2>&1 || true
fi

echo "==> 清理旧构建产物"
rm -rf "$DEPLOY_DIR/.next/static" "$DEPLOY_DIR/.next/server" "$DEPLOY_DIR/server.js"

echo "==> 解包"
tar -xzf "$TARBALL" -C "$DEPLOY_DIR"
rm -f "$TARBALL"

if [ ! -f "$DEPLOY_DIR/server.js" ] || [ ! -f "$DEPLOY_DIR/.next/BUILD_ID" ]; then
  echo "✗ 解包后缺少 server.js 或 .next/BUILD_ID，产物不完整"
  exit 1
fi

echo "==> 启动"
# standalone 模式不会自动加载 .env（Next 内部会跳过 loadEnvConfig），必须显式 --env-file
if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
  pm2 restart "$APP_NAME" --update-env
else
  pm2 start "$DEPLOY_DIR/server.js" \
    --name "$APP_NAME" \
    --cwd "$DEPLOY_DIR" \
    --node-args="--env-file=$ENV_FILE" \
    --max-memory-restart 700M
fi
pm2 save >/dev/null

PORT_TO_CHECK="$(sed -n 's/^PORT=\([0-9]*\).*/\1/p' "$ENV_FILE" | tail -1)"
PORT_TO_CHECK="${PORT_TO_CHECK:-3000}"

echo "==> 健康检查 http://127.0.0.1:$PORT_TO_CHECK/"
for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$PORT_TO_CHECK/"; then
    echo "✓ 部署完成，服务已响应"
    exit 0
  fi
  sleep 2
done

echo "✗ 服务 40 秒内没有响应，排查：pm2 logs $APP_NAME --lines 50"
exit 1
