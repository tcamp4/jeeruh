use crate::*;
use anyhow::ensure;
use base64::{Engine, engine::general_purpose::STANDARD};
use postgres::types::{ToSql, Type};
use rusqlite::{
    Connection, params_from_iter,
    types::{Value as Param, ValueRef},
};
use std::{sync::Mutex, time::Duration};

pub enum Database {
    SQLite(Connection),
    Postgres(Box<postgres::Client>),
}
fn pg_params(args: &[Param], types: &[Type]) -> Result<Vec<Box<dyn ToSql + Sync>>> {
    let mut out: Vec<Box<dyn ToSql + Sync>> = Vec::new();
    ensure!(args.len() == types.len(), "Parameter count mismatch");
    for (v, t) in args.iter().zip(types) {
        out.push(match v {
            Param::Null if *t == Type::INT4 => Box::new(None::<i32>),
            Param::Null => Box::new(None::<String>),
            Param::Integer(i) if *t == Type::INT4 => Box::new(i32::try_from(*i)?),
            Param::Integer(i) => Box::new(*i),
            Param::Text(s) => Box::new(s.clone()),
            Param::Blob(bytes) => Box::new(bytes.clone()),
            Param::Real(x) => Box::new(*x),
        });
    }
    Ok(out)
}
fn placeholders(sql: &str) -> String {
    let mut i = 0;
    sql.chars()
        .fold(String::with_capacity(sql.len()), |mut buf, c| {
            if c == '?' {
                i += 1;
                buf.push('$');
                buf.push_str(&i.to_string())
            } else {
                buf.push(c)
            }
            buf
        })
}
impl Database {
    fn open(db: &str, postgres: bool) -> Result<Self> {
        if postgres {
            let mut cfg = db.parse::<postgres::Config>()?;
            cfg.connect_timeout(Duration::from_secs(8));
            let mut tls = native_tls::TlsConnector::builder();
            if let Ok(file) = std::env::var("PGSSLROOTCERT") {
                tls.add_root_certificate(native_tls::Certificate::from_pem(&std::fs::read(file)?)?);
            }
            let conn = cfg.connect(postgres_native_tls::MakeTlsConnector::new(tls.build()?))?;
            Ok(Self::Postgres(Box::new(conn)))
        } else {
            if let Some(dir) = std::path::Path::new(db).parent() {
                std::fs::create_dir_all(dir)?
            }
            let conn = Connection::open(db)?;
            conn.execute_batch(
                "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;",
            )?;
            Ok(Self::SQLite(conn))
        }
    }
    fn exec(&mut self, sql: &str) -> Result<()> {
        match self {
            Self::SQLite(c) => c.execute_batch(sql)?,
            Self::Postgres(c) => c.batch_execute(sql)?,
        }
        Ok(())
    }
    fn transaction<T>(&mut self, f: impl FnOnce(&mut Self) -> Result<T>) -> Result<T> {
        match self {
            Self::SQLite(_) => self.exec("BEGIN IMMEDIATE")?,
            Self::Postgres(_) => self.exec("BEGIN; SELECT pg_advisory_xact_lock(8827589)")?,
        }
        let result = f(self).and_then(|v| {
            self.exec("COMMIT")?;
            Ok(v)
        });
        if result.is_err() {
            let _ = self.exec("ROLLBACK");
        }
        result
    }
    fn schema(&mut self) -> Result<()> {
        let sql = include_str!("../assets/schema.sql");
        if matches!(self, Self::Postgres(_)) {
            self.exec(&sql.replace(" BLOB ", " BYTEA "))?;
            self.exec(include_str!("../assets/postgres.sql"))
        } else {
            self.exec(sql)?;
            self.exec(include_str!("../assets/sqlite.sql"))
        }
    }
    pub fn run(&mut self, sql: &str, args: &[Param]) -> Result<u64> {
        Ok(match self {
            Self::SQLite(c) => c.execute(sql, params_from_iter(args))? as u64,
            Self::Postgres(c) => {
                let stmt = c.prepare(&placeholders(sql))?;
                let params = pg_params(args, stmt.params())?;
                c.execute(
                    &stmt,
                    &params.iter().map(|x| x.as_ref()).collect::<Vec<_>>(),
                )?
            }
        })
    }
    pub fn rows(&mut self, sql: &str, args: &[Param]) -> Result<Vec<V>> {
        let mut out = Vec::new();
        match self {
            Self::SQLite(c) => {
                let mut stmt = c.prepare_cached(sql)?;
                let names: Vec<String> =
                    stmt.column_names().into_iter().map(str::to_owned).collect();
                let mut rows = stmt.query(params_from_iter(args))?;
                while let Some(row) = rows.next()? {
                    let mut r = json!({});
                    for (i, k) in names.iter().enumerate() {
                        r[k] = match row.get_ref(i)? {
                            ValueRef::Integer(v) => V::from(v),
                            ValueRef::Null => V::Null,
                            ValueRef::Text(v) => V::String(std::str::from_utf8(v)?.to_owned()),
                            ValueRef::Blob(v) => V::String(STANDARD.encode(v)),
                            ValueRef::Real(v) => V::from(v),
                        };
                    }
                    out.push(r)
                }
            }
            Self::Postgres(c) => {
                let stmt = c.prepare(&placeholders(sql))?;
                let params = pg_params(args, stmt.params())?;
                for row in c.query(
                    &stmt,
                    &params.iter().map(|x| x.as_ref()).collect::<Vec<_>>(),
                )? {
                    let mut r = json!({});
                    for (i, col) in row.columns().iter().enumerate() {
                        r[col.name()] = match *col.type_() {
                            Type::INT4 => json!(row.try_get::<_, Option<i32>>(i)?),
                            Type::INT8 => json!(row.try_get::<_, Option<i64>>(i)?),
                            Type::BYTEA => {
                                V::String(STANDARD.encode(row.try_get::<_, Vec<u8>>(i)?))
                            }
                            _ => json!(row.try_get::<_, Option<String>>(i)?),
                        };
                    }
                    out.push(r)
                }
            }
        }
        Ok(out)
    }
    pub fn one(&mut self, sql: &str, args: &[Param]) -> Result<V> {
        Ok(self.rows(sql, args)?.into_iter().next().unwrap_or_default())
    }
    fn meta(&mut self, name: &str) -> Result<String> {
        Ok(
            s(&self.one("SELECT value FROM security_meta WHERE name=?", bind![name])?["value"])
                .into(),
        )
    }
    fn bind_key(&mut self, name: &str, value: &str) -> Result<()> {
        let saved = self.meta(name)?;
        ensure!(
            saved.is_empty() || saved == value,
            "Mismatched {name} key. Check the original installation settings."
        );
        if saved.is_empty() {
            self.run("INSERT INTO security_meta VALUES(?,?)", bind![name, value])?;
        }
        Ok(())
    }
}
// At most one parsed document per process. Encrypted workspaces always
// bypass reuse. A transaction takes ownership and only returns a document
// after the HTTP response has been built. No per-user view enters this cache.
type Document = Option<(V, i64)>;
pub struct Store {
    db: Mutex<(Database, Document)>,
    key: Vec<u8>,
}
pub struct Tx<'a> {
    pub db: &'a mut Database,
    pub cfg: &'a Config,
    key: &'a [u8],
    document: &'a mut Document,
}
impl Store {
    pub fn open(cfg: &Config) -> Result<Self> {
        let mut db = Database::open(&cfg.db, cfg.postgres)?;
        let key = db.transaction(|db| {
            if !cfg.managed {
                db.schema()?
            }
            let mode = db.one("SELECT demo FROM workspace", &[])?;
            if !mode.is_null() {
                ensure!(
                    (n(&mode["demo"]) != 0) == cfg.demo,
                    "Use separate databases for demo and production."
                );
                let binding = db.meta("sso-binding")?;
                ensure!(
                    binding == cfg.sso.as_ref().map(|t| t.binding()).unwrap_or_default(),
                    "Changing sign-in methods or SSO ownership requires an identity migration"
                );
                ensure!(
                    cfg.vault.0.is_none() || !db.meta("data")?.is_empty(),
                    "Use a new database for encryption"
                );
            }
            db.bind_key("data", &cfg.vault.identifier("vira-data-v1"))?;
            let key = if let Some(k) = cfg.audit {
                k.to_vec()
            } else {
                let mut local = db.meta("local-audit")?;
                if local.is_empty() {
                    local = crypto::token();
                    db.bind_key("local-audit", &local)?;
                }
                hex::decode(local)?
            };
            db.bind_key("audit", &crypto::sign(&key, "vira-audit-v1"))?;
            let mut tx = Tx {
                db,
                cfg,
                key: &key,
                document: &mut None,
            };
            tx.verify(false)?;
            if mode.is_null() && cfg.demo {
                tx.demo()?
            }
            Ok(key)
        })?;
        Ok(Self {
            db: Mutex::new((db, None)),
            key,
        })
    }
    pub fn transaction<T>(&self, cfg: &Config, f: impl FnOnce(&mut Tx) -> Result<T>) -> Result<T> {
        let mut db = self
            .db
            .lock()
            .map_err(|_| anyhow::anyhow!("Store unavailable"))?;
        let (db, document) = &mut *db;
        if matches!(&*db,Database::Postgres(c) if c.is_closed()) {
            *document = None;
            *db = Database::open(&cfg.db, true)?
        }
        let result = db.transaction(|db| {
            f(&mut Tx {
                db,
                cfg,
                key: &self.key,
                document,
            })
        });
        // In particular, COMMIT may fail after the response was serialized.
        if result.is_err() {
            *document = None;
        }
        result
    }
}
impl Tx<'_> {
    pub fn checkout(&mut self) -> Result<(V, i64)> {
        if let Some((data, revision)) = self.document.take()
            && self.revision()? == revision
        {
            return Ok((data, revision));
        }
        self.load()
    }
    pub fn remember(&mut self, data: V, revision: i64) {
        if self.cfg.vault.0.is_none() {
            *self.document = Some((data, revision))
        }
    }
    pub fn revision(&mut self) -> Result<i64> {
        Ok(n(
            &self.db.one("SELECT revision FROM workspace", &[])?["revision"],
        ))
    }
    pub fn load(&mut self) -> Result<(V, i64)> {
        let row = self.db.one("SELECT body,revision FROM workspace", &[])?;
        check(!row.is_null(), "Create your workspace first.")?;
        let body = self.cfg.vault.decrypt(s(&row["body"]), "workspace")?;
        Ok((serde_json::from_str(&body)?, n(&row["revision"])))
    }
    pub fn save(&mut self, data: &V, rev: i64) -> Result<()> {
        *self.document = None;
        let body = self
            .cfg
            .vault
            .encrypt(serde_json::to_string(data)?, "workspace")?;
        if self.db.run(
            "UPDATE workspace SET body=?,revision=revision+1 WHERE revision=?",
            bind![body, rev],
        )? != 1
        {
            return stale();
        }
        Ok(())
    }
    pub fn init(&mut self, data: &V) -> Result<()> {
        if self.revision()? != 0 {
            return fail(403, "Request an invitation from the owner.");
        }
        let body = self
            .cfg
            .vault
            .encrypt(serde_json::to_string(data)?, "workspace")?;
        self.db.run(
            "INSERT INTO workspace VALUES(1,?,1,?)",
            bind![body, self.cfg.demo as i32],
        )?;
        Ok(())
    }
    pub fn audit(&mut self, actor: &str, action: &str, details: V) -> Result<()> {
        let last = self.db.one(
            "SELECT seq,signature FROM audit_log ORDER BY seq DESC LIMIT 1",
            &[],
        )?;
        let seq = n(&last["seq"]) + 1;
        let prev = last["signature"].as_str().unwrap_or("GENESIS");
        let mut event = json!({"at":chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis,true),"result":200,"actor":actor,"action":action});
        merge(&mut event, &details)?;
        let text = event.to_string();
        let signature = crypto::sign(self.key, &format!("{seq}|{prev}|{text}"));
        self.db.run(
            "INSERT INTO audit_log VALUES(?,?,?,?)",
            bind![seq, text, prev, signature],
        )?;
        Ok(())
    }
    pub fn verify(&mut self, full: bool) -> Result<V> {
        let mut records = self.db.rows(
            "SELECT seq,event,previous,signature FROM audit_log ORDER BY seq",
            &[],
        )?;
        let mut prev = "GENESIS";
        for (i, row) in records.iter().enumerate() {
            let seq = i as i64 + 1;
            let signature = crypto::sign(self.key, &format!("{seq}|{prev}|{}", s(&row["event"])));
            ensure!(
                n(&row["seq"]) == seq
                    && row["previous"] == prev
                    && crypto::equal(&signature, s(&row["signature"])),
                "Audit integrity verification failed"
            );
            prev = s(&row["signature"]);
        }
        let head = prev.to_owned();
        let count = records.len();
        if !full {
            records.reverse();
            records.truncate(100)
        }
        Ok(json!({"head":head,"count":count,"records":records}))
    }
}
pub fn provision(env: &config::Env) -> Result<()> {
    let url = env.required("POSTGRES_ADMIN")?;
    let mut db = Database::open(&url, true)?;
    db.transaction(|db| {
        db.schema()?;
        db.exec("REVOKE CREATE ON SCHEMA public FROM PUBLIC")?;
        // Preserve the installed role names. Only the administrator command
        // accepts these hex credentials or changes role assignments.
        for (role, key) in [
            ("vira_app", "DB_PASSWORD"),
            ("vira_backup", "BACKUP_PASSWORD"),
        ] {
            let password = env.required(key)?;
            ensure!(
                pattern!(r"^[a-f0-9]{64}$").is_match(&password),
                "Expected a 64-character hexadecimal password"
            );
            if db
                .one("SELECT rolname FROM pg_roles WHERE rolname=?", bind![role])?
                .is_null()
            {
                db.exec(&format!(
                    "CREATE ROLE {role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE"
                ))?;
            }
            db.exec(&format!("ALTER ROLE {role} PASSWORD '{password}'"))?;
        }
        db.exec(include_str!("../assets/grants.sql"))
    })
}
