<div align="center">

<img src="src-tauri/icons/icon.png" alt="橦云手帐图标" width="80" height="80" />

# 橦云手帐

**把要做的事安排好，把走过的日子留下来。**

一款本地优先的桌面手帐，将待办、日记、专注与回顾放在同一个温暖的窗口里。

**本地优先 · 无需账号 · 数据默认只存在你的电脑上**

**简体中文** · [English](README.en.md)

[下载最新版](https://github.com/dangzhuotong/tongyun-planner/releases/latest) · [功能详单](docs/FEATURES.md) · [反馈问题](https://github.com/dangzhuotong/tongyun-planner/issues)

[![Release](https://img.shields.io/github/v/release/dangzhuotong/tongyun-planner?style=flat-square&color=4D7C5D)](https://github.com/dangzhuotong/tongyun-planner/releases/latest) [![License: MIT](https://img.shields.io/badge/License-MIT-8B6E3C?style=flat-square)](LICENSE)

Windows · macOS · Linux

<img src="screenshots/dashboard.png" alt="橦云手帐首页：今日回顾、习惯、灵感与待办" width="960" />

<sub>纸张的质感，桌面的便利。截图来自已发布的 v1.2.8，使用内置示例数据。</sub>

</div>

## 给一天留出秩序，也留一点空白

早上，安排今天最重要的事；工作时，开启一轮专注；有灵感就记张便签；晚上，写几句日记，再回头看看今天的收获。

橦云手帐围绕这条日常路径设计。无需注册账号，下载安装后即可在本机使用；云同步和 AI 可以按需开启。

### 规划 · 看清下一步

在四象限里分清轻重缓急，在列表和日历里安排时间。四象限和清单默认只显示「今天要做」（今天、逾期和没设日期的任务），也可以切到「仅今日到期」「全部日期」；「工作 / 生活 / 学习」快捷标签能和日期组合筛选。子任务、标签、重复规则和到期提醒，帮你把想做的事变成可以推进的步骤。

### 记录 · 接住当下的想法

用便签收下转瞬即逝的灵感，在日记里记录正文、心情和图片。日期翻页、和纸胶带、印章与每日问答，让书写多一点仪式感。

### 专注 · 一次做好一件事

把任务交给番茄钟，选一段白噪音，或进入只呈现当前任务的心流模式。桌面挂件陪你计时，微休息提醒你适时停一停。

### 回顾 · 看见积累的分量

用专注热力图了解自己的节奏，在时光长廊翻看日记、已完成任务与专注记录。一天的收获，也可以成为日落关机仪式的起点。

## 窗口里的手帐

| 四象限规划 | 随手便签 |
|:---:|:---:|
| [![四象限看板](screenshots/matrix-view.png)](screenshots/matrix-view.png) | [![便签墙](screenshots/sticky-notes.png)](screenshots/sticky-notes.png) |
| **日历日程** | **专注统计** |
| [![日历日程](screenshots/calendar-view.png)](screenshots/calendar-view.png) | [![专注统计](screenshots/analytics.png)](screenshots/analytics.png) |

还有便签墙、倒数日、资讯订阅与稍后读，以及主题、字体、深色模式和日落暖色。[查看完整功能 →](docs/FEATURES.md)

## 本地优先，连接由你选择

| 你关心的事 | 橦云手帐的做法 |
|:---|:---|
| 不想注册账号 | 核心手帐功能可在本机离线使用，无需产品账号。 |
| 想在几台设备间使用 | 可选连接自己的 WebDAV，内置坚果云预设；真实冲突会保留两端副本供你选择。 |
| 想保留自己的备份 | 支持 JSON 导入导出和桌面端每日快照；搬迁图片时需另行保留附件目录。 |
| 想让 AI 帮一点忙 | 接入自己的模型服务，用于整理任务、日记暖评、建议与报告；调用时相关文本会发送给所选服务。 |

AI 密钥默认不同步，导出快照不含密钥。主动开启密钥同步并设置口令后，密钥才会加密上传至你的 WebDAV。同步范围和本机存储边界见[功能详单](docs/FEATURES.md)与[安全说明](SECURITY.md)。

## 内置插件宿主与 AI / MCP 本机接入

### 插件：按需开关，停用也不丢数据

插件随应用一起打包，在 **设置 → 插件** 里逐个启用或停用，不能从外部导入 zip 或脚本。公开版目前内置「朝花夕拾」（热榜、RSS 与稍后读），默认启用；不需要时关掉，侧栏入口会隐藏，已有收藏仍留在本机。

插件可以声明自己要读写的本机键，以及要不要把内容「存成任务」「写入日记」。需要读取本机其他程序时，插件只能声明 `127.0.0.1` 或 `localhost` 上的只读 GET 前缀：桌面端只按这些前缀请求，不跟随重定向，不走代理，也不接受任意网址。这类会话令牌只保存在本机应用数据目录，停用插件时会清掉。公开安装包里没有额外插件使用这项能力。

需要说明的是，插件和主程序在同一个进程里，这些限制约束的是宿主交给插件的接口，并不是安全沙箱。

### AI 助手接入：默认关闭，按客户端授权

桌面版提供只监听本机 `127.0.0.1` 的接口，默认关闭。在 **设置 → Agent** 为某个客户端创建授权，并勾选它能做的操作：查询任务、便签、日记，或逐条新建任务、便签、日记。同一个接口也能通过仓库里的 MCP 脚本接给支持 MCP 的 AI 客户端，工具列表只显示该令牌有权执行的操作。

删除、批量修改、读取设置和访问附件都没有开放。每次操作会记在本机的操作记录里，不记录令牌和正文；授权可以随时在设置页撤销。手帐需要保持运行，接口才可用。具体用法见[本机 Agent API 与 MCP](docs/AGENT_API.md)。

## 开始使用

在 [GitHub Releases](https://github.com/dangzhuotong/tongyun-planner/releases/latest) 选择对应系统的安装包：

当前版本 v1.2.8：

| 系统 | 安装包 |
|:---|:---|
| Windows | [TongyunPlanner_1.2.8_x64-setup.exe](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_x64-setup.exe)（推荐），或 [TongyunPlanner_1.2.8_x64_en-US.msi](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_x64_en-US.msi) |
| macOS | [TongyunPlanner_1.2.8_universal.dmg](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_universal.dmg)，支持 Apple Silicon 与 Intel |
| Linux | [TongyunPlanner_1.2.8_amd64.AppImage](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_amd64.AppImage) 或 [TongyunPlanner_1.2.8_amd64.deb](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_amd64.deb) |

之后的新版本以 [最新 Release](https://github.com/dangzhuotong/tongyun-planner/releases/latest) 为准。

首次打开后，可在 **设置 → 系统与语言** 切换中文或 English，并检查更新。

安装包尚未做操作系统代码签名与 Apple 公证，首次安装可能出现系统提示。安装、旧版升级和备份迁移说明见[安装指南](docs/INSTALLATION.md)。

<details>
<summary><strong>从源码构建</strong></summary>

技术栈：Tauri 2 · React 19 · TypeScript · Rust · SQLite。

建议使用 Node.js 22.12+。Rust 版本写在仓库根目录的 `rust-toolchain.toml` 里，rustup 进入仓库后会自动选用，并需要对应系统的原生构建依赖。

```bash
git clone https://github.com/dangzhuotong/tongyun-planner.git
cd tongyun-planner
npm ci
npm run tauri build
```

本机受管工作区的服务启停遵循 `AGENTS.md`，使用已登记的 `tongyun-dev` 管理入口。

开发流程见[贡献指南](CONTRIBUTING.md)，实现细节见[架构说明](ARCHITECTURE.md)。

</details>

## 一起把它打磨得更好

橦云手帐是一个由个人维护、借助 AI 开发的开源项目。欢迎带着具体场景提建议，也欢迎提交修复。

[报告问题](https://github.com/dangzhuotong/tongyun-planner/issues) · [参与贡献](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [常见问题](FAQ.md)

以 [MIT License](LICENSE) 开源。
