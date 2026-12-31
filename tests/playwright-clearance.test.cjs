const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')

test('CTA 3px vs 4px clearance and legacy readiness guard', {
  skip: !process.env.RUN_BROWSER_TESTS && 'requires local browsers'
}, () => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cta-probe-'))
  const engine = process.env.CHECK_ENGINE || 'chromium'
  const file = path.join(root, 'cta.html')
  const script = require.resolve('../catalog-local/playwright-check/check.cjs')
  function capture(flags) {
    const p = spawnSync(process.execPath, [script, file, 'button', '--browser=' + engine,
      '--out=' + root, '--strict', ...flags], {encoding:'utf8', timeout:engine === 'firefox' ? 480000 : 360000})
    assert.equal(p.status, 1, p.stderr)
    const out = p.stdout.trim()
    const rows = Object.values(JSON.parse(fs.readFileSync(path.join(out,'report.json'))))
    assert.equal(rows.length, 4)
    return {out, rows}
  }
  try {
    fs.writeFileSync(file, `<!doctype html><meta name="viewport" content="width=device-width">
      <style>button{position:fixed;bottom:4px}@media(max-width:350px){button{bottom:3px}}</style>
      <button>View product</button>`)
    const first = capture([])
    for (const row of first.rows) {
      assert.ok(!row.failure)
      const cramped = row.requestedWidth === 320
      assert.equal(row.actions[0].bottomClearance, cramped ? 3 : 4)
      assert.deepEqual(row.issues, cramped ? ['tightPrimaryAction'] : [])
    }
    const report = path.join(first.out,'report.json')
    const old = JSON.parse(fs.readFileSync(report))
    for (const row of Object.values(old)) {
      delete row.requestedHeight
      delete row.readyHash
    }
    fs.writeFileSync(report,JSON.stringify(old))
    const next = capture(['--ready=button','--baseline='+first.out])
    for (const row of next.rows) assert.match(row.failure,/incompatible baseline/)
    console.log(engine,'3px flagged, 4px advisory only, legacy selector rejected at four widths')
  } finally {
    fs.rmSync(root,{recursive:true,force:true})
  }
})
