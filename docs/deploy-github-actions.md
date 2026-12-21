# GitHub Actions 自动构建部署

目标架构：**GitHub 的机器负责编译，2C2G 服务器只负责运行**。

```
push → GitHub Actions (ubuntu, 7GB/16GB) → release.tar.gz → scp → 服务器解包 → pm2 重启
```

服务器上不再需要 `npm install`、`npm run build`，也不需要完整的 `node_modules`。

---

## 一、代码侧已做的改动

| 文件 | 改动 | 原因 |
|---|---|---|
| `next.config.ts` | `output: "standalone"` | 产物自带被追踪的依赖，服务器不用装 node_modules |
| `src/app/sitemap.ts` | `export const dynamic = "force-dynamic"` | 原来构建期会连数据库查帖子，CI 连不到库会直接构建失败 |
| `.github/workflows/deploy.yml` | 新增 | 构建 + 上传 + 重启 |
| `scripts/remote-deploy.sh` | 新增 | 服务器端解包/重启/健康检查逻辑 |

---

## 二、一次性准备

### 1. 仓库变量（Settings → Secrets and variables → Actions）

**Variables**（不是 Secret，构建期需要被内联进前端代码）：

| 名称 | 值 |
|---|---|
| `NEXT_PUBLIC_CDN_DOMAIN` | `https://cdn.zyg2024.top` |

**Secrets**：

| 名称 | 说明 |
|---|---|
| `SSH_HOST` | 服务器 IP |
| `SSH_USER` | 部署用户，建议 root 或 www |
| `SSH_PORT` | SSH 端口，留空默认 22 |
| `SSH_PRIVATE_KEY` | 私钥全文（含 `-----BEGIN...` 行），对应公钥要已在服务器 `~/.ssh/authorized_keys` |
| `DEPLOY_PATH` | 部署目录，如 `/www/wwwroot/forum` |

生成一对专用部署密钥：

```bash
ssh-keygen -t ed25519 -C "github-deploy" -f ~/.ssh/forum_deploy -N ""
# 公钥追加到服务器
ssh-copy-id -i ~/.ssh/forum_deploy.pub root@服务器IP
```

### 2. 服务器准备

```bash
# Node ≥ 20.9（Next 16 要求），pm2
node -v
npm i -g pm2

# 部署目录 + .env（.env 永远不进仓库，也不由 CI 覆盖）
mkdir -p /www/wwwroot/forum
vim /www/wwwroot/forum/.env
```

`.env` 里除了本机那份内容，确认这两项：

```env
NEXTAUTH_URL="https://你的正式域名"
PORT=3000
```

> standalone 模式建议显式用 `--env-file` 加载环境变量。`scripts/remote-deploy.sh` 已经这么做了，
> 不要改成裸 `node server.js`——Next 在 standalone 下会跳过自己的 `loadEnvConfig`。

### 3. Nginx 反代到 3000

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    client_max_body_size 20m;
}
```

---

## 三、日常发布

```bash
git push origin main
```

Actions 跑完大约 2–4 分钟（有缓存时更快）。发布失败时最后一步会给出 `pm2 logs forum` 的排查入口。

**回滚**：Actions 里保存了最近 7 天的 `release-<sha>.tar.gz` 产物，手动下载后：

```bash
scp release-<sha>.tar.gz root@服务器:/tmp/
ssh root@服务器 "DEPLOY_DIR=/www/wwwroot/forum TARBALL=/tmp/release-<sha>.tar.gz bash -s" < scripts/remote-deploy.sh
```

---

## 四、注意事项

1. **只有 `NEXT_PUBLIC_*` 需要在 CI 里**（构建期内联），其余变量走服务器 `.env`
2. **数据库迁移已纳入发布流程**：`scripts/remote-deploy.sh` 会在**停止旧进程之前**，用产物包里的
   `prisma/` 目录执行 `npx --yes prisma@5.10.2 migrate deploy`（服务器上没有 prisma CLI，用 npx 临时拉取）。
   迁移失败会直接中止部署，旧版本仍在线。
   - 迁移必须是**纯增量**的（新增表 / 可空列 / 带默认值的列），才能保证「先迁移、后换代码」期间旧代码照常工作
   - 需要跳过迁移时（例如紧急回滚）：通过环境变量 `SKIP_DB_MIGRATE=1` 传给远端脚本
   - 迁移历史用 `prisma migrate` 维护，**不要再用 `prisma db push` 直接推生产**
   - 本地临时连库的方法：`ssh -L 3306:127.0.0.1:3306 root@服务器`
3. 服务器上仍然没有 `node_modules`，所以 `next start` 用不了，只能用 `server.js`
4. 产物体积约 150–200MB（含 Prisma 引擎、sharp/libvips、ffmpeg 静态二进制）
