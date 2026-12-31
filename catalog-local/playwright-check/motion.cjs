// Live evidence is opt-in. Never disable animations or alter the page's motion preference.
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')

async function session(page, outDir) {
  const info = await page.evaluate(() => ({
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    viewport: { width: innerWidth, height: innerHeight }
  }))
  await fs.mkdir(outDir, { recursive: true })
  return { ...info, engine: page.context().browser()?.browserType().name() ?? 'unknown' }
}

async function capture(page, outDir, name, read) {
  const before = await read()
  const bytes = await page.screenshot({ animations: 'allow', scale: 'css', timeout: 5000 })
  // WebKit can finish the PNG within one timeline tick. Allow one full frame
  // before reading progress again, with a bound for throttled/background pages.
  if (name === 'middle') await page.evaluate(() => new Promise(resolve => {
    const timer = setTimeout(resolve, 100)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    }))
  }))
  const after = await read()
  const file = path.join(outDir, name + '.png')
  await fs.writeFile(file, bytes, { flag: 'wx' })
  return { before, after, file, sha256: createHash('sha256').update(bytes).digest('hex') }
}

async function position(page) {
  return page.evaluate(() => {
    const root = document.scrollingElement
    const maxY = Math.max(0, root.scrollHeight - root.clientHeight)
    return { y: scrollY, height: root.scrollHeight, maxY, bottom: Math.abs(maxY - scrollY) <= 1 }
  })
}

async function scrollEvidence(page, { outDir, settleMs = 250, maxAttempts = 4, stops = [0, 0.5, 1], stepped = false }) {
  if (!Array.isArray(stops) || stops.length < 2 || stops.length > 21 ||
      stops[0] !== 0 || stops.at(-1) !== 1 || typeof stepped !== 'boolean')
    throw new RangeError('Expected 2 to 21 ordered stops from 0 to 1 and a boolean stepped flag')
  stops = Array.from(stops)
  if (stops.some((x, i) => !Number.isFinite(x) || (i > 0 && x <= stops[i - 1])))
    throw new RangeError('Stops must increase strictly')
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20 ||
      !Number.isInteger(settleMs) || settleMs < 1 || settleMs > 10000)
    throw new RangeError('Expected 1 to 20 attempts and 1 to 10000 ms settling time')
  const info = await session(page, outDir)
  const initial = await position(page)
  const shots = []
  const wait = () => page.waitForTimeout(settleMs)
  async function visit(fraction) {
    const targetY = Math.round((await position(page)).maxY * fraction)
    // Stepping adapted from Scrolltide scrollshot (MIT). See NOTICE.txt.
    // Sample intermediate positions for scroll-driven effects. Bound both work and wait time.
    const steps = await page.evaluate(async ({ targetY, stepped }) => {
      const start = scrollY
      const count = stepped ? Math.min(60, Math.max(1,
        Math.ceil(Math.abs(targetY - start) * 2 / Math.max(1, innerHeight)))) : 1
      for (let i = 1; i <= count; i++) {
        window.scrollTo({ top: start + (targetY - start) * i / count, behavior: 'instant' })
        if (stepped) await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Scroll frame timeout')), 500)
          requestAnimationFrame(() => requestAnimationFrame(() => {
            clearTimeout(timeout)
            resolve()
          }))
        })
      }
      return count
    }, { targetY, stepped })
    await wait()
    const shot = await capture(page, outDir, 'scroll-' + shots.length, () => position(page))
    const reached = [shot.before, shot.after].every(p => Math.abs(p.y - targetY) <= 1)
    const duplicate = shots.findIndex(s => s.sha256 === shot.sha256)
    shots.push({ fraction, steps, targetY, reached, duplicateOf: duplicate < 0 ? null : duplicate,
      sameAsPrevious: shots.at(-1)?.sha256 === shot.sha256, ...shot })
    return shot
  }
  let shot = await visit(0)
  if (shot.after.maxY > 0) {
    for (const fraction of stops.slice(1)) shot = await visit(fraction)
  }
  for (let attempt = 1; ; attempt++) {
    await wait()
    const final = await position(page)
    const bottomObserved = [shot.before, shot.after, final].every(p =>
      p.bottom && p.height === final.height && p.maxY === final.maxY)
    if (bottomObserved || attempt === maxAttempts) {
      // A newly reached footer cannot certify earlier stops against a changed scroll range.
      const missedStops = stops.filter(fraction => {
        const expected = Math.round(final.maxY * fraction)
        return !shots.some(s => s.reached && [s.before, s.after].every(p =>
          p.maxY === final.maxY && Math.abs(p.y - expected) <= 1))
      })
      const covered = bottomObserved && !missedStops.length && shots.every(s => s.reached)
      return { ...info, initial, shots, final, bottomObserved, settleMs, stepped, stops, missedStops,
        coverage: covered ? 'observed' : 'unverified' }
    }
    shot = await visit(1)
  }
}

async function motionEvidence(page, { selector, action, outDir, durationMs, jumpPx }) {
  if (!Number.isInteger(durationMs) || durationMs < 100 || durationMs > 30000 ||
      !Number.isFinite(jumpPx) || jumpPx <= 0)
    throw new RangeError('Supply 100 to 30000 ms and a positive per-sample movement budget')
  const info = await session(page, outDir)
  const target = await page.locator(selector).elementHandle({ timeout: 5000 })
  let identities
  try {
    // Names can be empty, repeated or reused by replacement animations.
    identities = await target.evaluateHandle(() => new Map())
    const read = () => target.evaluate((el, ids) => {
      if (!el.isConnected) throw new Error('Motion target was replaced')
      const box = el.getBoundingClientRect()
      const css = getComputedStyle(el)
      const visible = box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 &&
        box.top < innerHeight && box.left < innerWidth && css.visibility === 'visible' && +css.opacity > 0
      const animations = el.getAnimations()
      for (const a of animations) if (!ids.has(a)) ids.set(a, ids.size)
      return {
        ms: performance.now(), visible, x: box.x, y: box.y, opacity: css.opacity,
        animations: animations.map(a => ({
          identity: ids.get(a),
          name: a.animationName ?? a.transitionProperty ?? a.id,
          state: a.playState, progress: a.effect?.getComputedTiming().progress
        }))
      }
    }, identities)
    const start = await capture(page, outDir, 'before', read)
    const beforeInput = await read()
    await action(page)
    // Sample the DOM independently of screenshot latency. Gaps are evidence limits, not dropped frames.
    const sampling = target.evaluate((el, durationMs) => new Promise(resolve => {
      const samples = []
      const start = performance.now()
      let id
      const timer = setTimeout(() => {
        cancelAnimationFrame(id)
        resolve({ samples, complete: false })
      }, durationMs + 1000)
      function tick() {
        if (!el.isConnected) {
          clearTimeout(timer)
          return resolve({ samples, complete: false })
        }
        const { x, y } = el.getBoundingClientRect()
        const ms = performance.now()
        samples.push({ ms, x, y })
        if (ms - start < durationMs) id = requestAnimationFrame(tick)
        else {
          clearTimeout(timer)
          resolve({ samples, complete: true })
        }
      }
      tick()
    }), durationMs)
    const [trace, middle] = await Promise.all([
      sampling, page.waitForTimeout(durationMs / 2).then(() => capture(page, outDir, 'middle', read))
    ])
    const end = await capture(page, outDir, 'after', read)
    // This interval includes actionability waits. It is not a single rendered frame.
    const first = trace.samples[0]
    const inputChange = first ? {
      beforeInput, gapMs: first.ms - beforeInput.ms,
      distance: Math.hypot(first.x - beforeInput.x, first.y - beforeInput.y)
    } : null
    const jumps = []
    let maxGapMs = 0
    for (let i = 1; i < trace.samples.length; i++) {
      const a = trace.samples[i - 1], b = trace.samples[i]
      const distance = Math.hypot(b.x - a.x, b.y - a.y)
      const gapMs = b.ms - a.ms
      maxGapMs = Math.max(maxGapMs, gapMs)
      if (distance > jumpPx) jumps.push({ index: i, distance, gapMs })
    }
    const active = a => a.state === 'running' && a.progress > 0 && a.progress < 1
    const bracketed = trace.complete && middle.before.visible && middle.after.visible &&
      middle.before.animations.some(a => active(a) && middle.after.animations.some(b =>
        b.identity === a.identity && active(b) && a.progress !== b.progress))
    return { ...info, selector, durationMs, jumpPx, start, middle, end, ...trace, inputChange, jumps, maxGapMs,
      middleEvidence: bracketed ? 'activity-observed' : 'unverified' }
  } finally {
    await Promise.all([target.dispose(), identities?.dispose()])
  }
}

module.exports = { motionEvidence, scrollEvidence }
