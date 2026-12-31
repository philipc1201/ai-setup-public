const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const launch = require('../catalog-local/playwright-check/launch.cjs')

test('only the Codex macOS sandbox blocks a launch', () => {
  assert.match(launch.sandboxBlock({ CODEX_SANDBOX: 'seatbelt' }, 'darwin'), /outside the sandbox/)
  assert.equal(launch.sandboxBlock({}, 'darwin'), null)
  assert.equal(launch.sandboxBlock({ CODEX_SANDBOX: 'seatbelt' }, 'win32'), null)
})

test('a blocked launch never reaches the browser', { skip: process.platform !== 'darwin' }, async () => {
  const before = process.env.CODEX_SANDBOX
  process.env.CODEX_SANDBOX = 'seatbelt'
  try {
    await assert.rejects(launch({ launch: () => assert.fail('browser started') }, 'chromium', 1000), /not started/)
    const run = spawnSync(process.execPath, [path.join(__dirname, '../catalog-local/playwright-check/check.cjs'), 'x.html'], { encoding: 'utf8' })
    assert.equal(run.status, 1)
    assert.match(run.stderr, /outside the sandbox/)
  } finally {
    if (before === undefined) delete process.env.CODEX_SANDBOX
    else process.env.CODEX_SANDBOX = before
  }
})
