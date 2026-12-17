// doc-review가 쓰는 DB 조회 도우미. 읽기 전용 트랜잭션에서 SQL 한 문장을 돌려 JSON으로 찍는다.
// 쓰기: node db.mjs "<코드 폴더>" "select ..."
// ~/.claude/doc-workflow.json에서 이 코드 폴더의 쌍에 dbUrlCommand가 있으면 코드 폴더에서 그 명령을 돌려 나온 글을 DATABASE_URL로 쓴다.
// 없으면 코드 폴더의 .env 파일에서 DATABASE_URL을 찾는다. 코드 폴더에 깔린 pg 패키지로 PostgreSQL에 접속한다.
// 접속 정보는 출력하지 않는다.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'

const [code, ...rest] = process.argv.slice(2)
const sql = rest.join(' ').trim()
if (!code || !sql) {
  console.error('쓰기: node db.mjs "<코드 폴더>" "select ..."')
  process.exit(1)
}

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next'])
function findEnv(dir, depth) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  for (const e of entries) {
    if (e.isFile() && /^\.env(\..+)?$/.test(e.name) && !e.name.endsWith('.example')) {
      const file = path.join(dir, e.name)
      const url = fs.readFileSync(file, 'utf8').match(/^DATABASE_URL\s*=\s*(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '')
      if (url) return { file, url }
    }
  }
  if (depth === 0) return null
  for (const e of entries) {
    if (e.isDirectory() && !SKIP.has(e.name)) {
      const found = findEnv(path.join(dir, e.name), depth - 1)
      if (found) return found
    }
  }
  return null
}

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
function fromCommand() {
  let pairs
  try {
    pairs = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'doc-workflow.json'), 'utf8'))
  } catch {
    return null
  }
  const pair = (Array.isArray(pairs) ? pairs : [pairs]).find((x) => x?.code && same(x.code, code))
  if (!pair?.dbUrlCommand) return null
  let url
  try {
    url = execSync(pair.dbUrlCommand, { cwd: code, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).trim()
  } catch {
    console.error('DB 확인 불가: doc-workflow.json의 dbUrlCommand가 실패했다')
    process.exit(2)
  }
  if (!url) {
    console.error('DB 확인 불가: doc-workflow.json의 dbUrlCommand가 아무것도 내지 않았다')
    process.exit(2)
  }
  return { file: 'doc-workflow.json의 dbUrlCommand', url }
}

const env = fromCommand() ?? findEnv(code, 3)
if (!env) {
  console.error('DB 확인 불가: doc-workflow.json에 dbUrlCommand가 없고, 코드 폴더의 .env 파일에서 DATABASE_URL을 찾지 못했다')
  process.exit(2)
}
if (!/^postgres(ql)?:\/\//.test(env.url)) {
  console.error('DB 확인 불가: PostgreSQL이 아니다')
  process.exit(2)
}
let pg
try {
  pg = createRequire(path.join(code, 'package.json'))('pg')
} catch {
  console.error('DB 확인 불가: 코드 폴더에 pg 패키지가 없다')
  process.exit(2)
}

console.error(`접속 정보: ${path.isAbsolute(env.file) ? path.relative(code, env.file) : env.file}`)
process.emitWarning = () => {}
const c = new pg.Client({ connectionString: env.url, statement_timeout: 60000 })
try {
  await c.connect()
} catch (e) {
  console.error(`DB 확인 불가: 접속 실패: ${e.message}`)
  process.exit(2)
}
try {
  await c.query('begin transaction read only')
  const r = await c.query(sql)
  const rows = (Array.isArray(r) ? r.at(-1) : r).rows
  console.log(JSON.stringify(rows.slice(0, 200), null, 1))
  if (rows.length > 200) console.log(`… ${rows.length}줄 중 200줄만 보였다`)
} catch (e) {
  console.error(`오류: ${e.message}`)
  process.exitCode = 1
} finally {
  await c.query('rollback').catch(() => {})
  await c.end()
}
