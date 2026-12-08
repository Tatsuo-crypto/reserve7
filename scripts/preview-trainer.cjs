const http = require('node:http')
const net = require('node:net')
const { createTrainerPreview } = require('../tests/fixtures/trainer-preview.cjs')
const upstream = new URL(process.env.PREVIEW_UPSTREAM || 'http://127.0.0.1:3004')
const port = Number(process.env.PREVIEW_PORT || 3005)
const fixture = process.env.PREVIEW_REAL_TRAINER_ID
  ? require('./trainer-real-preview-data.cjs').createReadOnlyTrainerPreview()
  : createTrainerPreview()

const server = http.createServer(async (request, response) => {
  if (new URL(request.url, 'http://localhost').pathname.startsWith('/api/')) {
    let text = ''
    for await (const chunk of request) {
      text += chunk
      if (text.length > 1048576) { response.writeHead(413).end(); return }
    }
    try {
      const result = await fixture.handle(request.method, request.url, text ? request.headers['content-type']?.includes('application/x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(text)) : JSON.parse(text) : {})
      if (result.redirect) { response.writeHead(result.status, { Location: result.redirect, 'Cache-Control': 'no-store' }).end(); return }
      response.writeHead(result.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(result.body))
    } catch { response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: '確認用の操作を処理できませんでした' })) }
    return
  }
  const proxy = http.request(new URL(request.url, upstream), { method: request.method, headers: { ...request.headers, host: upstream.host } }, result => {
    response.writeHead(result.statusCode, result.headers)
    result.pipe(response)
  })
  proxy.on('error', () => { response.writeHead(503).end('Preview is starting') })
  request.pipe(proxy)
})
server.on('upgrade', (request, socket, head) => {
  const target = net.connect(Number(upstream.port), upstream.hostname, () => {
    target.write(`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${Object.entries({ ...request.headers, host: upstream.host }).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`)
    if (head.length) target.write(head)
    socket.pipe(target); target.pipe(socket)
  })
  target.on('error', () => socket.destroy())
  socket.on('error', () => target.destroy())
})
server.listen(port, '127.0.0.1', () => console.log(`確認用: http://localhost:${port}/trainer/preview`))
