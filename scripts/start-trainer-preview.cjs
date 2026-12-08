const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const env = { ...process.env, NEXT_DIST_DIR: '.next-trainer-preview', NEXTAUTH_URL: 'http://localhost:3005', NEXTAUTH_SECRET: 'local-trainer-preview-not-for-production',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'preview-anon', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SERVICE_ROLE_KEY: 'preview-only', ADMIN_EMAILS: 'preview@example.test' }
function start(script, args, name) {
  const log = fs.openSync(`/tmp/reserve7-${name}-20261207.log`, 'a')
  const child = spawn(script, args, { cwd: root, env, detached: true, stdio: ['ignore', log, log] })
  child.unref()
  return child.pid
}
console.log(JSON.stringify({ appPid: start(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3004'], 'trainer-next'),
  previewPid: start(process.execPath, [path.join(root, 'scripts/preview-trainer.cjs')], 'trainer-demo'), url: 'http://localhost:3005/trainer/preview', realData: false }))
