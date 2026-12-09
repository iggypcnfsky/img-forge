#!/usr/bin/env node
/**
 * Offline contract test for `img trace` against a fake Gradio Space.
 * No GPU, no quota: the mock speaks the same three endpoints the real Space does.
 *
 *   node scripts/test-trace.mjs
 */
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')
const work = mkdtempSync(join(tmpdir(), 'img-trace-'))
const image = join(work, 'input.png')
writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex')) // enough for a ref upload

const SVG_FIRST = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">'
const SVG_SECOND = '<g id="layer"><path d="M0 0L10 10"/></g></svg>'

let calls = 0
const sse = (frames) =>
  frames.map((frame) => `event: generating\ndata: ${JSON.stringify([JSON.stringify(frame)])}\n\n`).join('') +
  'event: complete\ndata: null\n\n'

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'POST' && url.pathname === '/gradio_api/upload') {
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(['/tmp/gradio/fake.png']))
    return
  }
  if (req.method === 'POST' && url.pathname === '/gradio_api/call/generate') {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const sent = JSON.parse(body).data
      if (sent.length !== 5) {
        res.writeHead(400).end(JSON.stringify({ error: `expected 5 inputs, got ${sent.length}` }))
        return
      }
      calls += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ event_id: 'evt-1' }))
    })
    return
  }
  if (req.method === 'GET' && url.pathname === '/gradio_api/call/generate/evt-1') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    // first take ends mid-SVG, the continuation (partial_svg set) finishes it
    res.end(sse(calls === 1
      ? [{ add: SVG_FIRST }, { done: true, tokens: 1 }]
      : [{ add: SVG_SECOND }, { done: true, tokens: 2 }]))
    return
  }
  res.writeHead(404).end('{}')
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port

let failures = 0
const check = (label, ok, detail) => {
  if (ok) console.log('ok   ' + label)
  else {
    failures += 1
    console.log('FAIL ' + label + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)))
  }
}

const run = (extra = []) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [
      join(REPO, 'img'), 'trace', '--ref', image,
      '--space', 'mock/mock', '--space-url', `http://127.0.0.1:${port}`,
      '--max-tokens', '3000', '--out', join(work, 'out.svg'), ...extra,
    ], { cwd: work, env: { ...process.env, IMG_FORGE_CONFIG: join(work, '.config'), IMG_FORGE_CACHE: join(work, '.cache') } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })

try {
  const first = await run()
  check('trace exits 0', first.code === 0, first.stderr)
  const svg = existsSync(join(work, 'out.svg')) ? readFileSync(join(work, 'out.svg'), 'utf8') : ''
  check('the SVG was written', svg.startsWith('<svg') && svg.endsWith('</svg>'), svg.slice(0, 80))
  check('the continuation completed the file', svg.includes('layer'), svg)
  check('two takes were used', calls === 2, calls)

  const second = await run()
  check('a repeat run hits the cache', /cache hit/.test(second.stdout), second.stdout)

  const broken = await run(['--max-tokens', 'not-a-number'])
  check('bad arguments fail loudly', broken.code !== 0, broken.code)
} finally {
  server.close()
  rmSync(work, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} check(s) failed` : '\ntrace contract holds')
process.exit(failures ? 1 : 0)
