// Starts the built app on a brand-new database (pos_e2e_<time>_test), so nothing is ever wiped.
// Old ones can be dropped by hand; each is about 8 MB.
import { execSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'

const backend = path.resolve(import.meta.dirname, '../backend')
const require = createRequire(path.join(backend, 'package.json'))
require('dotenv').config({ path: path.join(backend, '.env'), quiet: true })
const url = new URL(process.env.DATABASE_URL)
url.pathname = `/pos_e2e_${Date.now()}_test`
const env = { ...process.env, DATABASE_URL: url.toString(), PORT: '4100', HOST: '127.0.0.1', NODE_ENV: 'test' }
execSync('npx prisma migrate deploy', { cwd: backend, env, stdio: 'inherit' })
spawn(process.execPath, ['dist/src/server.js'], { cwd: backend, env, stdio: 'inherit' }).on('exit', (code) => process.exit(code ?? 1))
