# Alibaba Cloud Linux 部署步骤

## 方式一：本地一键部署

在本地项目目录运行：

```bash
cd "/Users/susu/Desktop/Codex- Ai热点监控"
chmod +x scripts/deploy-aliyun.sh
./scripts/deploy-aliyun.sh root@你的服务器公网IP /root/ai-hot-monitor
```

脚本会自动：

- 上传项目到服务器
- 安装 Node.js 20（如果服务器没有）
- 安装 PM2（如果服务器没有）
- 安装项目依赖
- 用 PM2 启动定时推送服务

## 开机自启动

第一次部署后，登录服务器：

```bash
ssh root@你的服务器公网IP
```

执行：

```bash
pm2 startup systemd
```

复制它输出的那一整行命令并执行，然后：

```bash
pm2 save
```

## 查看状态

```bash
pm2 status
pm2 logs ai-hot-monitor
```

看到以下日志说明定时任务已启动：

```text
[schedule] AI hotspot monitor started. Timezone: Asia/Shanghai
[schedule] morning=30 9 * * *, evening=30 20 * * *
```

## 手动测试

```bash
cd /root/ai-hot-monitor
npm run once
```

如果飞书收到消息，说明部署成功。

## 注意

当前 PM2 配置默认只运行定时推送：`src/index.js schedule`。

如果你也需要飞书互动长连接，可以把 `ecosystem.config.cjs` 里的：

```js
args: "schedule"
```

改成：

```js
args: "all"
```

然后重新部署或在服务器执行：

```bash
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save
```
