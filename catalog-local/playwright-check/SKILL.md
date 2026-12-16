---
name: playwright-check
description: Check a website or local preview at desktop and mobile widths with Playwright. Capture full-page screenshots, horizontal overflow, console errors and failed requests on demand.
---

Run from PowerShell with an authorized URL or local HTML file. Use the actual preview address.

```powershell
node "$HOME/.ai-dev-workflow/catalog/playwright-check/check.cjs" "http://localhost:3000"
```

Read report.json and visually inspect both PNGs in the printed output directory. Distinguish confirmed layout defects from signals such as third-party errors. A clean report alone cannot establish visual correctness. Mobile is Chromium emulation. Each view starts signed out. Keep captures local because page content and errors can be sensitive.

For interactive checks, use the same Playwright package in a task-specific Node script. Only take actions within the requested scope. For a fresh machine, install once:

```powershell
$tools = "$HOME/.ai-dev-workflow/tools/playwright-check"
npm.cmd install --prefix "$tools" --save-exact --ignore-scripts playwright@1.62.1
node "$tools/node_modules/playwright/cli.js" install chromium --only-shell
```
