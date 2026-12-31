const http = require('node:http')
const net = require('node:net')
const { once } = require('node:events')

class OriginError extends Error {}

function origin(value) {
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new OriginError('Expected an HTTP(S) origin without a path, credentials, query or fragment')
  return url.origin
}

// Browser route handlers may only see the first URL in a redirect chain.
// Keep the origin policy on the browser's transport, including fresh popups.
async function networkScope(values = []) {
  const origins = new Set(values.map(origin))
  const sockets = new Set()
  const track = socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  }
  const approvedHttp = value => {
    const url = URL.parse(value)
    return url?.protocol === 'http:' && !url.username && !url.password && origins.has(url.origin) ? url : null
  }
  function connect(client, host, port, head) {
    const upstream = net.connect({ host: host.replace(/^\[|\]$/g, ''), port })
    track(upstream)
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
    client.once('close', () => upstream.destroy())
    upstream.once('close', () => client.destroy())
    upstream.once('connect', () => {
      if (head.length) upstream.write(head)
      client.pipe(upstream).pipe(client)
    })
  }
  const deny = socket => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  let probe
  const server = http.createServer((request, response) => {
    // A bypassed proxy gets origin-form /check rather than this absolute URL.
    if (request.url === probe) {
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end('Playwright QA proxy')
      return
    }
    const target = approvedHttp(request.url)
    if (!target) {
      response.writeHead(403).end()
      return
    }
    const { 'proxy-authorization': ignoredAuth, 'proxy-connection': ignoredConnection, ...headers } = request.headers
    const upstream = http.request(target, { method: request.method, headers: { ...headers, host: target.host }, agent: false },
      result => {
        response.writeHead(result.statusCode, result.rawHeaders)
        result.on('error', () => response.destroy())
        result.pipe(response)
      })
    upstream.on('error', () => {
      if (response.headersSent) response.destroy()
      else response.writeHead(502).end()
    })
    response.once('close', () => upstream.destroy())
    request.pipe(upstream)
  })
  server.on('connection', socket => {
    track(socket)
    socket.on('error', () => socket.destroy())
  })
  server.on('connect', (request, client, head) => {
    const target = URL.parse('https://' + request.url)
    if (!target || target.username || target.password ||
        target.pathname !== '/' || target.search || target.hash) return deny(client)
    const port = Number(target.port || 443)
    const hostname = target.hostname
    const plain = new URL('http://' + hostname + ':' + port)
    const tlsAllowed = origins.has(target.origin)
    const wsAllowed = origins.has(plain.origin)
    if (!tlsAllowed && !wsAllowed) return deny(client)
    // Chromium and Firefox also use CONNECT for cleartext WebSockets.
    // Do not contact the destination until the client protocol is known.
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    function dispatch(data) {
      if (data[0] === 0x16 && tlsAllowed) return connect(client, hostname, port, data)
      if (!wsAllowed || data[0] !== 0x47) return client.destroy()
      // Parse a GET upgrade locally. Never open a raw HTTP tunnel.
      const parser = http.createServer(req => req.socket.destroy())
      parser.on('clientError', () => client.destroy())
      parser.on('upgrade', (req, socket, rest) => {
        if (req.method !== 'GET' || !req.url.startsWith('/') ||
            URL.parse('http://' + req.headers.host)?.origin !== plain.origin) return deny(socket)
        upgrade(req, socket, rest, approvedHttp(plain.origin + req.url))
      })
      client.pause()
      client.unshift(data)
      parser.emit('connection', client)
      client.resume()
    }
    if (head.length) dispatch(head)
    else client.once('data', dispatch)
  })
  server.on('upgrade', (request, client, head) => {
    upgrade(request, client, head, approvedHttp(request.url?.replace(/^ws:/, 'http:')))
  })
  function upgrade(request, client, head, target) {
    if (!target || request.headers.upgrade?.toLowerCase() !== 'websocket') return deny(client)
    const headers = Object.entries({ ...request.headers, host: target.host })
      .filter(([name]) => !name.startsWith('proxy-'))
      .flatMap(([name, values]) => [].concat(values).map(value => name + ': ' + value))
    const handshake = ['GET ' + target.pathname + target.search + ' HTTP/1.1', ...headers, '', ''].join('\r\n')
    connect(client, target.hostname, Number(target.port || 80), Buffer.concat([Buffer.from(handshake), head]))
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = 'http://127.0.0.1:' + server.address().port
  probe = address + '/check'
  return {
    origins: [...origins].sort(),
    contextOptions: { proxy: { server: address }, serviceWorkers: 'block' },
    async verify(page, blockedSocket = () => {}) {
      // WebKit may send WebSocket traffic directly even with an HTTP proxy.
      await page.context().routeWebSocket('**/*', route => {
        const url = URL.parse(route.url())
        const approved = url && ['ws:', 'wss:'].includes(url.protocol) && !url.username && !url.password &&
          origins.has(url.origin.replace(/^ws/, 'http'))
        if (!approved) {
          blockedSocket(route.url())
          return route.close({ code: 1008, reason: 'QA origin not authorized' })
        }
        route.connectToServer()
      })
      try {
        const response = await page.goto(probe, { timeout: 5000 })
        if (response?.status() === 200 && await response.text() === 'Playwright QA proxy') return
      } catch {}
      throw new OriginError('Browser could not verify the QA network scope')
    },
    close() {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  }
}

module.exports = { networkScope, OriginError }
