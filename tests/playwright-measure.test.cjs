const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { test } = require('node:test')
const { urlId } = require('../catalog-local/playwright-check/privacy.cjs')
const {
  boundaryViewports, layoutFacts, focusPath, typeCrops, heroHidden, sampleInteraction
} = require('../catalog-local/playwright-check/measure.cjs')

test('boundary probes include crossed neighbours and the baseline', () => {
  const base = { width: 420, height: 340 }
  const views = boundaryViewports(base, { widths: [400, 400], heights: [300] })
  assert.equal(views.length, 16)
  assert.deepEqual(views[0], base)
  for (const width of [399, 400, 401])
    for (const height of [299, 300, 301])
      assert.ok(views.some(view => view.width === width && view.height === height))
  assert.deepEqual(boundaryViewports({ width: 2, height: 2 }, { heights: [1] }), [
    { width: 2, height: 2 }, { width: 2, height: 1 }
  ])
  assert.throws(() => boundaryViewports(base, { widths: [-1] }), RangeError)
})

const enabled = process.env.RUN_BROWSER_TESTS === '1'
test('optional measurements on a local Chromium fixture', { skip: !enabled }, async t => {
  const tools = path.join(os.homedir(), '.ai-dev-workflow', 'tools', 'playwright-check', 'node_modules')
  const { chromium } = require(path.join(tools, 'playwright'))
  const font = await fs.readFile(path.join(__dirname, '..', 'catalog-local', 'talking-head-recut',
    'assets', 'fonts', 'Inter-400-latin.woff2'))
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'pw-measure-'))
  t.after(() => fs.rm(out, { recursive: true, force: true }))

  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/font-secret.woff2?')) {
      response.writeHead(200, { 'Content-Type': 'font/woff2' })
      response.end(font)
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>
        @font-face { font-family: Fixture; src: url(/font-secret.woff2?key=fixture-font-secret); font-weight: 400; }
        body { margin: 0; font: 18px Fixture, serif; }
        header { display: flex; gap: 24px; height: 48px; align-items: center; padding-inline: 16px; }
        #hero { position: relative; height: 310px; padding: 0 20px; background: #fbede4; }
        h1 { margin: 0; padding-top: 18px; font-size: 30px; }
        #primary { position: absolute; top: 150px; left: 20px; height: 28px; }
        #media { position: absolute; top: 80px; right: 20px; width: 100px; height: 70px; background: #965; }
        #cover { display: none; position: absolute; top: 146px; left: 12px; width: 120px; height: 40px; }
        @media (max-width: 400px) and (max-height: 300px) { #cover { display: block; } }
        #detail { height: 480px; padding: 16px; }
        #result { transition: opacity 900ms linear; }
        @media (prefers-reduced-motion: reduce) { #result { transition: none; } }
      </style>
      <header><a id="brand" href="/">Home</a><a id="menu" href="#detail">Details</a></header>
      <main>
        <section id="hero" style="display: block !important">
          <h1>Choose a direction</h1><p id="intro">Compare what changes.</p>
          <a id="primary" href="#detail">Continue</a><div id="media"></div><div id="cover"></div>
        </section>
        <section id="detail">
          <button id="first" aria-pressed="true">First</button>
          <button id="second" aria-pressed="false">Second</button>
          <output id="result">First</output>
        </section>
      </main>
      <script>
        const first = document.querySelector('#first')
        const second = document.querySelector('#second')
        const result = document.querySelector('#result')
        for (const button of [first, second]) {
          button.addEventListener('click', () => {
            first.setAttribute('aria-pressed', String(button === first))
            second.setAttribute('aria-pressed', String(button === second))
            result.textContent = button.textContent
            result.style.opacity = button === first ? '1' : '.45'
          })
        }
      </script>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const open = page => page.goto(url)

  await t.test('rendered faces and CSS-pixel crops share coordinates for every mode', async () => {
    const type = await typeCrops(browser, {
      open, outDir: out, allowedOrigins: [new URL(url).origin], contextOptions: { viewport: { width: 390, height: 300 } },
      targets: { headline: 'h1', body: '#intro', action: '#primary' }
    })
    assert.equal(type.engine, 'chromium')
    assert.deepEqual(type.runs.map(run => run.mode), ['loaded', 'blocked', 'no-synthesis'])
    const [loaded, blocked, noSynthesis] = type.runs
    const fontId = urlId(`${url}font-secret.woff2?key=fixture-font-secret`)
    assert.ok(loaded.fontRequests.includes(fontId))
    assert.deepEqual(blocked.blockedRequests, [fontId])
    assert.doesNotMatch(JSON.stringify(type), /font-secret/)
    for (const target of loaded.targets) {
      assert.ok(target.platformFaces.fonts.some(face => face.isCustomFont && face.glyphCount > 0))
    }
    assert.equal(blocked.targets[0].platformFaces.status, 'observed')
    assert.ok(blocked.targets[0].platformFaces.fonts.every(face => !face.isCustomFont))
    assert.equal(noSynthesis.targets[0].css.fontSynthesis, 'none')
    assert.equal(noSynthesis.targets[0].css.fontWeight, '700')
    assert.equal(noSynthesis.targets[0].actualWeight.status, 'unverified')
    for (const run of type.runs) for (const target of run.targets) {
      const png = await fs.readFile(target.crop)
      assert.equal(png.readUInt32BE(16), type.clips[target.name].width)
      assert.equal(png.readUInt32BE(20), type.clips[target.name].height)
    }
  })

  await t.test('layout coordinates, obstruction, real focus and hero-hidden capture', async () => {
    const page = await browser.newPage({ viewport: { width: 401, height: 300 } })
    try {
      await open(page)
      const query = '(max-width: 400px) and (max-height: 300px)'
      const selectors = {
        cta: '#primary', related: { header: 'header', image: '#media' },
        headerItems: ['#brand', '#menu'], queries: [query]
      }
      const clear = await layoutFacts(page, selectors)
      assert.equal(clear.cta.hitWithin, true)
      assert.deepEqual(clear.cta.clearance, {
        top: 198, right: 401 - clear.cta.box.right, bottom: 74, left: 20
      })
      assert.equal(clear.related.header.gapToCTA.y, 150)
      assert.equal(clear.headerGaps[0].gap.x, 24)
      await page.setViewportSize({ width: 400, height: 300 })
      const obscured = await layoutFacts(page, selectors)
      assert.equal(obscured.media[query], true)
      assert.equal(obscured.cta.hitWithin, false)
      assert.equal(obscured.cta.hit.id, 'cover')
      await page.setViewportSize({ width: 400, height: 301 })
      assert.equal((await layoutFacts(page, selectors)).cta.hitWithin, true)
      assert.deepEqual((await focusPath(page, { count: 3 })).map(stop => stop.id), ['brand', 'menu', 'primary'])
      const full = await page.screenshot({ fullPage: true })
      const hidden = await heroHidden(page, { hero: '#hero', file: path.join(out, 'hero-hidden.png') })
      const png = await fs.readFile(hidden.file)
      assert.equal(full.readUInt32BE(20) - png.readUInt32BE(20), 310)
      assert.equal(await page.locator('#hero').getAttribute('style'), 'display: block !important;')
    } finally {
      await page.close()
    }
  })

  await t.test('live results survive keyboard and touchscreen reversals in both motion modes', async () => {
    for (const [touch, reduce] of [[false, false], [true, false], [false, true], [true, true]]) {
      const page = await browser.newPage({ hasTouch: touch, reducedMotion: reduce ? 'reduce' : 'no-preference' })
      try {
        await open(page)
        for (let i = 0; i < 4; i++) await page.keyboard.press('Tab')
        const to = selector => touch
          ? p => p.locator(selector).tap()
          : async p => {
              await p.keyboard.press(selector === '#first' ? 'Shift+Tab' : 'Tab')
              await p.keyboard.press('Enter')
            }
        const trace = await sampleInteraction(page, {
          watch: { first: '#first', second: '#second', result: '#result', next: '#primary' }, layer: '#result',
          steps: [
            { label: 'before' }, { label: 'start', action: to('#second') }, { label: 'mid', frames: 2 },
            { label: 'reverse', action: to('#first') }, { label: 'repeat', action: to('#second') },
            {
              label: 'settled',
              action: p => p.locator('#result').evaluate(el =>
                Promise.allSettled(el.getAnimations().map(animation => animation.finished)))
            }
          ]
        })
        assert.equal(trace.reducedMotion, reduce)
        assert.equal(trace.touchPoints > 0, touch)
        const [before, start, mid, reverse, repeat, settled] = trace.samples
        assert.deepEqual(trace.samples.map(sample => sample.state.result.text),
          ['First', 'Second', 'Second', 'First', 'Second', 'Second'])
        assert.ok(before.observedMs <= start.startedMs && start.observedMs < mid.observedMs)
        assert.equal(mid.animations.some(animation => animation.playState === 'running'), !reduce)
        assert.equal(reverse.state.first.aria.pressed, 'true')
        assert.equal(repeat.focus.id, 'second')
        assert.equal(repeat.state.next.href, urlId('#detail'))
        assert.equal(settled.state.result.opacity, '0.45')
        assert.ok(settled.animations.every(animation => animation.playState !== 'running'))
      } finally {
        await page.close()
      }
    }
  })
})
