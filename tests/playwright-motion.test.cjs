const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const launch = require('../catalog-local/playwright-check/launch.cjs')
const { scrollEvidence, motionEvidence } = require('../catalog-local/playwright-check/motion.cjs')

test('invalid sampling limits fail before browser work', async () => {
  for (const stops of [[0, 1, 1], [1], [0, NaN, 1], [0, , 1], [0, 0.8, 0.4, 1], Array(22).fill(0)])
    await assert.rejects(scrollEvidence(null, { stops }), RangeError)
  await assert.rejects(scrollEvidence(null, { maxAttempts: 0 }), RangeError)
  await assert.rejects(motionEvidence(null, { durationMs: 200, jumpPx: 0 }), RangeError)
})

const engines = process.env.CHECK_ENGINE ? [process.env.CHECK_ENGINE] : ['chromium', 'firefox', 'webkit']
for (const engine of engines) test('live motion and scroll: ' + engine, {
  skip: process.env.RUN_BROWSER_TESTS !== '1', timeout: 120000
}, async t => {
  const modules = path.join(os.homedir(), '.ai-dev-workflow/tools/playwright-check/node_modules')
  const driver = require(path.join(modules, 'playwright'))[engine]
  const { PNG } = require(path.join(modules, 'pngjs'))
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'motion-qa-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const browser = await launch(driver, engine, 120000)
  t.after(() => browser.close())
  const viewport = { width: 390, height: 520 }
  for (const mode of ['no-preference', 'reduce']) {
    const page = await browser.newPage({ viewport, reducedMotion: mode })
    try {
      await page.setContent(`<!doctype html><style>
        body { margin:0 } #dot { background:red;width:40px;height:40px;transition:transform 1.6s linear }
        #dot.move { transform:translateX(280px) }
        @media(prefers-reduced-motion:reduce){#dot{transition:none}}
        </style><div id="dot"></div><button onclick="document.querySelector('#dot').classList.toggle('move')">Move</button>`)
      const result = await motionEvidence(page, {
        selector: '#dot', outDir: path.join(root, mode), durationMs: 1850, jumpPx: 90,
        action: p => p.locator('button').press('Enter')
      })
      assert.equal(result.engine, engine)
      assert.equal(result.reducedMotion, mode === 'reduce')
      if (mode === 'no-preference' && result.middleEvidence === 'unverified')
        console.log(engine, 'missed middle', JSON.stringify(result.middle), result.complete)
      assert.equal(result.middleEvidence, mode === 'reduce' ? 'unverified' : 'activity-observed')
      assert.ok(result.complete && result.samples.length > 5)
      assert.equal(result.start.before.x, 0)
      assert.equal(result.end.after.x, 280)
      // Inspect real PNG pixels independently of animation metadata.
      const png = PNG.sync.read(await fs.readFile(result.middle.file))
      const redAt = x => {
        const i = (20 * png.width + x) * 4
        return png.data[i] > 240 && png.data[i + 1] < 10 && png.data[i + 2] < 10
      }
      assert.ok(result.inputChange.gapMs >= 0)
      if (mode === 'reduce') {
        assert.equal(result.inputChange.distance, 280)
        assert.ok(result.samples.every(sample => sample.x === 280))
        assert.ok(redAt(300))
      }
      else assert.ok(Array.from({ length: 240 }, (_, x) => x + 40).some(redAt))
      console.log(engine, mode, result.middleEvidence, result.samples.length, 'samples, max gap', result.maxGapMs)
    } finally {
      await page.close()
    }
  }
  const page = await browser.newPage({ viewport })
  try {
    await page.setContent('<!doctype html><div id="jump" style="width:25px;height:25px;background:blue"></div>')
    const jump = await motionEvidence(page, {
      selector: '#jump', outDir: path.join(root, 'jump'), durationMs: 800, jumpPx: 80,
      action: p => p.evaluate(() => { setTimeout(() => { document.querySelector('#jump').style.marginLeft = '160px' }, 350) })
    })
    assert.ok(jump.jumps.some(j => j.distance === 160))
    console.log(engine, 'seeded jump', jump.jumps.map(j => j.distance))
    assert.equal(jump.middleEvidence, 'unverified')
    // Two different unnamed animations must not impersonate a single moving one.
    const frozen = await motionEvidence(page, {
      selector: '#jump', outDir: path.join(root, 'frozen'), durationMs: 400, jumpPx: 80,
      action: p => p.locator('#jump').evaluate(el => {
        for (const [key, offset] of [['opacity', 250], ['marginTop', 750]]) {
          const animation = el.animate({ [key]: key === 'opacity' ? [1, 0.8] : ['0px', '10px'] }, 1000)
          animation.playbackRate = 0
          animation.currentTime = offset
        }
      })
    })
    const animations = frozen.middle.before.animations
    assert.equal(animations.length, 2)
    assert.notEqual(animations[0].identity, animations[1].identity)
    assert.notEqual(animations[0].progress, animations[1].progress)
    assert.equal(frozen.middleEvidence, 'unverified')
    const scroll = (name, options) => scrollEvidence(page, { outDir: path.join(root, name), settleMs: 120, ...options })
    await page.setContent('<body style="margin:0;height:4520px;background:linear-gradient(red,blue)">')
    await page.evaluate(() => {
      window.pathSeen = []
      window.onscroll = () => window.pathSeen.push(scrollY)
    })
    const tour = await scroll('tour', { stops: [0, 0.25, 0.5, 0.75, 1], stepped: true })
    assert.equal(tour.coverage, 'observed')
    assert.deepEqual(tour.missedStops, [])
    assert.deepEqual(tour.shots.map(s => s.after.y), [0, 1000, 2000, 3000, 4000])
    assert.ok(tour.shots[1].steps > 1)
    assert.ok(await page.evaluate(() => pathSeen.some(y => y > 0 && y < 1000)))
    await page.setContent('<body>short</body>')
    const short = await scroll('short')
    assert.equal(short.shots.length, 1)
    assert.ok(short.bottomObserved)
    await assert.rejects(scroll('short'), { code: 'EEXIST' })
    await page.setContent(`<!doctype html><style>body{margin:0;height:1200px}header{position:fixed;top:0;height:48px;width:100%;background:red}</style>
      <header>Fixed</header><script>
      window.onscroll = () => {
        if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1)
          setTimeout(() => document.body.style.height = '1800px', 60)
      }</script>`)
    const growing = await scroll('growing')
    assert.equal(growing.initial.height, 1200)
    assert.equal(growing.final.height, 1800)
    assert.ok(growing.bottomObserved && growing.shots.at(-1).reached)
    assert.equal(growing.coverage, 'unverified')
    assert.deepEqual(growing.missedStops, [0, 0.5])
    const settled = await scroll('settled')
    assert.equal(settled.coverage, 'observed')
    assert.deepEqual(settled.shots.map(s => s.after.y), [0, 640, 1280])
    assert.ok(growing.shots.some(s => s.sameAsPrevious))
    assert.equal(growing.shots.at(-1).duplicateOf, 0)
    assert.equal(growing.shots.at(-1).after.y, 1280)
    await page.evaluate(() => {
      window.onscroll = () => {
        if (scrollY + innerHeight >= document.documentElement.scrollHeight - 1)
          document.body.style.height = (document.body.offsetHeight + 200) + 'px'
      }
    })
    const endless = await scroll('endless', { maxAttempts: 2 })
    assert.equal(endless.bottomObserved, false)
    assert.equal(endless.coverage, 'unverified')
    assert.equal(short.coverage, 'observed')
    assert.equal(endless.shots.length, 4)
    console.log(engine, 'height', growing.initial.height, growing.final.height, 'final y', growing.final.y,
      'endless bottom', endless.bottomObserved)
    await page.setContent(`<!doctype html><style>body{margin:0;height:1500px}header{position:fixed;inset:0 0 auto;height:70px;background:white}</style>
      <button id="action">Action</button><header id="bar">Fixed</header>`)
    const { layoutFacts } = require('../catalog-local/playwright-check/measure.cjs')
    await page.evaluate(() => window.scrollTo(0, 0))
    const facts = await layoutFacts(page, { cta: '#action' })
    assert.equal(facts.scroll.y, 0)
    assert.equal(facts.cta.hitWithin, false)
    assert.equal(facts.cta.hit.id, 'bar')
    await page.evaluate(() => {
      document.querySelector('#action').style.cssText = 'position:absolute;top:990px'
    })
    const covered = await scroll('covered')
    assert.equal(covered.coverage, 'observed')
    const scrolled = await layoutFacts(page, { cta: '#action' })
    assert.equal(scrolled.scroll.y, covered.final.y)
    assert.equal(scrolled.scroll.y, 980)
    assert.equal(scrolled.cta.hit.id, 'bar')
    assert.equal(scrolled.cta.hitWithin, false)
    await page.evaluate(() => {
      window.onscroll = () => window.scrollTo(0, 0)
      window.scrollTo(0, 0)
    })
    const blocked = await scroll('blocked', { maxAttempts: 1 })
    assert.equal(blocked.coverage, 'unverified')
    assert.equal(blocked.shots.at(-1).targetY, 980)
    assert.equal(blocked.shots.at(-1).after.y, 0)
    assert.equal(blocked.shots.at(-1).reached, false)
  } finally {
    await page.close()
  }
})
