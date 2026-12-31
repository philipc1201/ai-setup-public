---
name: playwright-check
description: Capture Chromium, Firefox and WebKit evidence, compare screenshots, run axe and check CTA visibility, overflow, focus obstructions and console errors.
---

Run from PowerShell or a macOS shell with an authorized URL or local HTML file. Use the actual preview address.

In Codex on macOS, request approval to run every browser command outside the sandbox from the first attempt. This includes your own Playwright scripts and direct Chrome commands. The sandbox crashes Chromium, Firefox, WebKit and Chrome at startup, and macOS shows a window offering Reopen or Ignore. Never try inside the sandbox first. If approval is unavailable, report the browser check as not run. Tell the user to choose Ignore, since Reopen starts the test browser without its own files and crashes it again.

```powershell
node "$HOME/.ai-dev-workflow/catalog/playwright-check/check.cjs" "http://localhost:3000"
```

Read report.json and inspect first-screen and full-page captures in the printed directory. Each view starts signed out. Default Chromium. Add `--all` for the three engines or `--browser=webkit` for one. Firefox uses touch and viewport sizing without mobile emulation. These are not physical devices. Add `--reduce` for reduced motion. Static check.cjs screenshots disable animations in either mode. Use the live helpers below for motion. Keep reports private.

Local files and loopback previews use a temporary browser proxy limited to the preview origin. Local files start with no permitted network origins. Repeat `--allow-origin=http://127.0.0.1:PORT` for an authorized additional origin, such as a separate dev server. Specify only the scheme, host and port. Add `--offline` to require local files or loopback origins and reject non-loopback targets before opening any page. Authorized remote CLI previews keep their normal browsing behavior unless you supply an origin list. Verify which origins a remote run may access before using it.

The scoped proxy checks destinations across redirects and browser contexts. Service workers are disabled in scoped contexts. This controls browser HTTP(S) and WebSocket traffic. Use trusted fixtures within an OS-enforced offline environment when you need device-wide network isolation. The proxy does not cover unrelated processes, arbitrary protocols such as WebRTC, user-authored network calls, or standalone Lighthouse. A caller supplying a page for interactive or motion measurements is responsible for scoping its context before opening any route.

Reports use URL fingerprints for routes, asset requests, font requests, link destinations and broken anchors. Free-form browser errors can contain a full URL even when the request field is safe. The report records categories and diagnostic fingerprints. Exception summaries retain a bounded first line with URL tokens replaced. Review any remaining site-specific text before sharing. Use authorized private local reproduction when you need the original detail. Avoid raw debug tracing on sensitive data. Captures and DOM observations may still contain content from the site.

For maintenance of the main checker, run all three suites from the setup source. Repeat with CHECK_ENGINE set to chromium, webkit and firefox. A skipped browser test is not browser evidence. The optional measurements below have their own focused test.

```powershell
$env:RUN_BROWSER_TESTS='1'
node --test --test-concurrency=1 tests/playwright-check.test.cjs tests/playwright-media.test.cjs tests/playwright-clearance.test.cjs tests/playwright-network.test.cjs
if ($env:CHECK_ENGINE -eq 'firefox') { node --test tests/playwright-recovery.test.cjs }
```

## Baseline compatibility

First screens are settled views after a warmup scroll. Inspect initial reveals separately. Match the requested viewport and --ready selector across runs. Older reports without requested height retain measured-size checks. A legacy report without readyHash cannot establish selector compatibility when --ready is used. Recapture the unchanged source with that selector in a new directory. Check the summary of unchanged advisories against the full report. Reordering images shifts their indices. Verify the actual source and pixels, even when URLs match. rows100 counts changed pixels by 100-pixel vertical band starting at the keyed Y coordinate.

Run one engine at a time on constrained hosts. With `--all`, Firefox runs last so a hard stop preserves Chromium and WebKit results. Firefox records setup plus navigation and elapsed time through capture, saves each view and retries a startup timeout once. If opening a blank page stalls for 45 seconds, it restarts once before navigation. The replacement starts while the old browser closes. All browsers must finish closing within 120 seconds of final shutdown or the run fails. Unchanged local file URLs keep isolated pages open until browser shutdown, so local scripts may continue running. Review launchNotes for recovered setup errors. Require the exit status and expected view count. Never sign off a partial report. Page failures are not retried.

The Firefox recovery test deliberately holds real browser operations open. Allow several minutes for the two setup deadlines and the teardown deadline. A passing test proves recovery under injected conditions only.

## Reading differences

Use --first-tolerance=0 to protect first-screen changes when a measured --tolerance allows full-page noise. If omitted it inherits the full-page tolerance. Dimensions always count. For file URLs status may be null because no HTTP exchange took place.

With --baseline, review firstDiff (first screen) and diff (full page) independently. Either can trigger visualChange under its configured tolerance. A size change always counts and reports both dimensions plus the common top-left area. Inspect added or removed edges in the originals. Diff PNGs are transparent masks. bounds gives inclusive pixel coordinates, or null when unchanged. advisories and skippedImages record warnings and excluded counts. Look for -first-diff.png and -diff.png when pixels changed. Missing capture pairs are errors. Replaying unchanged content helps distinguish rendering noise.

## Media thresholds

A fill mismatch of at least 5% on boxes at least 32 CSS pixels in both dimensions, or cover loss above 0.1% that also exceeds one pixel on the shorter side, prints an advisory for triage. Pixelmatch uses a 0.1 colour threshold and excludes detected anti-aliasing. Zero counted differences does not guarantee identical bytes. Equal overlap can yield null bounds after a resize. Source tests run from catalog-local before sync, installed commands use catalog after sync. Intentional stylisation is possible. Check the report even below this threshold.

## Triage

Record accepted crops by route, index, asset, position and viewport in the asset map. Reuse that decision only for unchanged geometry and content. All advisories stay in JSON. With a compatible baseline, mediaChanges lists changed or added indices and removed indices. Stretch alerts stay visible on repeat runs. Unchanged cover notifications collapse into a count. Use --wide for both 812×375 and 844×390, plus intermediate widths. Capture a new baseline for added sizes. A matching URL and box cannot verify unchanged content. Inspect pixel differences too. Both baseline images are intentionally required. Root overflow is not used as an ancestor warning, so check viewport cropping separately. comparison.changed lists the pairs exceeding tolerance.

Read media rows by document image index. Compare asset hashes for exact URL reuse, not visual identity. Check box versus natural size, fit and position. For cover, crop estimates the area fraction lost. For fill, stretch measures aspect mismatch as one minus the smaller aspect ratio divided by the larger. Small discrepancies can be rounding. Exact metric changes can be noise. The scale-down fit uses contain or native size without upscaling. Inspect none for clipping and scale-down for whitespace.

For substantial images (both CSS dimensions at least 128px), fill distortion at or above 20% is an imageStretch issue under the existing strict check. This heuristic warrants inspection, including deliberate effects. Ordinary cover crops and smaller mismatches remain advisory.

With a CTA selector, inspect bottomClearance. Under 12px triggers a warning. With a selector, if every usable first-screen action has under 4px below it, strict reports tightPrimaryAction. These are local design heuristics, not accessibility standards. Check the surrounding caption visually. Inspect manual flags and actual images for masks, ancestor clipping, transforms, focal points and embedded text. Zero does not clear a crop. Only laid-out visible-style img elements with intrinsic dimensions are sampled, excluding CSS backgrounds and video.

Use `--axe` on trusted pages to run local axe-core. Inspect violations and incomplete items. Compare a before directory with `--baseline=PATH` on the same route, data, engine, viewport and motion mode. Freeze clocks and volatile content where appropriate. Inspect diff images and size changes. Never silently update the baseline. Process errors, missing browsers or incompatible baselines are failures.

| Option | Evidence and limits |
|---|---|
| `--strict` | Return nonzero for reported issues including missing or blocked requested CTA, failed requests, console errors, duplicate IDs, broken images or anchors, overflow, focus obstruction, axe violations and changes beyond tolerance. Default collects findings. Review incomplete axe items, sticky samples and truncated checks manually in either mode. |
| `--tab` | Check up to 40 focus stops plus one probe. A longer sequence flags focusIncomplete. Repetition ends the sample. Verify it is a full cycle rather than a trap, and inspect focus order, visible rings, Shift+Tab, Enter, Escape and modal return. |
| `--wide` | Add 1024, 1280 and short landscape layouts. Also check real devices, zoom and forced colours where needed. |
| `--ready=CSS` | Wait for the first matching element to become visible before the bounded font, image and lazy-section warmup. Supply a meaningful route-specific marker for apps. |
| `--out=DIR` | Save each run under its own directory in a private location. Without it the OS temporary directory is used. |
| `--tolerance=0.001` | Allow up to 0.1% changed pixels when comparing images. Default zero. Dimension changes always count. Set from measured noise before testing. |
| `--public` | Flag missing title, description, language, single H1, absolute canonical, noindex and invalid JSON-LD syntax on an indexable route. Check canonical destination, robots, sitemap, redirects and missing pages separately. Never make a staging page indexable for a test. |

```powershell
$check = "$HOME/.ai-dev-workflow/catalog/playwright-check/check.cjs"
$before = node $check http://localhost:3000 ".primary" --all --axe --tab "--out=$HOME/.ai-dev-workflow/qa"
# After the change
node $check http://localhost:3000 ".primary" --all --axe --tab --strict "--baseline=$before"
# Repeat on named routes, each with its own before directory and expected CTA
foreach ($route in '/', '/contact') {
  node $check "http://localhost:3000$route" --tab --axe --strict
  if ($LASTEXITCODE) { Write-Warning "Inspect $route" }
}
```

For a local HTTP production preview, use the private tool install below. Choose a fresh output path. Keep the local URL, test conditions and warnings with the report. Review failed audits, not just the scores.

```powershell
$tools = "$HOME/.ai-dev-workflow/tools/playwright-check"
node "$tools/node_modules/lighthouse/cli/index.js" http://localhost:3000 --chrome-flags="--headless" --output=json --output-path=./lab.json
```

Pass an optional second argument, a CSS selector for the primary action or equivalent shortcuts. The report records visible matches, position and centre-point coverage in the initial viewport. It also samples fixed or sticky obstructions across the page and flags duplicate IDs. A sample is a lead for inspection, not a verdict. Check the intended action yourself, especially when only one shortcut needs to be visible.

For interactive checks, use the same Playwright package in a task-specific Node script. Only take actions within the requested scope. Capture focus and anchor destinations, verify state changes and inspect screenshots at the affected scale. Keep the original failure, correct the cause, rerun it and check other widths and directions before reporting success.

Import `const {audit, tabCheck, ready} = require(checkPath)` with the absolute path of check.cjs. After opening each menu, dialog or validation state, call `await audit(page)`, inspect violations and incomplete nodes, verify focus and save a screenshot. Test the operation again without axe instrumentation. For motion, use `page.getByRole(...)` with the project's real accessible names. Exercise interruption with both reducedMotion modes, capture `element.getAnimations()` and final values, and retain a local trace for failures. Protect traces as private data.

## Optional measurements

Import [measure.cjs](./measure.cjs) from an existing task script. Pass in your Playwright browser or page and project selectors. From the setup checkout use `catalog-local/playwright-check/measure.cjs`. After installation use `catalog/playwright-check/measure.cjs` under the same workflow directory as `check.cjs`. These helpers write only the requested screenshots and return observations. Save the returned objects in your private evidence folder if useful. Makers and independent reviewers can use the same method and select additional states independently.

### Matched type, layout and structure

In this example `browser` is the caller's installed Playwright browser, `measurePath` is the absolute module path, and `privateDir` is a fresh evidence directory. Replace the selectors, preview URL and media queries with those from the route. Use a stable initial state at normal zoom and one main-document selector for each text-bearing element. Prefer the actual span or text container over a wrapper with several type styles.

```js
const { typeCrops, boundaryViewports, layoutFacts, focusPath, heroHidden } = require(measurePath)
const fs = require('node:fs/promises')
const path = require('node:path')
const open = async page => {
  await page.goto(previewURL)
  await page.locator('main').waitFor()
}
const base = { width: 390, height: 700 }
const type = await typeCrops(browser, {
  open, outDir: path.join(privateDir, 'type-before'), contextOptions: { viewport: base },
  allowedOrigins: [new URL(previewURL).origin],
  targets: { headline: 'h1', body: '#intro', action: '#primary' }
})
// For the retest use a fresh output folder and pass clips: type.clips.
// Supply explicit {x, y, width, height} clips to compare a larger text and image group.

const queries = ['(max-width: 767px)', '(max-height: 400px)', '(max-width: 767px) and (max-height: 400px)']
const probes = []
for (const viewport of boundaryViewports(base, { widths: [767], heights: [400] })) {
  const page = await browser.newPage({ viewport })
  try {
    await open(page)
    const layout = await layoutFacts(page, {
      cta: '#primary', related: { header: 'header', copy: '#intro', media: '#hero-image' },
      headerItems: ['#brand', '#menu'], queries
    })
    probes.push({ requested: viewport, layout })
    if (layout.cta?.hitWithin === false) {
      await page.screenshot({
        path: path.join(privateDir, `cta-${viewport.width}x${viewport.height}.png`), scale: 'css'
      })
    }
  } finally {
    await page.close()
  }
}
const page = await browser.newPage({ viewport: base })
try {
  await open(page)
  await page.screenshot({
    path: path.join(privateDir, 'full.png'), fullPage: true, scale: 'css', animations: 'disabled'
  })
  const structure = await heroHidden(page, { hero: '#hero', file: path.join(privateDir, 'hero-hidden.png') })
  const stops = await focusPath(page, { count: 6 })
  await fs.writeFile(path.join(privateDir, 'measurements.json'), JSON.stringify({ type, probes, structure, stops }, null, 2))
} finally {
  await page.close()
}
```

- For `typeCrops`, pass authorized HTTP(S) origins in `allowedOrigins`. The default empty list suits a local file without network dependencies. `typeCrops` opens fresh matched contexts with normal loading, font requests blocked, and normal loading with CSS synthesis disabled. It reports fingerprints for requested font URLs, intercepted blocks, declared faces, computed CSS and, in Chromium, platform families, PostScript names and glyph counts reported for each selected node. Check computed synthesis and the network log before interpreting a run. Inline data sources, system faces and other fonts that bypass routing can still render. CSS weight describes the request. Inspect actual face and weight evidence in browser font tools and record unverified results where the engine lacks it, including exact glyph-to-face mapping or synthesized and variable weights. Look at the matched PNGs at 100%. Each pixel is one CSS pixel. Crops keep the loaded view's viewport coordinates and report actual element boxes, so shifted or clipped text stays visible as a difference. Use the same viewport, scroll, content and state for repairs.
- `boundaryViewports` includes the base and one pixel below, at and above each supplied boundary on both axes, including crossed widths and heights. Use integers from actual CSS queries and supply representative sizes as needed. `layoutFacts` reports viewport coordinates, four CTA clearances, centre point and the element hit, plus signed rectangle gaps to related content and between supplied header items. A negative gap on an axis means overlap on that axis. Choose the intended first action with an unambiguous selector. Sample affected scroll states and capture the area around the reported points. `focusPath` sends real Tab input and records the focused element, position and centre hit. Inspect visible rings, use Shift+Tab with `key` and manually exercise activation and return. These samples use main-document geometry and hit testing.
- `heroHidden` temporarily removes the selected hero from layout and saves a full-page structural comparison, grayscale by default. Compare lower sections and closing decisions with the normal capture. The temporary grayscale filter and reflow can affect positioning. Use the normal page for fixed-header, spacing and action checks.

### A timed interaction

Use the same authorized action on fresh pages with normal and reduced motion, first with keyboard and then with a touch context configured with `hasTouch: true`. Check the Tab path to the starting control. Define `forward` and `reverse` as project-specific Playwright input calls such as `p => p.keyboard.press('ArrowRight')` or `p => p.getByRole('button', { name: 'Next option' }).tap()`. Use stable targets or measure tap coordinates ahead of time if locator actionability waits would hide rapid input. Use the project's own observable settled state as `settle`.

```js
const { sampleInteraction } = require(measurePath)
const trace = await sampleInteraction(page, {
  watch: { choice: '#choice', result: '#result', next: '#primary' },
  layer: '#result',
  steps: [
    { label: 'before' },
    { label: 'start', action: forward },
    { label: 'mid-action', frames: 2 },
    { label: 'interrupt and reverse', action: reverse },
    { label: 'repeat before settle', action: forward },
    { label: 'settled', action: settle }
  ]
})
```

Use the frame count to place the reversal during the actual effect when there is one. Check observed timestamps and running animations before describing an interruption. The sample records page-clock times, focus, control values, text, next-action state, geometry and browser-exposed animation progress. CSS or WAAPI animations can appear in the list. For script-driven rendering inspect the visible state and a live recording too. Keep live video or animation-enabled frames separate from layout captures and controlled timeline samples. Emulated taps are browser input. Record physical touch, slow hardware, delayed assets, failed assets and recovery separately when they are part of coverage. Choose a delay or failed request relevant to the feature. Record whether selected value, display, focus and next action agree after repeat and recovery. Inspect the captures and report open questions even when the geometry looks clear.

Run the focused helper test from the setup source with `RUN_BROWSER_TESTS=1 node --test tests/playwright-measure.test.cjs` on macOS, or set `$env:RUN_BROWSER_TESTS='1'` first in PowerShell. It uses a local Chromium fixture and has no injected stalls.

### Live motion and scroll coverage

Use [motion.cjs](./motion.cjs) alongside measure.cjs. These opt-in helpers leave animations enabled. Use authorized, signed-out fixtures without private content, credentials or sensitive URLs. Measurements can include visible text, values, links, font requests and pixels. Keep all evidence local and private.

For each engine use a fresh page per mode and input, an existing stable animated element, and an action that returns promptly after input. In this example supply the browser, open callback, forward action, measurePath and a fresh privateDir per engine and input as above. Choose durationMs from the actual effect including delay and jumpPx from its expected travel per sample. The numbers below are examples.

```js
const { motionEvidence, scrollEvidence } = require(path.join(path.dirname(measurePath), 'motion.cjs'))
for (const reducedMotion of ['no-preference', 'reduce']) {
  const context = await browser.newContext({ viewport: base, reducedMotion })
  try {
    const page = await context.newPage()
    await open(page)
    const outDir = path.join(privateDir, reducedMotion)
    const motion = await motionEvidence(page, {
      selector: '#result', action: forward, outDir, durationMs: 800, jumpPx: 48
    })
    const route = await context.newPage()
    await open(route)
    const scroll = await scrollEvidence(route, {
      outDir, settleMs: 400, maxAttempts: 4, stepped: true, stops: [0, 0.25, 0.5, 0.75, 1]
    })
    await fs.writeFile(path.join(outDir, 'live.json'), JSON.stringify({ motion, scroll }, null, 2), { flag: 'wx' })
  } finally {
    await context.close()
  }
}
```

- For pinned sections, counters or scroll-driven sequences use a stepped pass as above. Stepping adapted from [Scrolltide scrollshot](https://github.com/scrolltide/ai-studio-skill/blob/c8c10b236cb6be5ad3bb30e31b51bfe521ad23a8/skills/scrolltide-ai-studio/scripts/scrollshot.mjs) under the [MIT License](NOTICE.txt). Choose 2 to 21 increasing stops including 0 and 1. Steps approximate half a viewport, capped at 60 per stop. Compare target and actual positions and adjacent screenshots across desktop, mobile and reduced motion. Recheck after lazy growth. This is scripted position evidence only. Use actual touch or wheel input and a recording for perceived smoothness.
- Look at before, middle and after PNGs. Sampling begins after the input returns. The last capture ends the observation window. Verify the actual settled state separately. Activity around the middle screenshot means browser animation progress changed on the target, without proving visible movement. Inspect the pixels for occlusion, repeated frames or missed timing. For instant reduced motion confirm the intended final state. For script-driven effects or missing activity use live recording or mark unverified.
- Compare inputChange across modes for immediate movement between pre-input and first sample, including any wait for input readiness. An instant reduced-motion change may be intentional. Review subsequent jumps in CSS pixels alongside elapsed gaps and the timeline. A long gap, camera movement or scroll can explain a large displacement. DOM samples alone cannot measure compositor smoothness, detect all dropped frames or validate colour-only effects. Check interruption and reversal separately with sampleInteraction.
- For document scrolling, compare requested and actual offsets, height changes, repeated PNG hashes and bottomObserved. duplicateOf points to the first identical PNG by zero-based index. Repetition is a triage signal, independent of geometric coverage. Inspect the final screenshot for footer visibility and use layoutFacts to check CTA obstruction. A stable bottom covers only the observed interval. If the scroll range changes, missedStops lists requested fractions without evidence at the final range. Repeat in a fresh output directory after content settles, including the top and intermediate stops. Increase settleMs for known delays. Short pages may need one shot. A missed stop, endless growth, blocked scroll or timeout needs follow-up. Capture errors throw. Treat partial files as unverified, report the failure and use a fresh directory for retries. Test nested scrollers separately.
- Run `node --test tests/playwright-motion.test.cjs` with RUN_BROWSER_TESTS=1 and CHECK_ENGINE unset for all three engines. Record errors, skipped engines and missing evidence as unverified.

For a fresh machine, install once:

```powershell
$tools = "$HOME/.ai-dev-workflow/tools/playwright-check"
npm.cmd install --prefix "$tools" --save-exact --ignore-scripts playwright@1.62.1 axe-core@4.14.1 pixelmatch@8.0.0 pngjs@7.0.0 lighthouse@13.9.1
node "$tools/node_modules/playwright/cli.js" install chromium firefox webkit
```
