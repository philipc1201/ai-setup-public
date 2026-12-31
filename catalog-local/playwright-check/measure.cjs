const fs = require('node:fs/promises')
const path = require('node:path')
const { networkScope } = require('./network.cjs')
const { urlId, diagnostic } = require('./privacy.cjs')

function boundaryViewports(base, { widths = [], heights = [] } = {}) {
  function samples(size, boundaries) {
    if (![size, ...boundaries].every(value => Number.isSafeInteger(value) && value > 0))
      throw new RangeError('Viewport sizes and boundaries must be positive integers')
    return [...new Set([size, ...boundaries.flatMap(value => [value - 1, value, value + 1])])]
      .filter(value => value > 0)
  }
  const rows = samples(base.height, heights)
  return samples(base.width, widths).flatMap(width => rows.map(height => ({ width, height })))
}

async function layoutFacts(page, { cta, related = {}, headerItems = [], queries = [] } = {}) {
  const result = await page.evaluate(({ cta, related, headerItems, queries }) => {
    const describe = el => el && { tag: el.localName, id: el.id, role: el.getAttribute('role') }
    const find = selector => {
      if (!selector) return null
      const matches = document.querySelectorAll(selector)
      const el = matches[0]
      return el && { el, matches: matches.length, box: el.getBoundingClientRect().toJSON() }
    }
    const gap = (a, b) => a && b ? {
      x: Math.max(a.left, b.left) - Math.min(a.right, b.right),
      y: Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom)
    } : null
    const width = document.documentElement.clientWidth
    const height = document.documentElement.clientHeight
    const action = find(cta)
    const box = action?.box
    const center = box?.width && box.height ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null
    const hit = center && document.elementFromPoint(center.x, center.y)
    const headers = headerItems.map(selector => ({ selector, box: find(selector)?.box ?? null }))
    return {
      viewport: { width: innerWidth, height: innerHeight, clientWidth: width, clientHeight: height },
      scroll: { x: scrollX, y: scrollY },
      overflowX: document.documentElement.scrollWidth - width,
      media: Object.fromEntries(queries.map(query => [query, matchMedia(query).matches])),
      cta: action ? {
        matches: action.matches, element: describe(action.el), box, center,
        clearance: { top: box.top, right: width - box.right, bottom: height - box.bottom, left: box.left },
        hit: describe(hit), hitWithin: !!hit && action.el.contains(hit),
        disabled: action.el.matches(':disabled,[aria-disabled="true"]'),
        href: action.el.getAttribute('href'),
        visibility: getComputedStyle(action.el).visibility
      } : null,
      related: Object.fromEntries(Object.entries(related).map(([name, selector]) => {
        const other = find(selector)?.box ?? null
        return [name, { selector, box: other, gapToCTA: gap(box, other) }]
      })),
      headerItems: headers,
      headerGaps: headers.slice(1).map((item, index) => ({
        between: [headers[index].selector, item.selector], gap: gap(headers[index].box, item.box)
      }))
    }
  }, { cta, related, headerItems, queries })
  if (result.cta) result.cta.href = urlId(result.cta.href)
  return result
}

async function focusPath(page, { key = 'Tab', count = 8 } = {}) {
  const stops = []
  for (let i = 0; i < count; i++) {
    await page.keyboard.press(key)
    stops.push(await page.evaluate(() => {
      const el = document.activeElement
      if (!el) return null
      const box = el.getBoundingClientRect().toJSON()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return {
        tag: el.localName, id: el.id, text: el.innerText?.trim(),
        ariaLabel: el.getAttribute('aria-label'), box, scrollY,
        hitWithin: !!hit && el.contains(hit), hitTag: hit?.localName, hitId: hit?.id
      }
    }))
  }
  return stops
}

function visibleClip(box, viewport, pad) {
  if (!box?.width || !box.height) return null
  if (box.right <= 0 || box.bottom <= 0 || box.left >= viewport.width || box.top >= viewport.height) return null
  const x = Math.max(0, Math.floor(box.left - pad))
  const y = Math.max(0, Math.floor(box.top - pad))
  const width = Math.min(viewport.width, Math.ceil(box.right + pad)) - x
  const height = Math.min(viewport.height, Math.ceil(box.bottom + pad)) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

async function platformFonts(page, chromium, selectors) {
  const unavailable = reason => ({ status: 'unverified', reason })
  if (!chromium) return selectors.map(() => unavailable('Platform font inspection requires Chromium CDP'))
  let session
  try {
    session = await page.context().newCDPSession(page)
    await session.send('DOM.enable')
    await session.send('CSS.enable')
    const { root } = await session.send('DOM.getDocument')
    const faces = []
    for (const selector of selectors) {
      try {
        const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector })
        if (!nodeId) {
          faces.push(unavailable('Target element missing'))
          continue
        }
        const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId })
        faces.push(fonts.length ? { status: 'observed', fonts } : unavailable('Engine reported no rendered text faces'))
      } catch (error) {
        faces.push(unavailable(diagnostic(error, 'Platform font inspection failed')))
      }
    }
    return faces
  } catch (error) {
    return selectors.map(() => unavailable(diagnostic(error, 'Platform font inspection failed')))
  } finally {
    if (session) await session.detach()
  }
}

async function typeCrops(browser, {
  open, targets, outDir, allowedOrigins = [], contextOptions = {}, clips = {}, pad = 16, timeoutMs = 5000
}) {
  const modes = ['loaded', 'blocked', 'no-synthesis']
  const entries = Object.entries(targets)
  const matchedClips = Object.assign(Object.create(null), clips)
  const engine = browser.browserType().name()
  const runs = []
  await fs.mkdir(outDir, { recursive: true })
  const scope = await networkScope(allowedOrigins)
  try {
    for (const mode of modes) {
      const context = await browser.newContext({ ...contextOptions, deviceScaleFactor: 1, ...scope.contextOptions })
      try {
        const page = await context.newPage()
        await scope.verify(page)
        const fontRequests = []
        context.on('request', request => {
          if (request.resourceType() === 'font') fontRequests.push(urlId(request.url()))
        })
        const blockedRequests = []
        if (mode === 'blocked') {
          await context.route('**/*', route => {
            if (route.request().resourceType() !== 'font') return route.fallback()
            blockedRequests.push(urlId(route.request().url()))
            return route.abort()
          })
        }
        await open(page)
        if (mode === 'no-synthesis') {
          await page.addStyleTag({ content: '*, *::before, *::after { font-synthesis: none !important; }' })
        }
        const layout = await page.evaluate(async ({ entries, timeoutMs }) => {
          let timer
          const ready = await Promise.race([
            document.fonts.ready.then(() => true),
            new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs) })
          ])
          clearTimeout(timer)
          return {
            ready, viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY },
            faces: Array.from(document.fonts, ({ family, weight, style, status }) => ({ family, weight, style, status })),
            targets: entries.map(([name, selector]) => {
              const matches = document.querySelectorAll(selector)
              if (matches.length !== 1) return { name, selector, matches: matches.length }
              const el = matches[0]
              const { fontFamily, fontWeight, fontStyle, fontSize, fontSynthesis } = getComputedStyle(el)
              return {
                name, selector, matches: 1, box: el.getBoundingClientRect().toJSON(),
                text: el.innerText, css: { fontFamily, fontWeight, fontStyle, fontSize, fontSynthesis }
              }
            })
          }
        }, { entries, timeoutMs })
        const faces = await platformFonts(page, engine === 'chromium', entries.map(([, selector]) => selector))
        if (mode === 'loaded') {
          for (const target of layout.targets) {
            if (!Object.hasOwn(matchedClips, target.name))
              matchedClips[target.name] = visibleClip(target.box, layout.viewport, pad)
          }
        }
        for (const [index, target] of layout.targets.entries()) {
          target.platformFaces = target.matches === 1 ? faces[index] : {
            status: 'unverified', reason: 'Expected one matching element'
          }
          target.actualWeight = { status: 'unverified', reason: 'Platform face data does not resolve numeric or synthetic weight' }
          const clip = Object.hasOwn(matchedClips, target.name) ? matchedClips[target.name] : null
          if (!clip) continue
          const file = path.join(outDir, `${mode}-${index + 1}.png`)
          try {
            await page.screenshot({ path: file, clip, scale: 'css', animations: 'disabled', timeout: timeoutMs })
            target.crop = file
          } catch (error) {
            target.cropError = diagnostic(error, 'Type crop failed')
          }
        }
        runs.push({ mode, fontRequests, blockedRequests, ...layout })
      } finally {
        await context.close()
      }
    }
  } catch (error) {
    throw Error(diagnostic(error, 'Type measurement failed'))
  } finally {
    await scope.close()
  }
  return { engine, clips: matchedClips, runs }
}

async function heroHidden(page, { hero, file, grayscale = true }) {
  const locator = page.locator(hero)
  const count = await locator.count()
  if (count !== 1) throw new Error(`Expected one hero for "${hero}", found ${count}`)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const element = await locator.elementHandle()
  try {
    const original = await element.evaluate(el => {
      const display = el.style.getPropertyValue('display')
      const priority = el.style.getPropertyPriority('display')
      const hadStyle = el.hasAttribute('style')
      el.style.setProperty('display', 'none', 'important')
      return { display, priority, hadStyle }
    })
    try {
      await page.screenshot({
        path: file, fullPage: true, scale: 'css', animations: 'disabled',
        style: grayscale ? 'html { filter: grayscale(1) !important; }' : undefined
      })
    } finally {
      await element.evaluate((el, { display, priority, hadStyle }) => {
        if (el.style.display !== 'none' || el.style.getPropertyPriority('display') !== 'important') return
        el.style.setProperty('display', display, priority)
        if (!hadStyle && !el.style.length) el.removeAttribute('style')
      }, original)
    }
  } finally {
    await element.dispose()
  }
  return { file, hero, grayscale, viewport: page.viewportSize() }
}

async function sampleInteraction(page, { watch, layer, steps }) {
  const session = await page.evaluate(() => ({
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches, touchPoints: navigator.maxTouchPoints
  }))
  const samples = []
  for (const { label, action, frames = 0 } of steps) {
    const startedMs = await page.evaluate(() => performance.now())
    if (action) await action(page)
    const observed = await page.evaluate(async ({ watch, layer, frames }) => {
      for (let i = 0; i < frames; i++) await new Promise(resolve => requestAnimationFrame(resolve))
      const scope = layer && document.querySelector(layer)
      const focus = document.activeElement
      return {
        observedMs: performance.now(),
        focus: focus && { id: focus.id, tag: focus.localName, text: focus.innerText?.trim() },
        state: Object.fromEntries(Object.entries(watch).map(([name, selector]) => {
          const el = document.querySelector(selector)
          if (!el) return [name, null]
          const css = getComputedStyle(el)
          return [name, {
            text: el.innerText, value: el.value, checked: el.checked, href: el.getAttribute('href'),
            aria: Object.fromEntries(['pressed', 'selected', 'checked', 'expanded', 'valuenow']
              .map(key => [key, el.getAttribute(`aria-${key}`)])),
            display: css.display, visibility: css.visibility, opacity: css.opacity, transform: css.transform,
            box: el.getBoundingClientRect().toJSON()
          }]
        })),
        animations: scope ? scope.getAnimations({ subtree: true }).map(animation => ({
          name: animation.animationName ?? animation.transitionProperty ?? animation.id,
          currentTime: animation.currentTime, playState: animation.playState,
          progress: animation.effect?.getComputedTiming().progress
        })) : null
      }
    }, { watch, layer, frames })
    for (const state of Object.values(observed.state))
      if (state) state.href = urlId(state.href)
    samples.push({ label, startedMs, ...observed })
  }
  return { ...session, samples }
}

module.exports = { boundaryViewports, layoutFacts, focusPath, typeCrops, heroHidden, sampleInteraction }
