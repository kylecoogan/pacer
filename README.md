# <img src="assets/28-Quarter-60.png" width="36" alt=""> Pacer

**Give your coding agents a weekly budget they can check before starting more work.**

Pacer is a local desktop app that puts Codex, Claude and Gemini usage on one dashboard. Set a schedule for each workday and see how much you can use before the next reset. Linked agents can check the same plan from the command line and receive warnings while you work.

[Run on Windows](#start-on-windows) · [Connect an agent](#let-agents-check-first) · [Pair a phone](#check-from-your-phone) · [Build and test](docs/development.md)

![Pacer dashboard with weekly pace lines, today's budgets and the remaining limits for Codex, Claude and Gemini](docs/images/dashboard.png)

*Example readings. Codex has 40% of the week left, but only 18% of today's budget. An agent about to start three workers can check both.*

## Let agents check first

In **Local agents**, choose which agents to link, save and start a new session. Linking is optional. Pacer installs a local command and adds a short instruction to the selected profiles asking agents to run `pacer plan --json` before a big task or a new batch of workers.

In the example above, Codex has used 60% of the week and the plan calls for 50%. The same request for three workers gets two different recommendations. These are the last lines of the human-readable CLI output, with example numbers.

```console
> pacer plan --provider Codex --workers 3
ASK · Codex — usage is ahead of plan. Offer the user the options and let them decide. Keep agreed work going meanwhile. Suggested: Slow down. Reason: usage is 10 points ahead of plan and the reset is 3 days away.
Options for the user:
1. Do more now — Run up to 3 agents at once (your maximum). You are already 10 points ahead of plan, so later days get less.
2. Keep the pace — Carry on with up to 3 agents at once. At this week’s average pace, the week runs out around Sun 12:00 PM, 8 h before the reset (estimate).
3. Slow down (suggested) — One agent at a time, in smaller steps. The work takes longer and more is left for the rest of the week.
4. Use Gemini for this work — Gemini is in your allowed list and has 72% of its week left. It starts only with your yes.
The pace assumes the user’s usual hours. Time away or extra time today can make another option fit better.

> pacer plan --provider Codex --workers 3 --mode autonomous
SLOW · Codex — usage is ahead of plan. Use one worker at a time and recheck after this step. Up to 1 new worker.
Suggestion · Run one agent at a time and check again after this step. Reason: usage is 10 points ahead of plan.
```

**When you're there**, the agent offers you three or four options that fit the numbers, including doing more when there is room, and you choose. An earlier choice is a starting point, not a rule. Tell the agent when your day is different, for example when you are away this afternoon, because the plan assumes your usual hours. **When you've authorized unattended work**, there is nobody to ask: the agent gets the facts and a suggestion based on your preferences, and decides. Choose a weekly reserve, the number of new workers and which providers it can suggest. Use `--locked` to keep a particular provider.

**Optional warnings** use hooks. On each prompt, Codex and Claude Code check for a choice: usage ahead of plan, a low or spent budget, or usage that the next reset would throw away. Each session gets the options once, and again after a real change. Antigravity checks at session start. Copilot CLI uses the instruction alone. [Set up and review agent access](docs/getting-started.md#optional-local-agents).

![Local agents settings with linked agents, unattended preferences and a suggestion to run one agent at a time](docs/images/agents.png)

**Pacer remembers what you decide.** When you tell an agent how to use your limits, it saves your decision on this computer with what it covers and when it ends. Every linked agent then sees it in `pacer plan`, in every project, and suggests it again instead of asking from the start. Your teammates never see it, and it never replaces your yes to another provider or a charge. [How saved decisions work](docs/getting-started.md#saved-decisions).

Pacer gives advice. An agent can ignore it. Pacer cannot throttle work, start agents, switch accounts, buy usage or redeem resets. A reading counts for 15 minutes. When there is no current one, `pacer plan` asks the running app to read usage again and waits up to 20 seconds. If that fails, it returns the last known numbers, marked as old and with their age, and the agent keeps new work small. An agent asks you for something only when a provider's own sign-in has expired.

## Plan your week

- **Set your hours.** Spread usage evenly, pick a workweek or set custom hours and daily shares. Give a busy Thursday more of the week and leave the weekend free.
- **Read the graph.** Solid lines show usage since each provider's own reset. Dashed lines show the plan. Switch to **Days** to compare actual usage with each day's budget.
- **See each reset.** Each five-hour, weekly and Fable limit has its own deadline and countdown. Pacer also shows banked resets when reported.
- **Adjust after a refill.** If Pacer detects that Claude restored the full week with two equal workdays left, it budgets half for each day. [How early refills work](docs/getting-started.md#if-claude-refills-before-the-weekly-reset).

Your schedule changes the plan. Your provider still sets the limits.

## Start on Windows

You need 64-bit Windows 11, a supported account and at least one of these official tools, signed in:

| Provider | Tool | Notes |
| --- | --- | --- |
| Codex | [Codex CLI](https://developers.openai.com/codex/cli/) | The Codex desktop app also works on Windows |
| Claude | [Claude Code](https://code.claude.com/docs/en/quickstart) | Pacer reads its `/usage` screen |
| Gemini | [Google Antigravity CLI](https://antigravity.google/docs/getting-started/?tab=cli) 1.5.22 or later | Experimental. Use Google sign-in. An API key has no weekly limit to read |

To run from source, install [Node.js 24.19.0](https://nodejs.org/en/download/archive/v24.19.0) x64 and open a terminal in the repository folder. Quit any installed copy of Pacer and its two tray collectors first.

```powershell
npm ci
npm start
```

On first launch, choose your providers and a pace. Shortcuts and agent links are optional. [Getting started](docs/getting-started.md) covers each step. To try the tests without using your sign-ins, replace `npm start` with `npm test`.

If you [build an installer](docs/development.md#package-for-windows), run `Pacer-Preview-v<version>-Setup.exe` and open **Pacer Preview** from the Start menu. The installer is unsigned, so Windows may warn you. It installs for your account only and refuses to replace an existing copy.

## Platform support

| Platform | Status |
| --- | --- |
| Windows x64 | Main platform. Automated tests and the installer check run here |
| macOS, Apple silicon and Intel | Experimental. The archives are unsigned, not notarized and have not been tested on a Mac. macOS may refuse to open them |
| iPhone, iPad and other phones | Browser view of a computer running Pacer. No app to install |
| Linux | Not supported |

## Check from your phone

Keep a phone or tablet beside your keyboard, put the dashboard on a second monitor or switch to the compact desktop strip. The phone view connects directly to your computer.

<img src="docs/images/phone.png" width="300" alt="Phone view with weekly pace and every reported limit">

1. Open **Mobile view** from the phone icon on the dashboard.
2. Choose a connection. Tailscale works away from home. Same Wi-Fi is unencrypted, so use it only on a network you trust.
3. Scan the QR code with your phone. Each code works once, for ten minutes.

Keep the computer awake with Pacer running. A new phone can only view. You can allow a specific phone to change settings, then revoke that at any time. [Mobile view](docs/mobile.md) covers the Home Screen, lost phones and connection problems.

## Privacy and permissions

Pacer has no account or analytics, and by default it sends your usage to no one. Your provider tools contact their own services to report usage. Team mode is optional and off until you turn it on. While it is on, Pacer sends data to your team's server, as the table shows.

| What | How Pacer handles it |
| --- | --- |
| Provider sign-in | Stays in the official tools. Pacer never asks for a password or API key |
| Usage history and settings | Stored on your computer, and sent nowhere unless you turn on team mode or phone access. On Windows they are inside the Pacer folder, so never share a copy that has been run |
| Prompts | Usage checks send no model prompts. The agent hook ignores the prompt text it receives and does not store it |
| Agent files | Pacer adds a marked instruction block to each selected profile. If you enable warnings, it backs up existing hook configurations in `.pacer/backups` before changing them. Those copies can contain other settings. Keep them private. Unlinking removes Pacer's additions and unused backups |
| Agent report | Budgets, readings and preferences in `.pacer` in your home folder. An agent that reads the report may send it to its model provider. When an agent needs a new reading, its command leaves a short request there, or in your temporary folder, with only provider names and a time |
| Check history | The last 60 changes in each provider's checks: times, states and reason codes, without usage numbers or account details. Stored on your computer in `reading-attempts.local.json` with the other settings |
| Team mode | Off by default. While it is on, Pacer sends your usage, the last 8 days of daily history and your agent preferences to your team's server about once a minute. Every team member can read them, and so can the team's admin. Turning it off stops the sending. Your last snapshot stays on the server until the admin removes you |
| Claude Desktop | On Windows, Pacer can [read eligible Duet credits](docs/getting-started.md#claude-duet-credits-on-windows) from the open Usage screen |
| Phone access | Off until you start sharing. Paired phones receive usage and pace, not sign-ins or prompts |

To remove an installed Windows copy, turn off agent access and team mode and save, quit Pacer and its two collector icons in the notification area, then delete `%LOCALAPPDATA%\Programs\Pacer Preview` and its Start menu shortcut. This also deletes your history. The `.pacer` folder in your home folder stays, with the last agent report and, if you used team mode, your encrypted member token and the last team data. Delete it too if you no longer use Pacer. There is no uninstaller.

See [Security](SECURITY.md) for how to report a problem.

## Build and test

```powershell
npm test               # build the app and run the Node tests
npm run test:desktop   # check the dashboard, setup and settings
npm run test:mobile    # check the phone view
npm run package:win    # build and verify the Windows installer
```

[Development](docs/development.md) has the folder map, every command and the macOS steps. Read [Contributing](CONTRIBUTING.md) before you propose a change.

## License

Copyright © 2026 kylecoogan. Pacer is free software licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`). You can use, modify and redistribute it. If you distribute a modified version, keep it under GPLv3 and provide the corresponding source as the license requires. Pacer comes with no warranty.

Third-party components retain their own licenses. See [sharing a build](docs/development.md#before-you-share-a-build) for the bundled notices and source requirements.

Pacer is an independent project. OpenAI, Anthropic, Google, GitHub and Tailscale do not endorse it, and their names belong to their owners.
