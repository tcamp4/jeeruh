// Opt-in, disposable cluster. Never use an operator's DATABASE_URL or PGDATA.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { startNative } from './native.ts'
import { issueDefaults } from '../shared/model.ts'

const binary = process.env.BACKLOGBEAR_TEST_BINARY
if (binary && process.env.BACKLOGBEAR_TEST_PG === '1') {
  test('fresh PostgreSQL provisioning, managed-schema operation, attachments and restart', async (t) => {
    const dir = await mkdtemp('/tmp/backlogbear-pg-')
    const data = join(dir, 'cluster')
    const clean = { PATH: process.env.PATH, LC_ALL: 'C' }
    const run = (program: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
      execFileSync(program, args, { cwd: dir, env: { ...clean, ...env }, encoding: 'utf8', timeout: 30000 })
    let running = false
    let app: Awaited<ReturnType<typeof startNative>> | undefined
    t.after(async () => {
      await app?.stop()
      if (running) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
      await rm(dir, { recursive: true, force: true })
    })
    run('initdb', [
      '-D',
      data,
      '-U',
      'test_owner',
      '--auth-local=trust',
      '--auth-host=reject',
      '--no-locale',
      '-E',
      'UTF8',
    ])
    run('pg_ctl', [
      '-D',
      data,
      '-l',
      join(dir, 'log'),
      '-o',
      "-c listen_addresses='' -k " + dir,
      '-w',
      'start',
    ])
    running = true
    const url = (user: string) =>
      'postgresql://' + user + '@' + encodeURIComponent(dir) + '/postgres?sslmode=disable'
    const keys = {
      BACKLOGBEAR_POSTGRES_ADMIN: url('test_owner'),
      BACKLOGBEAR_DB_PASSWORD: randomBytes(32).toString('hex'),
      BACKLOGBEAR_BACKUP_PASSWORD: randomBytes(32).toString('hex'),
    }
    run(resolve(binary), ['provision'], keys)
    run(resolve(binary), ['provision'], keys)
    const launch = () =>
      startNative(binary, dir, join(dir, 'unused.sqlite'), false, null, {
        BACKLOGBEAR_MANAGED_SCHEMA: 'true',
        DATABASE_URL: url('vira_app'),
        BACKLOGBEAR_DATA_KEY: '3'.repeat(64),
        BACKLOGBEAR_AUDIT_KEY: '4'.repeat(64),
      })
    app = await launch()
    const headers = { 'Content-Type': 'application/json', 'X-BacklogBear': '1' }
    const registration = await fetch(app.url + '/api/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspace: 'PG',
        name: 'Test',
        email: 'example@example.test',
        password: 'temporary-test-user',
      }),
    })
    assert.equal(registration.status, 200, await registration.text())
    const Cookie = registration.headers.get('set-cookie')!.split(';')[0]
    const issue = await fetch(app.url + '/api/action', {
      method: 'POST',
      headers: { ...headers, Cookie },
      body: JSON.stringify({
        revision: 1,
        action: { type: 'create', project: 'PRJ', fields: { ...issueDefaults(null), title: 'PG issue' } },
      }),
    })
    assert.equal(issue.status, 200, await issue.text())
    const form = new FormData()
    form.set('file', new File(['PG file'], 'notes.txt'))
    const upload = await fetch(app.url + '/api/files?issue=PRJ-1&revision=2', {
      method: 'POST',
      headers: { 'X-BacklogBear': '1', Cookie },
      body: form,
    })
    assert.equal(upload.status, 200, await upload.text())
    await app.stop()
    app = await launch()
    const snapshot = await (await fetch(app.url + '/api/state', { headers: { Cookie } })).json()
    assert.equal(snapshot.security.postgres, true)
    assert.equal(snapshot.issues[0].title, 'PG issue')
    const file = await fetch(app.url + '/api/files/' + snapshot.issues[0].files[0].id, {
      headers: { Cookie },
    })
    assert.equal(await file.text(), 'PG file')
    assert.equal(
      run('psql', [
        '-h',
        dir,
        '-U',
        'vira_app',
        '-d',
        'postgres',
        '-Atc',
        "SELECT has_table_privilege('audit_log','UPDATE')",
      ]).trim(),
      'f',
    )
  })
}
