import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'
import type { PoolClient } from 'pg'

type Value = string | number | null | Uint8Array
type Row = Record<string, Value>
const postgresText = (sql: string) => {
  let n = 0
  return sql.replace(/\?/g, () => '$' + ++n)
}

export class Query {
  connection: DatabaseSync | PoolClient
  constructor(connection: DatabaseSync | PoolClient) {
    this.connection = connection
  }
  async rows(sql: string, ...params: Value[]): Promise<Row[]> {
    const db = this.connection
    if (db instanceof DatabaseSync) return db.prepare(sql).all(...params) as Row[]
    return (await db.query(postgresText(sql), params)).rows
  }
  async one(sql: string, ...params: Value[]): Promise<Row | undefined> {
    return (await this.rows(sql, ...params))[0]
  }
  async run(sql: string, ...params: Value[]) {
    const db = this.connection
    if (db instanceof DatabaseSync) return Number(db.prepare(sql).run(...params).changes)
    return (await db.query(postgresText(sql), params)).rowCount ?? 0
  }
  async exec(sql: string) {
    const db = this.connection
    if (db instanceof DatabaseSync) db.exec(sql)
    else await db.query(sql)
  }
}

export class Database {
  sqlite?: DatabaseSync
  pool?: pg.Pool
  private queue = Promise.resolve()
  constructor(path: string) {
    if (/^postgres(ql)?:\/\//i.test(path)) {
      this.pool = new pg.Pool({ connectionString: path, max: 8, connectionTimeoutMillis: 8000 })
      this.pool.on('error', () => console.error('Database pool connection lost'))
    } else {
      this.sqlite = new DatabaseSync(path)
      this.sqlite.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
    }
  }
  // Serialize snapshots and audit appends together, including across PostgreSQL processes.
  async transaction<T>(fn: (q: Query) => Promise<T>): Promise<T> {
    if (this.pool) {
      const client = await this.pool.connect()
      try {
        return await this.begin(new Query(client), fn, true)
      } finally {
        client.release()
      }
    }
    const task = this.queue.then(() => this.begin(new Query(this.sqlite!), fn, false))
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }
  private async begin<T>(q: Query, fn: (q: Query) => Promise<T>, postgres: boolean) {
    await q.exec(postgres ? 'BEGIN' : 'BEGIN IMMEDIATE')
    try {
      if (postgres) await q.exec('SELECT pg_advisory_xact_lock(8827589)')
      const value = await fn(q)
      await q.exec('COMMIT')
      return value
    } catch (e) {
      await q.exec('ROLLBACK')
      throw e
    }
  }
  async close() {
    await this.queue
    this.sqlite?.close()
    await this.pool?.end()
  }
}

export async function schema(q: Query, postgres: boolean) {
  await q.exec(`
    CREATE TABLE IF NOT EXISTS workspace(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, revision INTEGER NOT NULL,demo INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,hash TEXT NOT NULL,avatar INTEGER,admin INTEGER NOT NULL,"readAt" BIGINT NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS logins(token TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),expires BIGINT NOT NULL,last_seen BIGINT NOT NULL,method TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS integration_tokens(id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, project TEXT NOT NULL, name TEXT NOT NULL, scope TEXT NOT NULL, expires BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS invites(token TEXT PRIMARY KEY,expires BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,mime TEXT NOT NULL,body ${postgres ? 'BYTEA' : 'BLOB'} NOT NULL);
    CREATE TABLE IF NOT EXISTS factors(uid TEXT PRIMARY KEY REFERENCES users(id),secret TEXT NOT NULL,counter BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges(token TEXT PRIMARY KEY,uid TEXT NOT NULL,payload TEXT NOT NULL,expires BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS identities(subject TEXT PRIMARY KEY,uid TEXT UNIQUE NOT NULL,disabled INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS security_meta(name TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_log(seq BIGINT PRIMARY KEY, event TEXT NOT NULL, previous TEXT NOT NULL, signature TEXT NOT NULL);
  `)
  if (postgres) {
    await q.exec(`
      CREATE OR REPLACE FUNCTION vira_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Audit entries are immutable'; END;
      $$;
      CREATE OR REPLACE TRIGGER vira_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
        FOR EACH STATEMENT EXECUTE FUNCTION vira_no_change();
    `)
  } else {
    await q.exec(`
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'append only'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT,'append only'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_replace BEFORE INSERT ON audit_log
        WHEN EXISTS (SELECT 1 FROM audit_log WHERE seq = NEW.seq)
        BEGIN SELECT RAISE(ABORT,'append only'); END;
    `)
  }
}
