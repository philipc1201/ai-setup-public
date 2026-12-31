const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { networkScope } = require('../catalog-local/playwright-check/network.cjs')
const { urlId, diagnostic } = require('../catalog-local/playwright-check/privacy.cjs')

async function listen(t, serve) {
  const server = http.createServer(serve)
  const sockets = new Set()
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    for (const socket of sockets) socket.destroy()
    return new Promise(resolve => server.close(resolve))
  })
  return { server, origin: 'http://127.0.0.1:' + server.address().port }
}

test('scope rejects unsafe origin arguments and fingerprints URL-bearing diagnostics', async () => {
  for (const value of ['file:///tmp/page', 'http://' + 'user:pass' + '@localhost',
    'http://localhost/private', 'http://localhost/?key=private', 'http://localhost/#frag'])
    await assert.rejects(networkScope([value]), /Expected an HTTP/)
  const url = 'https://' + 'synthetic-user:synthetic-pass' + '@example.test/synthetic-path?q=synthetic-query#synthetic-fragment'
  const safe = diagnostic('page.goto: net::ERR_ABORTED at ' + url, 'Navigation failed')
  assert.match(safe, /^Navigation failed net::ERR_ABORTED ref [0-9a-f]{12}$/)
  const error = Object.assign(new Error('waiting for locator at ' + url + '\n' + url), { name: 'TimeoutError' })
  const timeout = diagnostic(error, 'Waiting for --ready selector failed')
  assert.match(timeout, /--ready selector failed TimeoutError waiting for locator at url:/)
  assert.doesNotMatch(timeout, /synthetic/)
  assert.match(diagnostic(new TypeError('invalid property'), 'Page exception'), /TypeError invalid property/)
  assert.match(urlId(url), /^url:[0-9a-f]{64}$/)
})

test('URL tokens cannot masquerade as network diagnostics', () => {
  for (const url of ['https://example.test/NS_ERROR_PRIVATE_CANARY',
    'https://example.test/?key=net::ERR_PRIVATE_CANARY', '/assets/NS_ERROR_PRIVATE_CANARY']) {
    for (const input of [url, new Error('failed at ' + url)]) {
      assert.doesNotMatch(diagnostic(input, 'Request failed'), /CANARY/)
    }
  }
  assert.match(diagnostic('NS_ERROR_ABORT at https://example.test/', 'Request failed'), /NS_ERROR_ABORT/)
})

test('HTTP authorization alone does not allow TLS over CONNECT on the same port', async t => {
  const endpoint = await listen(t, (_, res) => res.end())
  let connections = 0
  endpoint.server.on('connection', () => connections++)
  const scope = await networkScope([endpoint.origin])
  t.after(() => scope.close())
  const request = http.request(scope.contextOptions.proxy.server, {
    method: 'CONNECT', path: new URL(endpoint.origin).host
  })
  request.end()
  const [response, socket] = await once(request, 'connect')
  assert.equal(response.statusCode, 200) // local negotiation only
  const closed = once(socket, 'close')
  socket.setTimeout(2000, () => socket.destroy())
  socket.write(Buffer.from([0x16, 0x03, 0x01, 0, 0]))
  socket.resume()
  await closed
  assert.equal(connections, 0)
})

test('loopback scope checks requests, redirects, popups, WebSockets and navigation', {
  skip: process.env.RUN_BROWSER_TESTS !== '1' && 'set RUN_BROWSER_TESTS=1 with local browsers'
}, async t => {
  const { chromium, firefox, webkit } = require(path.join(os.homedir(),
    '.ai-dev-workflow/tools/playwright-check/node_modules/playwright'))
  const launch = require('../catalog-local/playwright-check/launch.cjs')
  let forbiddenConnections = 0
  const denied = await listen(t, (req, res) => res.end('This origin should receive zero connections'))
  denied.server.on('connection', () => forbiddenConnections++)
  const marker = 'synthetic-private-url-canary'
  const bad = denied.origin + '/' + marker + '?lease=' + marker
  const hits = []
  let websocketOpened = false
  const allowed = await listen(t, (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    hits.push(pathname)
    if (pathname === '/turn') {
      response.writeHead(302, { location: '/turn-again' }).end()
      return
    }
    if (pathname === '/turn-again') {
      response.writeHead(302, { location: bad }).end()
      return
    }
    if (pathname === '/main.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }).end('globalThis.fixtureScript = true')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html>
      <meta name="viewport" content="width=device-width"><main><h1>Loopback preview</h1></main>
      <script src="/main.js"></script><img src="${bad}"><iframe src="/turn"></iframe>
      <script>
        console.error('credentials and path ' + ${JSON.stringify(bad)});
        fetch(${JSON.stringify(bad)}).catch(() => {});
        new WebSocket(${JSON.stringify(bad.replace(/^http:/, 'ws:'))});
        const allowed = new WebSocket(location.origin.replace(/^http:/, 'ws:') + '/allowed-ws');
        allowed.onopen = () => { globalThis.fixtureSocket = true };
        window.open(${JSON.stringify(bad)}, '_blank');
      </script>`)
  })
  allowed.server.on('upgrade', (request, socket) => {
    if (request.url !== '/allowed-ws') return socket.destroy()
    websocketOpened = true
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] +
      '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
      'Connection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
  })

  for (const [engine, driver] of Object.entries({ chromium, firefox, webkit })) {
    if (process.env.CHECK_ENGINE && process.env.CHECK_ENGINE !== engine) continue
    await t.test(engine, async () => {
      let browser
      forbiddenConnections = 0
      const scope = await networkScope([allowed.origin])
      try {
        browser = await launch(driver, engine, 60000)
        const page = await browser.newPage(scope.contextOptions)
        await scope.verify(page)
        hits.length = 0
        websocketOpened = false
        const response = await page.goto(allowed.origin)
        assert.equal(response.status(), 200)
        assert.equal(await page.locator('h1').innerText(), 'Loopback preview')
        assert.equal(await page.evaluate(() => fixtureScript), true)
        assert.ok(hits.includes('/turn'))
        assert.ok(hits.includes('/turn-again'))
        await page.waitForFunction(() => globalThis.fixtureSocket === true, undefined, { timeout: 5000 })
        assert.equal(websocketOpened, true)
        await page.goto(allowed.origin + '/turn', { timeout: 5000 }).catch(() => {})
        assert.equal(forbiddenConnections, 0)
      } finally {
        try {
          if (browser) await browser.close()
        } finally {
          await scope.close()
        }
      }
    })
  }

  await t.test('check CLI captures the authorized preview without exposing URL canaries', async () => {
    forbiddenConnections = 0
    const out = await fs.mkdtemp(path.join(os.tmpdir(), 'pw-network-test-'))
    t.after(() => fs.rm(out, { recursive: true, force: true }))
    const engine = process.env.CHECK_ENGINE || 'chromium'
    const check = require.resolve('../catalog-local/playwright-check/check.cjs')
    const child = spawn(process.execPath, [check, allowed.origin + '/' + marker,
      '--offline', '--browser=' + engine, '--strict', '--out=' + out])
    let stdout = '', stderr = ''
    child.stdout.on('data', data => stdout += data)
    child.stderr.on('data', data => stderr += data)
    const [status] = await once(child, 'close')
    assert.equal(status, 1, stderr)
    assert.doesNotMatch(stdout + stderr, new RegExp(marker))
    const report = await fs.readFile(path.join(stdout.trim(), 'report.json'), 'utf8')
    assert.doesNotMatch(report, new RegExp(marker))
    const rows = Object.values(JSON.parse(report))
    assert.equal(rows.length, 4)
    for (const row of rows) {
      assert.equal(row.status, 200, row.failure)
      assert.ok(row.rendered)
      assert.ok(row.issues.includes('requests'))
      assert.ok(row.errors.some(message => message.startsWith('Console error')))
    }
    assert.equal(forbiddenConnections, 0)
  })
})
