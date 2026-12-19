# Pacer Preview

Pacer shows how much AI usage you have left, when each limit resets and how your usage compares with the pace you choose. The desktop dashboard, compact strip and optional agent command share your settings. Share the original installer or archive. A running copy contains private data.

## Start on Windows or macOS

- **Windows x64** · Run the setup executable and open Pacer Preview from the Start menu. It installs only for your account and refuses to overwrite an existing preview or shortcut. The download includes the Pacer collectors and their runtime.
- **Mac** · Choose the Apple silicon or Intel ZIP. Extract it in Finder and drag Pacer Preview into Applications before opening it or connecting agents. This preview is unsigned and has not been notarized. macOS may prevent it from opening.

Both platforms need a supported account and the provider’s own signed-in tools. Use the linked setup guides inside Pacer. Sign in there, never in Pacer. On Windows the two bundled collectors run in the notification area and may be paused or quit there. The Mac version uses the installed command-line tools directly.

## First launch

1. Choose Codex, Claude Code, Gemini, or any combination. Verified connections can be selected automatically. Use Connect to check a new account. For Gemini, use Google Antigravity CLI 1.5.22 or later with Google sign-in. An API key does not provide the weekly account budget.
2. Keep **Even all week** for a smooth line between resets. Choose **Waking hours** for 7 AM to 11 PM every day, **Weekdays only** for full weekdays, or **Weekday work hours** for 9 AM to 5 PM on weekdays. Use **Change hours** to adjust either timed preset. **Custom schedule** lets you choose hours, time zone and daily shares. You can also choose **Skip optional setup** after selecting providers. The default uses your local time zone and an even week.
3. Set either shortcut or skip both. **Hold to peek** shows the dashboard while you hold the keys. **Press to toggle** opens it until you press the shortcut again. Try each shortcut before you continue.
4. Optionally select local agents. Only the profiles you choose can be updated by setup. If supported, choose whether to include pace warnings. You can skip this and decide later.
5. Review your settings, select any answer to change it and open the dashboard. **Preview onboarding** replays these questions with simulated connections. It discards changes and leaves your real settings intact.

Use **Settings** on the dashboard to edit your choices later. Escape returns to the strip. Use the strip’s dashboard button to return to fullscreen.

## Set a shortcut

In **Settings → Shortcuts**, select **Record shortcut** or the key already shown. Hold Ctrl or Alt (Control, Command or Option on Mac), press a letter, number, Space, backslash or bracket, then release. You can also press a function key like F8 on its own. Pacer leaves common commands such as Ctrl+P available to other apps. If you see an explanation, try another combination straight away. Escape cancels recording.

If a key never appears or another app opens, select **Choose keys**. Pick the main key, select any keys to hold with it, then choose **Check**. While you edit, **Test shortcuts** shows how your choices work inside Pacer. Select **Save changes** to use them across your desktop. To remove one, use the × beside it and save.

You can use `\`, `[` or `]` alone. Doing so keeps you from typing that character in other apps while Pacer is running. Choose the combination with Ctrl+Alt to keep typing the character. You can also choose these keys from an approved phone. Confirm availability with your computer by saving. Pacer keeps the previous settings if it can’t register a shortcut.

Before returning to a build older than 1.24.0-preview.3, clear any shortcut that uses a backslash or bracket and save. Older builds can mistake an unfamiliar shortcut for incomplete setup.

## Read the dashboard

Start with **Weekly pace**. Solid lines and dots show how much of each weekly limit you’ve used since its own reset. The dashed line is a guide. Select its name to change it. Your choice affects estimates and optional agent advice. Your subscription limits stay the same and usage outside the schedule still counts.

**Usage limits** shows the percentage left in each reported five-hour, weekly and Fable weekly limit. When three providers report five or more limits, horizontal bars replace the dials. Select any limit for details. **Today’s pace** compares your usage with a daily estimate.

Each dial or bar shows its own reset date, local time and countdown. Five-hour, weekly and Fable balances can reset separately. Open a banked reset entry for coverage and date rules. A missing count does not mean zero. Pacer never buys or redeems resets. A gap in the chart means no reading. An old week stays historical until a new reading arrives.

### If Claude refills before the weekly reset

Claude can [restore usage without moving the weekly reset](https://support.claude.com/en/articles/17007452-what-is-a-limit-reset). Pacer restarts the dashed pace guide from the first reading that shows the refill. Select Claude’s weekly limit on the computer or phone to see when Pacer first saw it and how much remained. The provider’s reset time stays on the limit.

A full refill with two equal workdays left gives you half the weekly limit for the first day. A Fable refill restores only the Fable portion of shared usage. If 30% is still used, Pacer spreads the remaining 70% across those two days. A shorter day or a different daily weight changes the split. Earlier readings stay on the graph. Spending before the refill no longer counts against the new daily budget.

Pacer looks for the weekly counter returning to zero, or a drop in shared usage together with a Fable counter returning to zero in the same readings. It ignores one-point fluctuations for refill detection. A five-hour refresh alone does not change the weekly plan. If Pacer misses the refill or sees conflicting readings, it may lack enough evidence to restart the guide. Today’s budget can then be unavailable until a new baseline is known.

### Claude Duet credits on Windows

If you have the [November offer](https://support.claude.com/en/articles/18518702-claude-duet-promotional-credit-november-offer), open **Settings → Usage** in the signed-in Microsoft Store edition of Claude Desktop. While Claude is selected, Pacer reads the English **Claude Duet credit** group from that screen using Windows accessibility. It never needs your account credentials or a typed balance. Check that Claude Desktop is on the account or Team you want to follow. It can differ from your Claude Code account.

Pacer shows dollars remaining, based on the displayed credit and amount used. It keeps the last observation in local preview data. Closing that screen or leaving it unchanged for more than 15 minutes can make the reading stale. Return to Usage to check the latest value. The credit expires weekly and Pacer waits for an updated balance after a reset. No amount is inferred from your plan, usage credits or a guessed refill. The offer ends January 8, 2027 at 11:59 PM Pacific. Select the Claude details for coverage and exceptions.

## On your phone

Open **Mobile view** using the phone icon on the dashboard or the tray menu. Keep Pacer running and the computer awake. Your desktop stays usable.

- **Tailscale only** works away from home with both devices on your private Tailscale network. Tailscale encrypts the connection. The browser may say “Not Secure” because the webpage uses HTTP inside that tunnel. This choice requires no public certificate.
- **Tailscale + HTTPS** also lets the browser verify your computer’s identity. Tailscale handles the certificate automatically. Its public log can permanently list the computer’s Tailscale name. Your dashboard and usage stay private.
- **Same Wi-Fi** works without Tailscale. Use it only on a trusted network. Its HTTP connection is unencrypted.

Choose a connection, show the QR code and scan it with your phone’s camera. Open the link and bookmark the page after it loads. Each code works once for ten minutes. **Can’t scan?** shows the address and a manual code. A separate Home Screen app, a different connection address or cleared browser storage can require another pairing.

**Overview** shows all selected providers under Weekly pace. Choose **Pages** for larger dials and swipe between providers. The reset deadline and time left are beside each limit. Tap the limit for details. Open **Settings** using the sliders in the upper right. You can view detailed charts, **Today’s pace and banked resets**, and the phone theme. Tap **← Settings** from a page to return to this list. Pacer keeps any unsaved Computer settings in memory while you switch pages. Return to **Computer settings** to save, or choose **Discard changes**. Computer display changes take effect immediately.

**Optional computer controls** · Pairing starts read-only. The phone’s refresh button normally gets the latest saved display. To allow changes, open Mobile view on both screens, match the device ID, then select **Allow controls → Allow until revoked** on the computer. This gives that paired browser permission to refresh providers, set the desktop view, edit the schedule and shortcuts, and change agent instructions, preferences and hooks. Anyone who can use that browser can make these changes. Sign in to providers only on the computer. Use **Revoke controls** to keep just the display or **Forget** to end access. Closing the pairing window keeps sharing on. **Stop sharing** pauses access without forgetting devices.

**iPhone** · In **Settings**, open **Add Pacer to your iPhone Home Screen**. Choose the browser displaying the page. Use **Share → Add to Home Screen** and select **Add**. A separate web app can require a new pairing and separate approval. If that happens, use **Pair another device → Can’t scan?** on the computer and enter the new pairing code inside the web app.

**Updates** · Reload an older phone page once when upgrading from 1.23. The updated page checks for a new build after reconnecting and waits for you to leave open dialogs or settings before it reloads.

## Optional local agents

Open **Local agents** directly from the dashboard. There, choose which user profiles should receive guidance. Saving installs a per-user command in the .local/bin folder in your home directory. Pacer can add a marked instruction to Codex, Claude Code, Antigravity and Copilot CLI profiles. When you enable automatic warnings, Pacer also adds user prompt hooks for Codex and Claude Code and a session-start hook for Antigravity. Copilot CLI uses instructions. Start a fresh session after changes. Review the Codex hook with /hooks in Codex. Some hosts restrict hooks or require a separate approval.

The command reads a small local report in the .pacer folder in your home directory. It contains the selected budgets, readings, reset times and preferences. The CLI does not contact providers, store prompts or sign you in. The automatic warning uses only the session’s ID from your prompt’s data. It keeps a one-way code of that ID and the numbers it last mentioned, so each session is told once. An agent that reads it can include this summary in its own context. Uncheck an agent and save to unlink it. Turn agent access off and save to remove Pacer’s links and command. If team mode is on, the command stays, because team commands use it. The command can also disconnect itself.

```
pacer status
pacer plan --provider Codex --workers 3 --json
pacer plan --provider Claude --model fable --mode autonomous --json
pacer agents status
pacer agents disconnect
```

If the command isn't on your PATH, use & "$HOME\.local\bin\pacer.cmd" in PowerShell or "$HOME/.local/bin/pacer" in Git Bash or on Mac in place of pacer. On Windows, Pacer installs both pacer.cmd and a plain pacer script for Git Bash. If another program already has a file named pacer there, Pacer leaves it alone and installs only pacer.cmd. In that case, use "$HOME/.local/bin/pacer.cmd" in Git Bash.

In a conversation, the answer lists three or four options that fit the numbers when there is a real choice, with one suggested and why. Doing more is among them when there is room. The agent should offer them to you again when usage, the reset or your schedule has changed. An earlier choice is only a starting point. The pace assumes your usual hours, so tell the agent when you will be away or have extra time.

A low five-hour or Fable limit is a note, not a stop. Three things are fixed: a limit at 0%, a missing reading, and what you set in Pacer, such as your maximum number of agents. Estimates use the week’s average pace so far, need a day of data and are marked as estimates. During unattended work, preferences control how early to warn, what to keep in reserve, how many agents to suggest per batch and whether to consider another approved provider. Specify --locked to stay with one provider. Advice does not override permissions, run agents or guarantee a batch will fit.

### When a reading is old or missing

1. A successful reading counts for 15 minutes or until its window resets, even if a later check fails. Each limit keeps its own time. An expired sign-in ends it at once, until a newer successful reading.
2. Pacer tries a failed check again 1, 2, 4 and 9 minutes later, then every 5 minutes. It also reads again when the computer wakes. On Windows it starts a stopped collector again at most three times, also when agents keep asking, until the collector answers.
3. If `pacer plan` finds no current reading, it asks the running app for one and waits up to 20 seconds. Add `--no-wait` to skip this. The automatic warnings never wait. The command never starts the app.
4. If no new reading comes, the answer is `verify`, `handoff` is `false` and `old` is `true`. `lastKnown` holds the last numbers with their age, and `problem` says why, for example `no-answer`, `cached-screen` or `report-old`. Old numbers never allow new work, and a limit at 0% still blocks until it resets, also after you switch accounts.
5. An agent asks you for something only when the reason is `sign-in`: sign in again in that provider's own tool.
6. After you switch accounts, a five-hour or Fable limit that the new account's screen leaves out is unknown, not the old account's value. Pacer notices the switch by a different weekly reset or a sign-in failure in between. It cannot notice a switch between two accounts with the same weekly reset and no sign-in failure, so for up to 15 minutes it can then show the old account's value for a limit that the screen leaves out.
7. After you change the schedule, agents get `budget-unknown` until the next reading.

To find out later why a reading was missing, open `reading-attempts.local.json` in Pacer's data folder. It lists the last 60 changes in each provider's checks. After you update Pacer, save **Local agents** once so that the installed command and instructions are updated too.

### Team commands

With team mode on, the command can also read your team’s usage. Turn it on in **Settings → Team** with the server address, your member name and the token your admin sent. Agent access can stay off.

```
pacer team
pacer plan --member alice --provider Claude --json
pacer suggest --provider Claude
```

`pacer team` shows every member. `pacer plan --member` gives advice about one teammate. `pacer suggest` ranks the teammates who take handoffs. These commands ask your team’s server and, when it can’t be reached, use the last team data they saw. Run `pacer --help` for every option, field and exit code.

Advice about your own plan (`pacer plan` without `--member`) reads the local report, so it needs agent access on. With agent access off, `pacer plan --member <your own name> --provider Claude` answers from the data your Pacer last sent to the team. That advice is always for unattended work.

## Saved decisions

Agents save your usage decisions for you. To see, edit or delete them, open **Settings**, then **Local agents**. Each one shows which agent saved it. You can also use the command yourself:

```
pacer decision save "Do more this week" --agent me --provider Claude --option more
pacer decision list
pacer decision change ID --agent me --ends never
pacer decision remove ID
```

1. Say what a decision covers with `--provider`, `--model fable`, `--limit` or `--project`. With none of them, it covers every provider in every project.
2. With no stated end, it ends when the limit it covers next resets, also when that limit is reset early. Use `--ends never` for a general preference, or a date such as `--ends 2027-05-07`.
3. When two decisions name different options, the newer one counts for what it covers. The older one is set aside and returns when the newer one ends.
4. `pacer plan` shows at most three decisions that cover the request, newest first, with what has changed since. When there is no reading to compare with, it says so, and agents ask you again. `--json` has them in `decisions`.
5. A decision can become the suggested option. It never changes the action, the number of agents, `handoff` or the need for your yes, and it never makes an old reading current.
6. Decisions are small files in the `.pacer/decisions` folder in your home folder. They are never sent to the team server. Unlinking your agents keeps them. A damaged file is named and skipped.

## Troubleshooting

Choose **Refresh** once to check all selected providers. Each reading updates as it arrives. If the reading stays unavailable, check the official sign-in, the collector’s pause state and Settings. If another program reserves a shortcut, record a different one. On Windows, quitting the Pacer window can leave collector icons in the notification area. Quit those separately when you want collection to stop.

## License

Pacer is copyright © 2026 kylecoogan. You can redistribute and modify it under version 3 of the GNU General Public License. It comes without warranty. The app includes the license in `resources/app/LICENSE.md` on Windows and `Pacer Preview.app/Contents/Resources/app/LICENSE.md` on macOS. The adjacent `UI-LICENSES.md` contains third-party notices.
