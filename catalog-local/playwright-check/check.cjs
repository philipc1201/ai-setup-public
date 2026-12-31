const launchBrowser = require('./launch.cjs')
if (require.main === module && launchBrowser.sandboxBlock()) {
  console.error(launchBrowser.sandboxBlock())
  process.exit(1)
}
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { networkScope, OriginError } = require('./network.cjs')
const { digest, urlId, diagnostic } = require('./privacy.cjs')
class CheckError extends Error {}
const detail = (error, label) => (error instanceof CheckError || error instanceof OriginError) ? error.message : diagnostic(error, label)
const loopback = url => url && ['localhost', '[::1]'].includes(url.hostname) ||
  !!url && /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)
const modules = path.join(os.homedir(), '.ai-dev-workflow/tools/playwright-check/node_modules')
const pw = require(path.join(modules, 'playwright'))
// Firefox can terminate the CLI on a hard stall. Preserve both other reports first.
const engines = ['chromium', 'webkit', 'firefox']
const args = process.argv.slice(3)
const selector = args[0] && !args[0].startsWith('--') ? args.shift() : undefined
const reducedMotion = args.includes('--reduce') ? 'reduce' : 'no-preference'
const baseline = args.find(a => a.startsWith('--baseline='))?.slice(11)
const value = key => args.find(a => a.startsWith('--' + key + '='))?.slice(key.length + 3)
const tolerance = Number(value('tolerance') ?? 0)
const firstTolerance = Number(value('first-tolerance') ?? tolerance)
const { ready, tabCheck, findings, imageGeometry, advisories, changedPairs, mediaChanges } = require('./inspect.cjs')

async function compare(out, name, result, suffix = '', reference = baseline) {
  const { PNG } = require(path.join(modules, 'pngjs'))
  const { default: pixelmatch } = await import(pathToFileURL(require.resolve(path.join(modules, 'pixelmatch'))).href)
  const previous = JSON.parse(fs.readFileSync(path.join(reference, 'report.json'), 'utf8'))[name]
  // Older baselines lack requestedHeight. Keep their measured-size guard.
  const dimensions = previous?.requestedHeight != null && result.requestedHeight != null
    ? ['requestedWidth', 'requestedHeight'] : ['width', 'height']
  if (previous?.requestedWidth != null && previous.requestedWidth !== result.requestedWidth)
    throw new CheckError('Missing or incompatible baseline for ' + name)
  if (!previous || previous.failure || ['route','destination','engine','version','reducedMotion','readyHash',
    ...dimensions].some(k => previous[k] !== result[k]))
    throw new CheckError('Missing or incompatible baseline for ' + name)
  if (previous.networkPolicy && previous.networkPolicy !== result.networkPolicy)
    throw new CheckError('Missing or incompatible baseline network policy for ' + name)
  const read = dir => PNG.sync.read(fs.readFileSync(path.join(dir, name + suffix + '.png')))
  const file = name + suffix + '.png'
  if (!fs.existsSync(path.join(reference, file))) throw new CheckError('Missing baseline capture: ' + file)
  const a = read(reference), b = read(out)
  const width = Math.min(a.width, b.width), height = Math.min(a.height, b.height)
  const resize = a.width !== b.width || a.height !== b.height
    ? { dimensionsChanged: true, before: [a.width, a.height], after: [b.width, b.height] } : {}
  function overlap(img) {
    if (img.width === width) return img.data.subarray(0, width * height * 4)
    const part = new PNG({ width, height })
    PNG.bitblt(img, part, 0, 0, width, height, 0, 0)
    return part.data
  }
  const diff = new PNG({ width, height })
  const pixels = pixelmatch(overlap(a), overlap(b), diff.data, width, height,
    { threshold: 0.1, diffMask: true })
  const rows100 = {}
  let bounds = null
  if (pixels) {
    let left = width, top = height, right = -1, bottom = -1
    for (let i = 3; i < diff.data.length; i += 4) {
      if (!diff.data[i]) continue
      const x = (i >> 2) % width, y = Math.floor(i / 4 / width)
      const band = 100 * Math.floor(y / 100)
      rows100[band] = (rows100[band] || 0) + 1
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
    bounds = { left, top, right, bottom }
    fs.writeFileSync(path.join(out, name + suffix + '-diff.png'), PNG.sync.write(diff))
  }
  return { ...resize, pixels, fraction: pixels / (width * height), bounds, rows100 }
}

async function audit(page) {
  await page.evaluate(fs.readFileSync(path.join(modules, 'axe-core/axe.min.js'), 'utf8'))
  return page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations', 'incomplete'] })
    const summarize = list => list.map(({ id, impact, nodes }) =>
      ({ id, impact, count: nodes.length, targets: nodes.slice(0, 5).map(n => n.target) }))
    return { version: r.testEngine.version, passedRules: r.passes.length,
      violations: summarize(r.violations), incomplete: summarize(r.incomplete) }
  })
}

async function main(input) {
  if (!input) throw new CheckError('Usage: node check.cjs <http(s) URL or local HTML path>')
  for (const a of args) {
    if (!['--all', '--axe', '--reduce','--strict','--tab','--public','--wide','--offline'].includes(a) &&
        !/^--(baseline|out|tolerance|first-tolerance|ready|allow-origin)=.+/.test(a) &&
        !engines.some(e => a === '--browser=' + e)) throw new CheckError('Invalid option')
  }
  const requested = args.filter(a => a.startsWith('--browser=') || a === '--all')
  if (requested.length > 1) throw new CheckError('Choose one browser or --all')
  const url = fs.existsSync(input) ? pathToFileURL(input) : URL.parse(input)
  if (!url || !['http:', 'https:', 'file:'].includes(url.protocol) || url.username || url.password)
    throw new CheckError('Expected an HTTP(S) URL or a local HTML file without URL credentials')
  const extra = args.filter(a => a.startsWith('--allow-origin=')).map(a => a.slice(15))
  const localFile = url.protocol === 'file:'
  if (localFile && url.host) throw new CheckError('Network file URLs are outside this check')
  const offline = args.includes('--offline')
  if (offline && ((!localFile && !loopback(url)) || extra.some(value => !loopback(URL.parse(value)))))
    throw new CheckError('Offline mode accepts only local files and loopback origins')
  if (![tolerance, firstTolerance].every(t => t >= 0 && t <= 1)) throw new CheckError('Tolerance must be a fraction from 0 to 1')
  if (firstTolerance > tolerance) console.warn('First-screen tolerance is looser than full-page tolerance')
  const parent = path.resolve(value('out') || os.tmpdir())
  fs.mkdirSync(parent, { recursive: true })
  const out = fs.mkdtempSync(path.join(parent, 'playwright-check-'))
  console.log(out)
  const report = {}
  const scope = localFile || loopback(url) || extra.length
    ? await networkScope([...(localFile ? [] : [url.origin]), ...extra]) : null
  try {
    for (const engine of (args.includes('--all') ? engines : [requested[0]?.slice(10) || 'chromium'])) {
      try {
        await inspect(engine, out, url, report, scope)
      } catch (error) {
        const failure = detail(error, 'Browser check failed')
        report[engine + '-failure'] = { failure }
        console.error(engine, failure)
        process.exitCode = 1
      }
    }
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  } finally {
    if (scope) await scope.close()
  }
}

// Only retry Firefox startup timeouts. Never retry assertions or interaction failures.
async function launch(engine, notes, driver = pw[engine]) {
  try {
    return await launchBrowser(driver, engine, engine === 'firefox' ? 60000 : 15000)
  } catch (error) {
    if (engine !== 'firefox' || error.name !== 'TimeoutError') throw error
    notes.push(diagnostic(error, 'Firefox launch timed out'))
    console.warn('Firefox startup timeout, retrying once')
    return launchBrowser(driver, engine, 60000)
  }
}

async function openView(browser, options, restart, timeout = 45000) {
  if (!restart) return browser.newPage(options)
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer
    const stalled = new Error('Firefox new page timed out')
    try {
      return await Promise.race([
        browser.newPage(options),
        new Promise((_, reject) => { timer = setTimeout(() => reject(stalled), timeout) })
      ])
    } catch (error) {
      if (attempt || (error !== stalled && error.name !== 'TimeoutError')) throw error
      browser = await restart(error === stalled ? stalled.message : diagnostic(error, 'Firefox blank page timed out'))
    } finally {
      clearTimeout(timer)
    }
  }
}

async function inspect(engine, out, url, report, scope) {
  const launchNotes = []
  let browser = await launch(engine, launchNotes)
  const closing = []
  const checkpoint = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
  let timer
  function watch(view, phase) {
    clearTimeout(timer)
    if (engine !== 'firefox') return
    timer = setTimeout(() => {
      report[view].failure = 'Firefox stalled during ' + phase
      checkpoint()
      console.error(view, report[view].failure)
      process.exit(1)
    }, phase === 'new page' ? 345000 : phase === 'capture' ? 180000 : 120000)
    timer.unref()
  }
  try {
    for (const [view, [width, height]] of Object.entries({
      desktop: [1440, 900], tablet: [768, 1024], narrow: [320, 640], mobile: [390, 844],
      ...(args.includes('--wide') ? { laptop: [1280, 800], landscape: [844, 390], shortLandscape: [812, 375], compact: [1024, 768] } : {})
    })) {
      const name = engine === 'chromium' ? view : engine + '-' + view
      const started = Date.now()
      report[name] = { engine, launchNotes, failure: 'Incomplete view' }
      watch(name, 'new page')
      const restart = engine === 'firefox' ? async reason => {
        launchNotes.push(name + ': ' + reason)
        console.warn(name + ': retry with fresh Firefox before navigation')
        checkpoint()
        // A wedged context may delay close. Start its replacement independently,
        // but require every close to settle before reporting success.
        closing.push(browser.close().catch(error => {
          report[name + '-close'] = { failure: diagnostic(error, 'Firefox view close failed') }
          process.exitCode = 1
          checkpoint()
        }))
        browser = await launch(engine, launchNotes)
        return browser
      } : null
      const page = await openView(browser, { viewport: { width, height }, reducedMotion,
        hasTouch: width <= 768, isMobile: engine !== 'firefox' && width < 768, ...scope?.contextOptions }, restart)
      const result = report[name] = { engine, launchNotes: [...launchNotes], version: browser.version(), reducedMotion, errors: [], requests: [] }
      result.networkPolicy = scope ? digest(JSON.stringify(scope.origins)) : 'online'
      const record = (request, reason) =>
        result.requests.push({ url: urlId(request.url()), type: request.resourceType(), reason })
      let stage = 'Network setup'
      try {
        watch(name, 'capture')
        if (scope) await scope.verify(page, url => {
          result.requests.push({ url: urlId(url), type: 'websocket', reason: 'QA origin not authorized' })
        })
        page.on('requestfailed', r => record(r, diagnostic(r.failure()?.errorText, 'Request failed')))
        page.on('response', r => {
          if (r.status() >= 400) record(r.request(), r.status())
        })
        page.on('pageerror', e => result.errors.push(diagnostic(e, 'Page exception')))
        page.on('console', msg => {
          if (msg.type() === 'error') result.errors.push(diagnostic(msg.text(), 'Console error'))
        })
        const localFirefox = engine === 'firefox' && url.protocol === 'file:'
        stage = 'Navigation'
        const response = await page.goto(url.href, { waitUntil: 'load', timeout: localFirefox ? 60000 : 30000 })
        result.navigationMs = Date.now() - started
        result.status = response?.status() ?? null
        if (result.status >= 400) process.exitCode = 1
        stage = 'Waiting for --ready selector'
        if (value('ready')) await page.locator(value('ready')).first().waitFor({ state: 'visible', timeout: localFirefox ? 25000 : 10000 })
        stage = 'Page readiness'
        await ready(page)
        stage = 'View capture'
        result.route = digest(url.href)
        result.destination = digest(page.url())
        result.media = (await page.evaluate(imageGeometry)).map(({ source, ...row }) =>
          ({ ...row, asset: digest(source) }))
        result.skippedImages = await page.evaluate(() => document.images.length) - result.media.length
        result.advisories = advisories(result.media)
        if (result.skippedImages) console.warn(name + ': skipped images ' + result.skippedImages)
        for (const row of result.media) {
          if (row.manual.length) console.warn(name + ': image ' + row.index + ' ' + row.manual.join(', '))
        }
        await page.screenshot({ path: path.join(out, name + '-first.png'), animations: 'disabled' })
        await page.screenshot({ path: path.join(out, name + '.png'),
          fullPage: true, animations: 'disabled', timeout: 20000 })
        stage = 'DOM inspection'
        Object.assign(result, await page.evaluate(async selector => {
          const root = document.documentElement
          const ids = new Set(), duplicates = new Set()
          for (const { id } of document.querySelectorAll('[id]')) {
            if (ids.has(id)) duplicates.add(id)
            ids.add(id)
          }
          const targets = selector ? [...document.querySelectorAll(selector)] : []
          const actions = targets.filter(el => el.getClientRects().length).map(el => {
            const r = el.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
            return { top: r.top, bottom: r.bottom, enabled: !el.matches(':disabled') &&
              !el.closest('[aria-disabled=true],[inert]') && el.checkVisibility({opacityProperty:true,visibilityProperty:true}),
              inView: r.top >= 0 && r.bottom <= innerHeight &&
              r.left >= 0 && r.right <= innerWidth && r.width > 0 && r.height > 0,
              centreReachable: !!hit && el.contains(hit) }
          })
          const samples = []
          const start = scrollY
          for (const fraction of [0, 0.5, 1]) {
            scrollTo({ top: (root.scrollHeight - innerHeight) * fraction, behavior: 'instant' })
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const covered = []
            for (const el of document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')) {
              const r = el.getBoundingClientRect()
              const x = r.left + r.width / 2, y = r.top + r.height / 2
              if (!r.width || !r.height || x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) continue
              let hit = document.elementFromPoint(x, y)
              if (!hit || el.contains(hit)) continue
              while (hit && !['sticky', 'fixed'].includes(getComputedStyle(hit).position)) hit = hit.parentElement
              if (hit && !hit.contains(el)) covered.push({ target: el.id || el.tagName, by: hit.id || hit.tagName })
            }
            samples.push({ y: scrollY, covered })
          }
          scrollTo({ top: start, behavior: 'instant' })
          const meta = key => document.querySelector('meta[name="' + key + '"]')?.content?.trim() || ''
          const canonical = document.querySelector('link[rel=canonical]')?.getAttribute('href') || ''
          const invalidJsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].some(s => {
            try { JSON.parse(s.textContent); return false } catch { return true }
          })
          return { title: document.title, width: root.clientWidth,
            rendered: !!document.body.innerText.trim() && root.scrollHeight > 0,
            fontsReady: document.fonts.status === 'loaded',
            brokenImages: [...document.images].flatMap((img,i) => img.getClientRects().length && !img.naturalWidth ? [i] : []),
            brokenAnchors: [...document.querySelectorAll('a[href^="#"]')].filter(a => {
              try { return a.hash && !document.getElementById(decodeURIComponent(a.hash.slice(1))) } catch { return true }
            }).map(a => a.hash),
            seo: { h1: document.querySelectorAll('h1').length, language: root.lang, invalidJsonLd,
              canonical: /^https?:\/\//i.test(canonical), description: !!meta('description'),
              noindex: /\b(noindex|none)\b/i.test(meta('robots') + ' ' + meta('googlebot')) },
            height: innerHeight, duplicateIds: [...duplicates], actions, samples,
            overflowPx: Math.max(0, root.scrollWidth - root.clientWidth) }
        }, selector))
        result.brokenAnchors = result.brokenAnchors.map(urlId)
        for (const action of result.actions) {
          if (!action.inView) continue
          action.bottomClearance = result.height - action.bottom
          if (action.bottomClearance < 12) {
            const message = 'check CTA bottom clearance ' + action.bottomClearance.toFixed(1) + 'px'
            result.advisories.push(message)
            console.warn(name + ': ' + message)
          }
        }
        result.requestedWidth = width
        result.requestedHeight = height
        if (value('ready')) result.readyHash = digest(value('ready'))
        result.viewportMismatch = result.width > width
        if (/\b(noindex|none)\b/i.test(response?.headers()['x-robots-tag'] || '')) result.seo.noindex = true
        if (args.includes('--axe')) result.axe = await audit(page)
        if (args.includes('--tab')) result.focus = await tabCheck(page)

        try {
          if (baseline) {
            result.comparison = { baseline: digest(path.resolve(baseline)), tolerance, firstTolerance }
            const problems = []
            for (const [field, suffix] of [['diff', ''], ['firstDiff', '-first']]) {
              try {
                result[field] = await compare(out, name, result, suffix)
              } catch (error) {
                problems.push(field + ': ' + detail(error, 'Baseline comparison failed'))
              }
            }
            result.comparison.changed = changedPairs(result, tolerance, firstTolerance)
            if (result.diff || result.firstDiff) {
              const old = JSON.parse(fs.readFileSync(path.join(baseline, 'report.json'), 'utf8'))[name]
              result.mediaChanges = mediaChanges(old.media || [], result.media)
            }
            if (problems.length) throw new CheckError(problems.join(', '))
          }
        } finally {
          const visible = result.mediaChanges && result.diff && result.firstDiff
            ? result.media.filter(m => m.stretch >= .05 || result.mediaChanges.changed.includes(m.index)) : result.media
          const notes = advisories(visible)
          const repeated = advisories(result.media).length - notes.length
          if (repeated) console.warn(name + ': ' + repeated + ' unchanged image advisories (see report.json)')
          for (const note of notes) console.warn(name + ': ' + note)
          result.issues = findings(result, { selector, tolerance, firstTolerance, publicRoute: args.includes('--public') })
        }
        if (result.issues.length) {
          console.error(name + ': ' + result.issues.join(', '))
          if (args.includes('--strict')) process.exitCode = 1
        }
      } catch (error) {
        if (result.issues?.length) console.error(name + ': ' + result.issues.join(', '))
        result.failure = detail(error, stage + ' failed')
        console.error(name + ': ' + result.failure)
        process.exitCode = 1
      } finally {
        result.elapsedMs = Date.now() - started
        checkpoint()
        watch(name, 'page close')
        // Keep isolated local Firefox views until the browser shuts down. Serial
        // context teardown can stall the next view on Windows. Live routes close
        // immediately to avoid continued requests or background interactions.
        if (engine !== 'firefox' || url.protocol !== 'file:' || page.url() !== url.href)
          await page.close()
        else page.removeAllListeners()
        clearTimeout(timer)
      }
    }
  } finally {
    clearTimeout(timer)
    const shutdown = engine === 'firefox' && setTimeout(() => {
      report['firefox-failure'] = { failure: 'Firefox shutdown stalled' }
      checkpoint()
      process.exit(1)
    }, 120000)
    try { await Promise.all([...closing, browser.close()]) } finally { clearTimeout(shutdown) }
  }
}

module.exports = { audit, tabCheck, ready, compare, advisories, launch, openView }
if (require.main === module) main(process.argv[2]).catch(error => {
  console.error(detail(error, 'Playwright check failed'))
  process.exitCode = 1
})
