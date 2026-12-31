const test = require('node:test')
const assert = require('node:assert/strict')
const { findings, advisories, changedPairs, mediaChanges } = require('../catalog-local/playwright-check/inspect.cjs')

const page = {
  errors: [], requests: [], duplicateIds: [], brokenImages: [], brokenAnchors: [],
  overflowPx: 0, rendered: true, fontsReady: true,
  title: 'Demo', seo: { description: true, h1: 1, canonical: true, language: 'en' },
  actions: [{ inView: true, enabled: true, centreReachable: true }]
}
const run = (changes, options = {}) => findings({ ...page, ...changes },
  { selector: '.primary', tolerance: 0, ...options })

test('a shortcut can satisfy the first screen requirement', () => {
  assert.deepEqual(run({ actions: [{ inView: false }, ...page.actions] }), [])
  for (const actions of [[], [{ inView: true, enabled: true, centreReachable: false }],
    [{ ...page.actions[0], enabled: false }]]) {
    assert.deepEqual(run({ actions }), ['primaryAction'])
  }
})

test('visual changes respect the declared noise budget but never ignore resizing', () => {
  assert.deepEqual(run({ diff: { fraction: .001 } }, { tolerance: .001 }), [])
  assert.deepEqual(run({ diff: { fraction: .0011 } }, { tolerance: .001 }), ['visualChange'])
  assert.deepEqual(run({ diff: { dimensionsChanged: true } }), ['visualChange'])
})

test('public checks do not demand indexing a preview', () => {
  const seo = { ...page.seo, noindex: true }
  assert.deepEqual(run({ seo }), [])
  assert.deepEqual(run({ seo }, { publicRoute: true }), ['seo'])
})

test('defects cannot be hidden by a zero pixel difference', () => {
  const issues = run({ diff: { fraction: 0 }, rendered: false, errors: ['boom'],
    focus: { blocked: [{}] }, axe: { violations: [{}] }, overflowPx: 1 })
  for (const key of ['render', 'errors', 'focus', 'axe', 'overflow']) assert.ok(issues.includes(key))
})

test('a narrow viewport fallback and an incomplete focus walk require review', () => {
  assert.deepEqual(run({ viewportMismatch: true }), ['viewport'])
  assert.deepEqual(run({ focus: { blocked: [], truncated: true } }), ['focusIncomplete'])
})

test('first screen changes count independently of full page size', () => {
  const base = { diff: { dimensionsChanged: true } }
  assert.deepEqual(run({ firstDiff: { fraction: 0.02 } }), ['visualChange'])
  assert.deepEqual(run({ firstDiff: { fraction: 0.02 } }, { tolerance: 0.02 }), [])
  assert.deepEqual(run({ ...base, firstDiff: { dimensionsChanged: true } }), ['visualChange'])
  assert.deepEqual(run({ firstDiff: { dimensionsChanged: true } }), ['visualChange'])
})

test('media evidence separates cropping from distortion and skips unmeasurable images', t => {
  const { imageGeometry } = require('../catalog-local/playwright-check/inspect.cjs')
  const image = fit => ({
    naturalWidth: 200, naturalHeight: 100, clientWidth: 110, clientHeight: 100,
    getClientRects: () => [{}], objectFit: fit, visibility: 'visible',
    paddingLeft: '10px', clipPath: 'none', transform: 'none', maskImage: 'none'
  })
  const images = [image('fill'), image('cover'), image('contain'),
    { ...image('cover'), naturalWidth: 0 }, { ...image('fill'), visibility: 'hidden' }]
  images[0].borderTopRightRadius = '15%'
  images[1].objectPosition = '15% 80%'
  images[1].scale = '.5'
  images[2].clientWidth = 111
  images[2].paddingLeft = '10.5px'
  images[2].parentElement = { ...image('fill'), overflow: 'hidden' }
  t.after(() => { delete global.document; delete global.getComputedStyle })
  global.document = { images }
  global.getComputedStyle = x => x
  const rows = imageGeometry()
  assert.deepEqual(rows.map(r => [r.crop, r.stretch]), [[0, .5], [.5, 0], [0, 0]])
  assert.ok(rows[0].manual.includes('check rounded corners'))
  assert.equal(rows[2].manual.length, 1)
  assert.equal(rows[1].manual.length, 1)
  assert.equal(rows[1].position, '15% 80%')
  assert.equal(rows[2].box[0], 100.5)
})

test('media thresholds distinguish small controls and severe large image stretching', () => {
  const warnings = (stretch, size = 100) => advisories([{ index: 0, stretch, box: [size, size] }])
  assert.equal(warnings(.04999).length, 0)
  assert.equal(warnings(.05).length, 1)
  assert.equal(warnings(.06, 16).length, 0)
  const crop = (size, value) => advisories([{ box: [size, size], crop: value }]).length
  assert.equal(crop(2000, .001), 0)
  assert.equal(crop(2000, .00101), 1)
  assert.equal(crop(100, .009), 0)
  assert.equal(crop(100, .01), 0)
  assert.equal(crop(100, .011), 1)
  assert.equal(advisories([{ box: [70, 100], crop: .097 }]).length, 1)
  assert.deepEqual(changedPairs({ diff: { fraction: .01 }, firstDiff: { fraction: .02 } }, .01), ['firstDiff'])
  const assess = (stretch, size, fit = 'fill') => run({ media: [{ stretch, fit, box: [size, size] }] })
  assert.deepEqual(assess(.7, 127), [])
  assert.deepEqual(assess(.1999, 128), [])
  assert.deepEqual(assess(.2, 128), ['imageStretch'])
  assert.deepEqual(assess(.7, 300, 'cover'), [])
})

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const modules = path.join(os.homedir(), '.ai-dev-workflow/tools/playwright-check/node_modules')
test('compare rejects bad references and isolates first-screen output', {
  skip: !fs.existsSync(path.join(modules, 'playwright')) && 'requires local playwright-check tools'
}, async t => {
  const { compare } = require('../catalog-local/playwright-check/check.cjs')
  const { PNG } = require(path.join(modules, 'pngjs'))
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'check-fixture-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const out = path.join(base, 'current')
  fs.mkdirSync(out)
  const meta = { route: 'x', destination: 'x', engine: 'chromium', version: '1',
    width: 3, height: 3, reducedMotion: 'reduce' }
  fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify({ mobile: meta }))
  const check = (overrides = {}) => compare(out, 'mobile', { ...meta, ...overrides }, '-first', base)
  for (const key of Object.keys(meta)) await assert.rejects(check({ [key]: 'different' }), /incompatible/)
  await assert.rejects(check(), /Missing baseline capture: mobile-first.png/)
  function save(dir, height, shade, width = 3) {
    const png = new PNG({ width, height })
    png.data.fill(shade)
    for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255
    fs.writeFileSync(path.join(dir, 'mobile-first.png'), PNG.sync.write(png))
  }
  save(base, 3, 0)
  save(out, 3, 0, 4)
  const wider = await check()
  assert.equal(wider.dimensionsChanged, true)
  assert.equal(wider.pixels, 0)
  assert.equal(wider.bounds, null)
  save(out, 3, 255, 2)
  assert.equal((await check()).pixels, 6)
  save(out, 4, 255)
  const resized = await check()
  assert.equal(resized.dimensionsChanged, true)
  assert.equal(resized.pixels, 9)
  assert.deepEqual(resized.bounds, { left: 0, top: 0, right: 2, bottom: 2 })
  save(out, 3, 0)
  assert.equal((await check()).pixels, 0)
  save(out, 3, 255)
  assert.equal((await check()).pixels, 9)
  assert.deepEqual((await check()).rows100, { 0: 9 })
  const current = { requestedWidth: 3, requestedHeight: 3 }
  assert.equal((await check(current)).pixels, 9)
  await assert.rejects(check({ ...current, width: 4 }), /incompatible/)
  fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify({ mobile: { ...meta, requestedWidth: 3 } }))
  assert.equal((await check(current)).pixels, 9)
  await assert.rejects(check({ ...current, requestedWidth: 4 }), /incompatible/)
  const requested = { ...meta, requestedWidth: 3, requestedHeight: 3, readyHash: 'fixture' }
  fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify({ mobile: requested }))
  assert.equal((await check({ ...requested, width: 980, height: 900 })).pixels, 9)
  for (const key of ['requestedWidth','requestedHeight','readyHash'])
    await assert.rejects(check({ ...requested, [key]: 'different' }), /incompatible/)
  assert.ok(fs.existsSync(path.join(out, 'mobile-first-diff.png')))
  assert.ok(!fs.existsSync(path.join(out, 'mobile-diff.png')))
  fs.writeFileSync(path.join(base, 'report.json'), JSON.stringify({ mobile: { ...meta, failure: 'failed' } }))
  await assert.rejects(check(), /incompatible/)
})

test('browser CLI: strict first-screen change, geometry and clean replay', {
  skip: !process.env.RUN_BROWSER_TESTS && 'set RUN_BROWSER_TESTS=1 with local browsers'
}, () => {
  const { spawnSync } = require('node:child_process')
  const engine = process.env.CHECK_ENGINE || 'chromium'
  const check = require.resolve('../catalog-local/playwright-check/check.cjs')
  for (const source of [check, require.resolve('../catalog-local/playwright-check/inspect.cjs'), __filename])
    console.log(path.basename(source), require('node:crypto').createHash('sha256').update(fs.readFileSync(source)).digest('hex'))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-fixture-'))
  const file = path.join(dir, 'demo.html')
  const src = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>')
  const run = (color, previous, status, mode = 'firstDiff') => {
    const repair = mode === 'repair'
    fs.writeFileSync(file, `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;height:${repair ? 4400 : 4000}px}img{width:100px;height:100px;padding:5px;display:block}</style>
      <div style="height:10px;background:${color}"></div><h1>Geometry and viewport comparison sample</h1><img style="background:black;object-fit:${repair ? 'contain' : 'fill'}" src="${src}">
      <div style="overflow:hidden"><img src="${src}" style="object-fit:cover;scale:.8"></div>
      <img src="${src}" style="object-fit:none;clip-path:circle(40%)"><img hidden style="display:none" src="${src}">`)
    const args = [check, file, '--strict', '--browser=' + engine, '--tolerance=0.006', '--out=' + dir]
    if (mode === 'wide') args.push('--wide', '--ready=h1')
    if (previous) args.push('--baseline=' + previous)
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: engine === 'firefox' ? 480000 : 240000 })
    const out = result.stdout.trim()
    assert.equal(result.status, status, result.stderr)
    // Keep unresolved stretching visible even when its geometry has not changed.
    if (!repair) assert.match(result.stderr, /50% .advisory/)
    else assert.doesNotMatch(result.stderr, /50% .advisory/)
    if (previous && mode === 'firstDiff') assert.match(result.stderr, /unchanged image advisories/)
    const rows = Object.values(JSON.parse(fs.readFileSync(path.join(out, 'report.json'))))
    assert.equal(rows.length, mode === 'wide' ? 8 : 4)
    if (mode === 'wide') assert.ok(rows.some(r => r.requestedWidth === 812 && r.requestedHeight === 375 && r.readyHash))
    for (const r of rows) {
      if (mode.startsWith('missing')) {
        assert.match(r.failure, /Missing baseline capture/)
        if (mode !== 'missingBoth') assert.deepEqual(r.mediaChanges.changed, [])
        if (mode === 'missing') assert.equal(r.diff.pixels, 0)
        if (mode === 'missingFull') assert.equal(r.firstDiff.pixels, 0)
        if (mode === 'missingBoth') assert.match(r.failure, /diff: .*firstDiff:/)
        assert.match(result.stderr, /Missing baseline capture/)
        assert.deepEqual(r.issues, [])
        continue
      }
      assert.ok(!r.failure)
      assert.equal(r.advisories.length, repair ? 1 : 2)
      assert.equal(r.skippedImages, 1)
      assert.equal(r.media[1].crop, .5)
      assert.ok(r.media[1].manual.length)
      assert.ok(r.media[2].manual.includes('check intrinsic clipping'))
      assert.deepEqual(r.issues, status ? ['visualChange'] : [])
      if (mode === 'legacy') assert.deepEqual(r.mediaChanges.changed, [0, 1, 2])
      else if (previous) assert.deepEqual(r.mediaChanges, { changed: repair ? [0] : [], removed: [] })
      if (repair) {
        assert.ok(r.diff.dimensionsChanged)
        assert.equal(r.firstDiff.pixels, 0)
      }
      if (previous) assert.deepEqual(r.comparison.changed, status ? [repair ? 'diff' : mode] : [])
      if (status && mode === 'firstDiff') assert.equal(r.firstDiff.bounds.bottom, 9)
    }
    console.log(engine, mode, 'strict exit', status, rows.length, 'verified views')
    return out
  }
  try {
    const wide = run('white', null, 0, 'wide')
    run('white', wide, 0, 'wide')
    const first = run('white', null, 0)
    const second = run('black', first, 1)
    const clean = run('black', second, 0)
    const legacy = path.join(dir, 'legacy')
    fs.cpSync(clean, legacy, { recursive: true })
    const report = path.join(legacy, 'report.json')
    const old = JSON.parse(fs.readFileSync(report))
    for (const row of Object.values(old)) {
      delete row.requestedWidth
      delete row.requestedHeight
      delete row.media
    }
    fs.writeFileSync(report, JSON.stringify(old))
    run('black', legacy, 0, 'legacy')
    run('black', clean, 1, 'repair')
    // Use a disposable copy of a fixture baseline. Keep the original captures intact.
    const fixture = path.join(dir, 'fixture-copy')
    fs.cpSync(clean, fixture, { recursive: true })
    const { PNG } = require(path.join(modules, 'pngjs'))
    const names = Object.keys(JSON.parse(fs.readFileSync(path.join(fixture, 'report.json'))))
    for (const name of names) {
      const full = path.join(fixture, name + '.png')
      const png = PNG.sync.read(fs.readFileSync(full))
      png.data.fill(0, 4 * png.width * 2000, 4 * png.width * 2100)
      for (let i = 4 * png.width * 2000 + 3; i < 4 * png.width * 2100; i += 4) png.data[i] = 255
      fs.writeFileSync(full, PNG.sync.write(png))
    }
    run('black', fixture, 1, 'diff')
    for (const name of names) {
      fs.copyFileSync(path.join(clean, name + '.png'), path.join(fixture, name + '.png'))
      fs.unlinkSync(path.join(fixture, name + '-first.png'))
    }
    run('black', fixture, 1, 'missing')
    for (const name of names) fs.unlinkSync(path.join(fixture, name + '.png'))
    run('black', fixture, 1, 'missingBoth')
    for (const name of names)
      fs.copyFileSync(path.join(clean, name + '-first.png'), path.join(fixture, name + '-first.png'))
    run('black', fixture, 1, 'missingFull')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('media changes identify new, removed, repositioned and replaced images', () => {
  const before = [0, 1, 2, 3].map(index => ({ index, asset: 'a', position: 'center' }))
  const after = [before[0], { ...before[1], position: 'top' }, { ...before[2], asset: 'b' }, { index: 4 }]
  assert.deepEqual(mediaChanges(before, after), { changed: [1, 2, 4], removed: [3] })
})

test('tight clearance is a finding only if all usable matching actions are cramped', () => {
  const cta = bottomClearance => ({ ...page.actions[0], bottomClearance })
  assert.deepEqual(run({ actions: [cta(3.99)] }), ['tightPrimaryAction'])
  assert.deepEqual(run({ actions: [cta(4)] }), [])
  assert.deepEqual(run({ actions: [cta(1), cta(14)] }), [])
})

test('first-screen tolerance can be tighter than the full-page budget', () => {
  const row = { firstDiff: { fraction: .00124 }, diff: { fraction: .00124 } }
  assert.deepEqual(changedPairs(row, .0025, 0), ['firstDiff'])
  assert.deepEqual(run(row, { tolerance: .0025, firstTolerance: 0 }), ['visualChange'])
  assert.deepEqual(changedPairs(row, 0, .0025), ['diff'])
  assert.deepEqual(changedPairs(row, .0025), [])
})

test('Firefox startup retries once only for timeouts and retains evidence', {
  skip: !fs.existsSync(path.join(modules, 'playwright'))
}, async () => {
  const { launch } = require('../catalog-local/playwright-check/check.cjs')
  let count = 0
  const notes = []
  const timeout = Object.assign(new Error('launch deadline'), { name: 'TimeoutError' })
  const browser = new (require('node:events').EventEmitter)()
  const driver = { async launch() { if (++count === 1) throw timeout; return browser } }
  assert.equal(await launch('firefox', notes, driver), browser)
  browser.emit('disconnected')
  assert.match(notes[0], /^Firefox launch timed out TimeoutError launch deadline ref [0-9a-f]{12}$/)
  count = 0
  await assert.rejects(launch('chromium', [], driver), /deadline/)
  assert.equal(count, 1)
  count = 0
  await assert.rejects(launch('firefox', [], { async launch() { count++; throw timeout } }), /deadline/)
  assert.equal(count, 2)
  count = 0
  await assert.rejects(launch('firefox', [], { async launch() { count++; throw Error('broken') } }), /broken/)
  assert.equal(count, 1)
})

test('a stalled blank Firefox page restarts before any navigation and only once', {
  skip: !fs.existsSync(path.join(modules, 'playwright'))
}, async () => {
  const { openView } = require('../catalog-local/playwright-check/check.cjs')
  const stuck = { newPage: () => new Promise(() => {}) }
  let calls = 0
  assert.equal(await openView(stuck, {}, () => { calls++; return { newPage: async () => 'new' } }, 5), 'new')
  assert.equal(calls, 1)
  await assert.rejects(openView(stuck, {}, () => { calls++; return stuck }, 5), /timed out/)
  assert.equal(calls, 2)
  await assert.rejects(openView({ newPage: async () => { throw Error('invalid') } }, {}, () => { calls++ }), /invalid/)
  assert.equal(calls, 2)
})

test('only macOS Firefox gets a disposable support directory, including failed launches', async () => {
  const launchBrowser = require('../catalog-local/playwright-check/launch.cjs')
  const original = process.env.CFFIXED_USER_HOME
  for (const engine of ['chromium', 'webkit', 'firefox']) {
    for (const fail of [false, true]) {
      let home
      const driver = {
        async launch(options) {
          if (engine === 'firefox' && process.platform === 'darwin') {
            home = options.env.CFFIXED_USER_HOME
            assert.notEqual(home, original)
            assert.ok(fs.statSync(path.join(home, 'Library/Application Support')).isDirectory())
            assert.equal(process.env.CFFIXED_USER_HOME, original)
          } else {
            assert.deepEqual(options, { timeout: 120000 })
          }
          if (fail) throw Error('launch failed')
          return new (require('node:events').EventEmitter)()
        }
      }
      const pending = launchBrowser(driver, engine, 120000)
      if (fail) await assert.rejects(pending, /launch failed/)
      else (await pending).emit('disconnected')
      if (home) assert.equal(fs.existsSync(home), false)
    }
  }
})
