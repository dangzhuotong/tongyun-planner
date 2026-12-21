<div align="center">

<img src="src-tauri/icons/icon.png" alt="TongYun Planner icon" width="80" height="80" />

# TongYun Planner

**Make room for what matters. Keep a record of the days.**

A local-first desktop journal for planning, writing, focusing, and looking back.

**Local-first · No account · Your data stays on your computer by default**

[简体中文](README.md) · **English**

[Download](https://github.com/dangzhuotong/tongyun-planner/releases/latest) · [Features](docs/FEATURES.md) · [Report an issue](https://github.com/dangzhuotong/tongyun-planner/issues)

[![Release](https://img.shields.io/github/v/release/dangzhuotong/tongyun-planner?style=flat-square&color=4D7C5D)](https://github.com/dangzhuotong/tongyun-planner/releases/latest) [![License: MIT](https://img.shields.io/badge/License-MIT-8B6E3C?style=flat-square)](LICENSE)

Windows · macOS · Linux

<img src="screenshots/en/dashboard.png" alt="TongYun Planner home in English: daily review, habits, inspiration, and tasks" width="960" />

<sub>The feel of paper, with the convenience of a desktop app. Screenshots are illustrative; your installed version may differ.</sub>

</div>

## A little structure. A little space to breathe.

Start the morning with a few priorities. Settle into a focus session. Catch an idea on a sticky note. End the day with a journal entry and a look at what you have done.

TongYun Planner brings that routine into one app. Install it and use the core features locally, without an account. Add cloud sync or AI when you want them.

### Plan · Know your next step

Sort priorities in an Eisenhower matrix, then arrange tasks in a list or calendar. The matrix and list open on “Today’s work” (tasks due today, overdue, or undated); switch to “Due today” or “All dates” when you need to, and combine the date range with the Work / Life / Learning quick tags. Subtasks, tags, recurring schedules, and due reminders help turn intentions into manageable steps.

### Write · Catch the moment

Save passing ideas on sticky notes, or write a journal entry with your mood and pictures. Date navigation, washi tape, stamps, and daily prompts add a small ritual to writing.

### Focus · One thing at a time

Start a pomodoro, choose some white noise, or enter a flow view that keeps the current task in front of you. A desktop widget keeps the timer close; micro-break reminders make room for a pause.

### Reflect · See what adds up

Explore your focus patterns with a heatmap. Revisit journal entries, completed tasks, and focus sessions in the memory timeline. A guided shutdown ritual helps you close the working day.

## A journal on your desktop

| Priorities | Sticky notes |
|:---:|:---:|
| [![Eisenhower matrix](screenshots/en/matrix-view.png)](screenshots/en/matrix-view.png) | [![Sticky notes](screenshots/en/sticky-notes.png)](screenshots/en/sticky-notes.png) |
| **Calendar** | **Focus statistics** |
| [![Calendar](screenshots/en/calendar-view.png)](screenshots/en/calendar-view.png) | [![Focus statistics](screenshots/en/analytics.png)](screenshots/en/analytics.png) |

Also included: sticky notes, countdowns, news and RSS reading, bookmarks, themes, fonts, dark mode, and a warm evening theme. [Explore the feature list →](docs/FEATURES.md)

## Local first. Connect on your terms.

| What you need | How it works |
|:---|:---|
| Use it without signing up | Core journal and planning features work locally and offline. No product account is required. |
| Work across devices | Connect your own WebDAV server, with a Nutstore preset available. When content conflicts, both copies are backed up for you to choose. |
| Keep your own backups | Import or export JSON and use daily desktop snapshots. Local image attachments must be copied separately when moving devices. |
| Get a little help from AI | Connect your model service for task organization, journal comments, suggestions, and reports. Relevant text is sent to that service when you use AI. |

API keys are excluded from sync by default and omitted from export snapshots. If you explicitly enable secret sync and set a passphrase, keys are encrypted before upload to your WebDAV. See the [feature list](docs/FEATURES.md) and [security notes](SECURITY.md) for storage and sync boundaries.

## Built-in plugin host and local AI / MCP access

### Plugins: switch them on or off without losing data

Plugins ship inside the app. Turn each one on or off under **Settings → Plugins**; there is no way to import a zip or a script from outside. The public build currently includes one plugin, 朝花夕拾 (trending lists, RSS, and read-later), enabled by default. Turn it off and its sidebar entry is hidden, while your saved items stay on this computer.

A plugin declares which local keys it may read or write, and whether it may save items as tasks or into your journal. If it needs to read from another program on your computer, it can only declare read-only GET prefixes on `127.0.0.1` or `localhost`. The desktop app requests only those prefixes: it does not follow redirects, does not use a proxy, and does not accept arbitrary URLs. Any session token for this stays in the app’s local data folder and is cleared when the plugin is disabled. The public installers include no extra plugin that uses this.

One caveat: plugins run in the same process as the app. These limits apply to the interfaces the host hands to a plugin; they are not a security sandbox.

### AI assistant access: off by default, granted per client

The desktop app has a local interface that listens only on `127.0.0.1`, and it is off by default. Under **Settings → Agent**, create a grant for a client and choose what it may do: look up tasks, notes, and journal entries, or create them one at a time. The same interface can be connected to MCP-capable AI clients through the MCP script in this repository; the tool list shows only the operations that token is allowed to run.

Deleting, bulk edits, reading settings, and accessing attachments are not available. Each call is written to an operation log on this computer, without the token or the content, and you can revoke a grant from Settings at any time. The app must be running for the interface to work. See [Local Agent API and MCP](docs/AGENT_API.md) for details.

## Get started

Choose an installer from [GitHub Releases](https://github.com/dangzhuotong/tongyun-planner/releases/latest):

Current version: v1.2.8.

| Platform | Package |
|:---|:---|
| Windows | [TongyunPlanner_1.2.8_x64-setup.exe](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_x64-setup.exe) (recommended) or [TongyunPlanner_1.2.8_x64_en-US.msi](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_x64_en-US.msi) |
| macOS | [TongyunPlanner_1.2.8_universal.dmg](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_universal.dmg) for Apple Silicon and Intel |
| Linux | [TongyunPlanner_1.2.8_amd64.AppImage](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_amd64.AppImage) or [TongyunPlanner_1.2.8_amd64.deb](https://github.com/dangzhuotong/tongyun-planner/releases/download/v1.2.8/TongyunPlanner_1.2.8_amd64.deb) |

For later versions, see the [latest release](https://github.com/dangzhuotong/tongyun-planner/releases/latest).

Open **Settings → System & Language** to select English or Chinese and check for updates.

Installers do not currently have operating-system code signing or Apple notarization, so your system may show a warning on first launch. See the [installation guide](docs/INSTALLATION.md#english) for installation, upgrades, and backup migration.

<details>
<summary><strong>Build from source</strong></summary>

Built with Tauri 2 · React 19 · TypeScript · Rust · SQLite.

Use Node.js 22.12+. The Rust version is pinned in `rust-toolchain.toml` at the repository root; rustup selects it automatically. You also need the native build dependencies for your operating system.

```bash
git clone https://github.com/dangzhuotong/tongyun-planner.git
cd tongyun-planner
npm ci
npm run tauri build
```

In a managed local workspace, follow `AGENTS.md` and use the registered `tongyun-dev` entry to manage development services.

See [Contributing](CONTRIBUTING.md) for the workflow and [Architecture](ARCHITECTURE.md) for implementation details.

</details>

## Help shape the next page

TongYun Planner is an independently maintained open-source project, built with AI assistance. Bug reports, concrete use cases, and contributions are welcome.

[Report an issue](https://github.com/dangzhuotong/tongyun-planner/issues) · [Contribute](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [FAQ](FAQ.md)

Supporting documentation is currently primarily in Chinese. The app supports Chinese and English.

Released under the [MIT License](LICENSE).
