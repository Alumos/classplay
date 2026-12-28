# AGENTS.md — ClassPlay 项目开发与容器指南

## 项目定位
- **ClassPlay（课堂小游厅）**：面向机房内网环境的轻量高性能课堂娱乐平台。
- **部署目标**：Windows 10 (64-bit) 单文件 `.exe`（通过 Go `embed.FS` 内嵌前端，无外网 CDN 依赖），数据统一持久化至独立数据根目录（默认 `./data`）。
- **浏览器兼容底线**：学生端严格兼容 **Chrome 109** 内核（Win7 机房最终版 Chrome）及纯 HTTP 局域网访问。

## 容器工作流（优先使用）
所有构建与运行均可直接在容器内完成，无需在宿主机安装额外依赖：
- 构建镜像：`make docker-build`（或 `docker build -t classplay:local .`）
- 启动服务（数据挂载到 `./data`）：`make docker-up`（或 `docker compose up -d --build`）
- 停止服务：`make docker-down`
- 在容器内交叉编译 Win10 EXE：
  ```bash
  docker build --target go-builder --build-arg TARGETOS=windows --build-arg TARGETARCH=amd64 -t classplay-win-builder .
  ```

## 本地 / CI 命令速查
- 安装前端依赖：`make web-install`
- 运行后端单元测试与前端类型检查：`make test`
- 构建本机二进制：`make build`
- 交叉编译 Windows 10 x64 单文件 EXE：`make build-win`

## 架构红线（维护与扩展必读）
1. **严格原生 shadcn/ui + Chrome 109 兼容**：
   - 前端菜单与大厅 UI 必须使用 `web/src/components/ui/` 下的原生 shadcn/ui 组件。
   - 锁定 Tailwind CSS v3.4 + HSL 变量（`web/src/index.css`），**严禁**引入 `oklch()`、`color-mix()`、CSS `@starting-style` 等 Chrome 111+ 特性。
   - Vite 构建目标锁定 `chrome109`；禁止使用 `Array.prototype.toSorted`（Chrome 110+）以及依赖 HTTPS 安全上下文的 `crypto.randomUUID()`。
2. **数据持久化隔离**：
   - 所有运行时持久化文件（SQLite 数据库 `classplay.db`、`config.json` 等）必须写入配置的单一数据根目录（`--data-dir` / `CLASSPLAY_DATA_DIR`，默认 EXE 同级 `data/`），不得写入其他路径。
3. **新增小游戏标准流程**：
   - 后端：在 `internal/games/<game-id>/` 实现 `platform.GameModule`（单人实现成绩校验或多人实现 `MatchEngine`），并在 `internal/games/register.go` 注册一行。
   - 前端：在 `web/src/games/<game-id>/` 实现游戏界面，并在 `web/src/games/registry.ts` 注册 `GameManifest`（使用 `React.lazy` 懒加载）。大厅菜单、匹配流程与排行榜会自动接入。
