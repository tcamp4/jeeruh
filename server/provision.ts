// Run separately as a database administrator. The runtime principal only
// receives data privileges and cannot alter the audit table or its triggers.
import { Database, schema } from './database.ts'
import { secret } from './security.ts'
const password = secret('BACKLOGBEAR_DB_PASSWORD')
const admin = secret('BACKLOGBEAR_POSTGRES_ADMIN')
const backup = secret('BACKLOGBEAR_BACKUP_PASSWORD')
if (!password || !/^[a-f0-9]{64}$/.test(password) || !backup || !/^[a-f0-9]{64}$/.test(backup) || !admin)
  throw new Error('Provide the database administrator URL and the random application password')
const db = new Database(admin)
try {
  await db.transaction(async (q) => {
    await schema(q, true)
    await q.exec('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    const role = await q.one("SELECT 1 FROM pg_roles WHERE rolname='vira_app'")
    if (!role) await q.exec('CREATE ROLE vira_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE')
    // The password is constrained to 64 hexadecimal characters above.
    await q.exec("ALTER ROLE vira_app PASSWORD '" + password + "'")
    if (!(await q.one("SELECT 1 FROM pg_roles WHERE rolname='vira_backup'"))) {
      await q.exec('CREATE ROLE vira_backup LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE')
    }
    await q.exec("ALTER ROLE vira_backup PASSWORD '" + backup + "'")
    await q.exec(`
      GRANT USAGE ON SCHEMA public TO vira_backup;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO vira_backup;
      GRANT USAGE ON SCHEMA public TO vira_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON workspace, users, logins, integration_tokens, invites, images, factors, challenges, identities TO vira_app;
      GRANT SELECT, INSERT ON security_meta,audit_log TO vira_app;
      REVOKE UPDATE, DELETE, TRUNCATE ON security_meta,audit_log FROM vira_app;
    `)
  })
} finally {
  await db.close()
}
