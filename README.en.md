# SeohoKim Loop

[한국어](README.md) · **English**

[![release](https://img.shields.io/github/v/release/SeohoKim02/seohokim-loop)](https://github.com/SeohoKim02/seohokim-loop/releases/latest) [![windows-app](https://github.com/SeohoKim02/seohokim-loop/actions/workflows/windows-app.yml/badge.svg)](https://github.com/SeohoKim02/seohokim-loop/actions/workflows/windows-app.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Windows desktop app that takes one request and keeps going until it is done: the AIs you already subscribe to **instruct → work → report → review** in a loop, without you in the middle.

It automates what you would otherwise do by hand: get an instruction from a chat, copy it, paste it into a coding tool, then paste the work report back into the chat.

![Setting it up, writing the request, waiting out a usage limit and finishing](docs/images/demo-en.gif)

```
                 ┌──────────── review the report ────────────┐
                 ▼                                           │
you ─ request ─▶ director ─ instruction ─▶ worker ─ work report ─┘
               (Claude / ChatGPT)        (Claude Code / Codex)
```

## What it connects

| Role | Choices | What it does |
| --- | --- | --- |
| Director | **Claude** or **ChatGPT** | Writes the instructions and reviews the reports. It cannot read or change files. |
| Worker | **Claude Code** or **Codex** (1 to 3) | Does the actual work inside the folder you choose (or a new one), and reports. |

Any combination works. For example: ChatGPT directs and Claude Code works, or Claude directs while Claude Code and Codex share the work.

It uses the **sign-in of the plans you already pay for**, not API keys. The official CLIs handle sign-in in your browser; the app never reads or stores passwords or tokens.

## Install

1. Download `SeohoKim-Loop-Setup-x.y.z.exe` from the **[latest release](https://github.com/SeohoKim02/seohokim-loop/releases/latest)** and run it. A **SeohoKim Loop** icon appears on the desktop. The installer is not code-signed, so if Windows warns you, choose **More info → Run anyway**.
   - This one file is all you need; no development tools. To make it yourself, see [Build it yourself](#build-it-yourself).
2. Open the app and press the button of each tool you want to use, in the account bar at the top. **Connected** means it is done.
   - **Install and connect** / **Update**: installs or updates the official CLI, then opens your browser if a sign-in is needed. No Node.js and no terminal.
   - **Sign in**: sign in to your plan in the browser. ChatGPT and Codex share one sign-in.

If the button cannot install it, run this in PowerShell and press **Check again**.

- Claude · Claude Code: `irm https://claude.ai/install.ps1 | iex`
- ChatGPT · Codex (0.179.0 or later): `irm https://chatgpt.com/codex/install.ps1 | iex` or `npm install -g @openai/codex@latest`

## How to use it

1. **Who directs, and who works?** Choose the director, the workers, their models and permissions, and when to stop.
2. **Is there a folder to work in? (optional)** Choose one only to work on existing files. Workers act only inside it. Without one, the work is done in a new folder inside `SeohoKim Loop` in your Documents, which is removed if no file was made. A whole drive or your whole user folder cannot be chosen. You can also choose or change the folder when a run asks you something.
3. **Tell the director what you want.** Describe the task and what "done" means, then press **Start**.

Step 3 stays locked until the accounts it needs are connected and any folder warning is confirmed. Once started, every round shows its instruction, report and verdict.

## Screens

Decide **① who directs and who works, ② a folder to work in (optional), ③ what you want done**, and you can start.

<img src="docs/images/setup-en.png" alt="Setup: director and workers, models, permissions, when to stop, the folder and the request" width="760">

The progress collects the instruction, the report and the verdict of every round.

<img src="docs/images/progress-en.png" alt="Progress: instruction, report and verdict of each round" width="760">

At a usage limit it shows which limit it is, when it resets and when the run continues.

<img src="docs/images/limit-en.png" alt="The 5-hour usage limit was reached; the run continues 1 minute after the reset" width="760">

The screens are examples made with fake CLIs.

## What you can set

| Setting | Details |
| --- | --- |
| Model · effort | Chosen separately for the director and for each worker. The default is low effort, which saves tokens. |
| Worker permission | Claude Code: read only / edit files / edit files + allowed commands. Codex: read only / edit and run commands in the folder (no network). |
| Several workers | Up to 3. The director picks a suitable worker for each step. They share one folder, so one works at a time. |
| When to stop | **When it is done** (safety limit: 30 rounds) or **after N rounds** (earlier if done). |
| Time limit per task | 10 to 60 minutes, or **no limit**. Without a limit the app waits until the task reports or you stop it. |
| At a usage limit | **Continue 1 minute after the reset** (default) or **stop without waiting**. For a limit whose reset time is unknown, choose how often to try again: every **5, 10, 30 or 60 minutes**. |
| Changes while running | Under **Change settings while running** you can change the models, the director, the workers, permissions and the stop condition. They apply from the next step. |
| Language | Korean / English, top right. The instructions and reasons written by the AIs follow it too. |

Your choices are saved on this PC. Requests, reports and folders are not stored in the settings.

## When a usage limit is hit

When a 5-hour or weekly limit is reached, the run does not fail. It **waits and continues**.

- **When the reset time is known**: the run continues from the same step **1 minute after** the reset. This is the same for all four tools and is fixed. The screen shows which limit it is (5-hour or weekly), when it resets and when the run continues.
  - **Claude and Claude Code**: the CLI itself reports the reset times of the 5-hour window and the weekly window, which move as you use it. At a limit the app asks for them once and uses the window that refused. When both are used up, it waits for the later one.
  - **ChatGPT and Codex**: the time in the limit message (`try again at …`) is used. When the message has no time, the Codex CLI is asked for the account's usage windows and the reset of the used-up window is used.
- **When it is not known**: the step is retried at the interval chosen in the settings (5, 10, 30 or 60 minutes; 10 by default). An attempt that still hits the limit uses no tokens.
- Choosing **stop without waiting** in the settings ends the run as soon as a limit is hit.
- While waiting you can press **Try now**, or switch to another tool or model in the settings to continue at once.
- **The app and the PC must stay on.** The PC is kept from sleeping while it waits. After 8 days without a reset, the run stops.
- It never switches to paid API usage.

## How it saves tokens and time

- **Every instruction starts a fresh session**, so the cost of re-reading an ever longer conversation does not pile up.
- The app hands over earlier instructions and reports **in a compact form**, without using an AI to summarise.
- The director has no tools and answers only in a fixed format (JSON), with nothing extra.
- Nobody has to be there to copy and paste.

### Measured side by side

The same task (fix a bug → write a README → record the change, 3 rounds) on the same model (sonnet), run twice each way for real. Averages:

| | Copy and paste by hand | SeohoKim Loop |
| --- | --- | --- |
| Input tokens | about 296,000 | about 110,000 (63% less) |
| Output tokens | about 7,200 | about 4,100 (43% less) |
| API-equivalent cost | $0.47 | $0.12 (74% less) |
| Time the AIs worked | 50 s | 33 s (34% less) |
| Hand-offs by a person | 6 | 0 |

- "By hand" was reproduced with the CLI: one chat and one Claude Code session, both continued throughout. Lowering the effort, or removing every plugin and setting, left its cost nearly the same ($0.46 to $0.48).
- This is one small task, measured with Claude only. Results vary with the task and the model; ChatGPT and Codex were not measured.
- The cost is the equivalent the CLI reports. On a subscription it is not billed; it is how much of your usage limit is spent.

## Safety

- No permission-bypass options (`--dangerously-skip-permissions` and the like). Anything not on the list is refused.
- Instructions that look like deleting, deploying, pushing, paying or sending data out, and any denied permission, are not carried out: the app **asks you first**.
- For a clean-up the director only proposes candidates. The app checks that they are inside the chosen folder, lists them, and moves **only what you tick to the recycle bin**.
- A work report is treated as reference material only. Requests inside it are not followed as instructions.
- `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are never passed to the child processes, and API-key sign-ins are refused.
- You are warned before starting if the project is not a git repository or has uncommitted changes.
- The director receives your request, the reports, the names of changed files and an overview of the chosen folder (names, sizes, dates, git state). The app does not send file contents itself, but a report may quote code.
- The run stops when the same failure repeats. A temporary error such as a dropped connection is retried once.

### Limits to know

- **Codex is limited by its own sandbox, not by a command list.** It can change files and run commands inside the project folder, with the network blocked. If it ran a command that looks risky, you are told before the next step.
- When you allow a command for Claude Code, scripts the agent has edited run under that command too. This is not an OS sandbox.
- Detecting risky instructions is a wording-based aid. The actual blocking is done by each CLI's permissions.
- History is kept in Windows' encrypted storage. On other systems, history is not saved.
- Codex as a worker and waiting for a usage limit were verified with a fake CLI and with the real CLI's option checks. A complete run on a real ChatGPT account has not been done yet.
- The format of the usage windows was confirmed with the output and the protocol of the real CLIs (Claude Code 2.1.356, Codex 0.180.0), not with the answer at the moment of a real limit. If the windows cannot be read, the time in the message is used, and without one the chosen interval.

## Other screens

- **History**: the instructions, reports, verdicts and token use of finished runs.
- **Loop / Connections**: the earlier mode that splits one request into steps using API keys or a local model (Ollama). See the [development log](docs/development-log.md) (Korean).

## Taking part and getting in touch

- Bugs and feature requests: [Issues](https://github.com/SeohoKim02/seohokim-loop/issues)
- Questions, experience reports, collaboration: [Discussions](https://github.com/SeohoKim02/seohokim-loop/discussions)
- Contract work and private collaboration: <seohokim.apps@gmail.com>
- Code: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security problems: privately, as described in [SECURITY.md](SECURITY.md)
- Changes by version: [CHANGELOG.md](CHANGELOG.md)

## License

[MIT](LICENSE). Anyone may use, modify and redistribute it, as long as the copyright notice and the license text stay with it. There is no warranty.

## Build it yourself

Windows and Node.js 24 or later.

```powershell
npm.cmd ci
npm.cmd run dev        # run in development
npm.cmd test           # unit tests (no AI calls)
npm.cmd run test:agent # the screens, driven with a fake CLI
npm.cmd run installer  # creates the installer in artifacts/installer
```

Layout: `src/` (screens and domain rules), `electron/` (running the CLIs, the loop engine, permissions), `tests/` (unit tests), `scripts/` (checks that open the real window).
