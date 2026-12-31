const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

test('severe fill distortion fails strict and CTA clearance warns only below 12px', {
  skip: !process.env.RUN_BROWSER_TESTS && 'requires local browsers'
}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-proof-'))
  try {
    const file = path.join(dir, 'index.html')
    const image = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="128"/>')
    fs.writeFileSync(file, `<!doctype html><meta name="viewport" content="width=device-width">
      <img width="128" height="128" alt="Geometry" src="data:image/svg+xml,${image}">
      <button style="position:fixed;left:8px;bottom:11px">First</button>
      <button style="position:fixed;right:8px;bottom:12px">Second</button>`)
    const engine = process.env.CHECK_ENGINE || 'chromium'
    const script = require.resolve('../catalog-local/playwright-check/check.cjs')
    const p = spawnSync(process.execPath, [script, file, 'button', '--strict', '--out=' + dir,
      '--browser=' + engine], { encoding: 'utf8', timeout: engine === 'firefox' ? 480000 : 240000 })
    assert.equal(p.status, 1, p.stderr)
    const rows = Object.values(JSON.parse(fs.readFileSync(path.join(p.stdout.trim(), 'report.json'))))
    assert.equal(rows.length, 4)
    for (const r of rows) {
      assert.deepEqual(r.issues, ['imageStretch'])
      assert.deepEqual(r.actions.map(a => a.bottomClearance), [11, 12])
      assert.deepEqual(r.advisories.filter(x => x.includes('CTA')), ['check CTA bottom clearance 11.0px'])
    }
    console.log(engine, 'strict exit 1, imageStretch, 11px warned, 12px clear')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
