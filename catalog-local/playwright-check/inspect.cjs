// Capture readiness and keyboard evidence. No clicks or form submissions.
async function ready(page) {
  await page.evaluate(async () => {
    const start = scrollY
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const fonts = () => Promise.race([document.fonts.ready, wait(5000)])
    await fonts()
    for (let i = 0; i < 24; i++) {
      scrollTo({ top: i * innerHeight * .8, behavior: 'instant' })
      await wait(75)
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1) break
    }
    scrollTo({ top: start, behavior: 'instant' })
    await Promise.all([fonts(), Promise.race([wait(4000),
      Promise.all([...document.images].map(im => im.decode().catch(() => {})))])])
    await wait(200)
  })
}

async function tabCheck(page) {
  const blocked = []
  const seen = await page.evaluateHandle(() => new Set())
  try {
    for (let i = 0; i <= 40; i++) {
      await page.keyboard.press('Tab')
      const result = await page.evaluate(async seen => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const el = document.activeElement
        if (!el || el === document.body) return 'end'
        if (seen.has(el)) return 'repeat'
        seen.add(el)
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return el.contains(hit) || [...(el.labels || [])].some(l => l.contains(hit))
          ? null : { target: el.id || el.tagName, top: r.top, covering: hit?.tagName }
      }, seen)
      if (result === 'end') return { visited: i, blocked }
      if (result === 'repeat') return { visited: i, blocked, repeated: true }
      if (i === 40) return { visited: i, truncated: true, blocked }
      if (result) blocked.push(result)
    }
  } finally {
    await seen.dispose()
  }
}

function findings(r, { selector, tolerance, firstTolerance = tolerance, publicRoute }) {
  const issues = []
  if (r.media?.some(m => m.fit === 'fill' && m.stretch >= .2 && Math.min(...m.box) >= 128))
    issues.push('imageStretch')
  for (const key of ['errors','requests','duplicateIds','brokenImages','brokenAnchors'])
    if (r[key].length) issues.push(key)
  if (r.overflowPx) issues.push('overflow')
  if (r.viewportMismatch) issues.push('viewport')
  if (!r.rendered || !r.fontsReady) issues.push('render')
  if (selector && r.actions.some(a => a.inView && a.enabled && a.centreReachable) &&
      !r.actions.some(a => a.inView && a.enabled && a.centreReachable && !(a.bottomClearance < 4)))
    issues.push('tightPrimaryAction')
  if (selector && !r.actions.some(a => a.inView && a.centreReachable && a.enabled)) issues.push('primaryAction')
  if (r.focus?.blocked.length) issues.push('focus')
  if (r.focus?.truncated) issues.push('focusIncomplete')
  if (r.axe?.violations.length) issues.push('axe')
  if (changedPairs(r, tolerance, firstTolerance).length) issues.push('visualChange')
  if (publicRoute && (!r.title.trim() || !r.seo.description || r.seo.h1 !== 1 ||
      !r.seo.canonical || r.seo.noindex || r.seo.invalidJsonLd || !r.seo.language)) issues.push('seo')
  return issues
}

// Runs in the browser. Measure the CSS content box before transforms and ancestor clips.
function imageGeometry() {
  const rows = []
  for (const [index, image] of [...document.images].entries()) {
    const style = getComputedStyle(image)
    if (!image.getClientRects().length || style.visibility !== 'visible') continue
    const px = key => parseFloat(style[key]) || 0
    const w = image.clientWidth - px('paddingLeft') - px('paddingRight')
    const h = image.clientHeight - px('paddingTop') - px('paddingBottom')
    const { naturalWidth: x, naturalHeight: y } = image
    if (Math.min(w, h, x, y) <= 0) continue
    const fit = style.objectFit
    const ratio = (w / h) / (x / y)
    const loss = 1 - Math.min(ratio, 1 / ratio)
    const manual = []
    for (let p = image; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (p === image && [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius,
        s.borderBottomRightRadius].some(r => parseFloat(r) > 0)) manual.push('check rounded corners')
      if (s.clipPath !== 'none' || s.transform !== 'none' || [s.scale, s.rotate, s.translate].some(v => v && v !== 'none') || s.maskImage !== 'none' ||
          (p !== image && p !== document.documentElement && p !== document.body && /hidden|clip|scroll|auto/.test(s.overflow))) {
        manual.push('check clipping or transforms')
        break
      }
    }
    if (fit === 'none') manual.push('check intrinsic clipping')
    rows.push({ index, source: image.currentSrc || image.src, natural: [x, y], box: [w, h],
      fit, position: style.objectPosition, manual,
      crop: fit === 'cover' ? loss : 0, stretch: fit === 'fill' ? loss : 0 })
  }
  return rows
}

function changedPairs(row, tolerance, firstTolerance = tolerance) {
  return ['diff', 'firstDiff'].filter(key =>
    row[key]?.dimensionsChanged || row[key]?.fraction > (key === 'firstDiff' ? firstTolerance : tolerance))
}

function advisories(media) {
  return media.flatMap(row => {
    const label = 'check image ' + row.index + ' (' + row.box.join('x') + ') '
    if (row.crop > .001 && row.crop * Math.min(...row.box) > 1) return [label + 'cover crop ' + (row.crop * 100).toFixed(1) + '% (advisory)']
    if (row.stretch >= .05 && Math.min(...row.box) >= 32)
      return [label + 'aspect mismatch ' + Math.round(row.stretch * 100) + '% (advisory)']
    return []
  })
}

function mediaChanges(before, after) {
  const prior = new Map(before.map(m => [m.index, m]))
  const changed = []
  for (const m of after) {
    const old = prior.get(m.index)
    if (!old || JSON.stringify(old) !== JSON.stringify(m)) changed.push(m.index)
    prior.delete(m.index)
  }
  return { changed, removed: [...prior.keys()] }
}

module.exports = { ready, tabCheck, findings, imageGeometry, advisories, changedPairs, mediaChanges }
