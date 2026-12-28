# ClassPlay · 课堂小游厅

面向机房局域网环境的轻量高性能课堂娱乐平台：**Go 单文件 Windows 10 EXE + 内嵌前端 + 独立数据目录 + Chrome 109 严格兼容 + 原生 shadcn/ui**。

## 核心亮点

- **零安装单文件分发**：前端构建产物通过 Go `embed.FS` 内嵌进单个 `classplay-windows-amd64.exe`，老师在 Win10 主机直接双击运行，终端自动打印局域网 IP 地址，纯内网断外网环境下也可秒开。
- **Chrome 109 严格兼容**：学生端锁定 Vite `chrome109` 编译目标，UI 严格采用官方 [shadcn/ui](https://ui.shadcn.com/) 原生组件（Radix UI + Tailwind CSS v3.4 + HSL 主题变量，彻底规避 Chrome 111+ 才支持的 `oklch()` / `color-mix()`），并针对纯 HTTP 局域网非安全上下文做了剪贴板与会话兼容。
- **数据独立根目录持久化**：所有运行时数据（纯 Go 无 CGO 的 SQLite 数据库 `classplay.db` 及自动生成的 `config.json`）均严格保存在程序同级 `data/` 目录（可通过 `--data-dir` 或环境变量 `CLASSPLAY_DATA_DIR` 指定）。备份、迁移或清档只需拷贝/删除该目录。
- **三合一课堂联机匹配引擎**：
  - **一键快速匹配**：点击即进入对应游戏的自动队列，双人棋类凑齐 2 人秒开，飞行棋凑齐 2~4 人自动组房。
  - **4 位数字口令房**：建房生成简短 4 位数字口令，同桌喊一声数字即可直达房间，免复制长链接。
  - **公开大厅 + 观战 + 断线重连**：实时显示班内所有公开房间，支持围观精彩对局；误按 F5 刷新自动重连回原座位。
- **内置 9 款小游戏（全员 16:9 免滚动适配 + 回合强提醒 + 离线提示音）**：
  - **单人冲榜**：`2048`、`反应力测试`（5 轮平均/最佳毫秒 + 防抢跑 + 空格极速测速）
  - **多人竞技 / 物理 / 派对**：
    - `台球厅 · 斯诺克`（2D 确定性物理引擎、高/低/左右加塞、瞄准折射预测线、60fps 回放，支持 6 红球快赛 / 15 红球标准斯诺克 / 中式黑八 + AI 陪练）
    - `你画我猜`（2~8 人实时画板抢答、内置生活与计算机趣味词库、60 秒倒计时与渐进提示）
    - `UNO 欢乐纸牌`（2~4 人 + AI 补位、完整 108 张牌、+2/+4 叠加传炸弹、万能变色）
    - `五子棋`（15×15、悔棋、五连高亮、支持 AI）
    - `中国象棋`（传统楚河汉界、蹩马腿/塞象眼/隔山打牛/老将照面、将死与困毙判定、视角自动翻转与 AI 陪玩）
    - `飞行棋`（2~4 人 + AI 补位、动态点阵骰子、方向飞机逐格跳跃/同色跳飞/撞击爆炸动画）
    - `围棋`（默认 9×9 课堂快棋，可选 13×13 / 19×19、提子、禁着点、打劫禁全同、双停中国规则自动数子）
- **教师控场后台（初次启用设密登录）**：
  - 访问网页右上角「教师后台」或 `/admin`，**首次访问时设置唯一管理员账号与密码**（PBKDF2-SHA256 加盐哈希落库至 `data/classplay.db`）。
  - 支持**一键暂停锁定课堂活动**、**全班实时广播公告**、**小游戏独立动态开关**、**全量房间监控（含私密口令房）与一键清场**、以及**单条异常成绩删除 / 分游戏或全量清空排行榜**。

---

## 机房使用指南（Windows 10）

1. 前往 GitHub 仓库的 **Actions**（或 **Releases**）下载最新编译的 `classplay-windows-amd64.exe`。
2. 在机房教师机（Win10 64 位）上双击运行 `classplay-windows-amd64.exe`（首次运行若弹出 Windows 防火墙提示，请勾选允许内网访问）。
3. 终端会显示类似如下信息：
   ```text
   ==============================================================
     ClassPlay · 课堂小游厅  (v1.2.0)
   ==============================================================
     已加载小游戏 (9): 台球厅 · 斯诺克 / 你画我猜 / UNO 欢乐纸牌 / 五子棋 / 中国象棋 / 飞行棋 / 围棋 / 2048 / 反应力测试
     数据根目录      : D:\ClassPlay\data
     学生内网地址 ★ : http://192.168.1.100:8080  (以太网)
   ==============================================================
   ```
4. 将内网地址发给学生，学生在 **Chrome 109+** 浏览器打开即可输入昵称开玩。

### 常用启动参数与持久化配置

```bash
# 指定端口与独立数据根目录
classplay-windows-amd64.exe --port 9090 --data-dir D:\ClassPlayData --title "高一信息课游厅"
```

首次启动会在数据根目录自动生成 `config.json`，教师可直接编辑该文件定制标题、端口、禁用指定游戏或关闭观战：

```json
{
  "host": "0.0.0.0",
  "port": 8080,
  "title": "ClassPlay · 课堂小游厅",
  "disabledGames": [],
  "allowSpectators": true,
  "maxRooms": 120
}
```

---

## GitHub Actions 自动打包 Windows EXE

- **推送版本标签（自动发布 Release）**：
  ```bash
  git tag v1.0.0
  git push origin v1.0.0
  ```
  `.github/workflows/release.yml` 会自动编译前端、跑全量测试、交叉编译 `classplay-windows-amd64.exe` 与 `SHA256SUMS.txt` 并发布到 GitHub Releases。
- **手动触发构建**：在 GitHub 仓库 `Actions -> Build & Release Windows EXE -> Run workflow` 即可随时产出并下载最新 `.exe` 构建产物。

---

## 容器化与本地开发

### 容器化运行（推荐）

```bash
# 启动容器服务（数据持久化挂载到宿主机 ./data 目录）
make docker-up

# 停止服务
make docker-down
```

### 本地源码构建

```bash
# 1. 安装前端依赖
make web-install

# 2. 运行后端单测/集成测试与前端类型检查
make test

# 3. 编译本机可执行文件（内嵌前端）
make build

# 4. 交叉编译 Windows 10 x64 单文件 EXE
make build-win
```

---

## 如何持续扩展新小游戏

项目采用 **“平台底座 + 插件注册”** 架构，新增一款小游戏互不干扰，只需两步：

1. **后端（Go）**：
   - 在 `internal/games/<your-game>/` 实现 `platform.GameModule` 接口（单人实现 `ValidateSoloScore`，多人实现 `platform.MatchEngine` 状态机）。
   - 在 `internal/games/register.go` 的 `RegisterAll` 中添加一行注册。
2. **前端（React + 原生 shadcn/ui）**：
   - 在 `web/src/games/<your-game>/index.tsx` 实现游戏界面组件。
   - 在 `web/src/games/registry.ts` 中使用 `React.lazy` 注册图标与组件入口。

完成后，大厅菜单卡片、搜索筛选、快速匹配、4 位口令房间、观战与班级排行榜都会自动接管该游戏。
