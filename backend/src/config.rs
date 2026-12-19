use crate::*;
use anyhow::{Context, ensure};
use std::{collections::HashMap, env, fs, path::PathBuf};
use url::Url;

pub struct Sso {
    pub issuer: String,
    pub origin: String,
    pub client: String,
    pub secret: String,
    pub group: String,
    pub owner: String,
    pub acr: String,
}
pub struct Model {
    pub structured: bool,
    pub url: String,
    pub names: Vec<String>,
    pub personal: bool,
    pub key: String,
}
pub struct Config {
    pub db: String,
    pub postgres: bool,
    pub managed: bool,
    pub demo: bool,
    pub vault: crypto::Vault,
    pub audit: Option<[u8; 32]>,
    pub lifetime: i64,
    pub idle: i64,
    pub secure: bool,
    pub hardened: bool,
    pub isolated: bool,
    pub mfa: bool,
    pub integrations: bool,
    pub setup: String,
    pub privacy: String,
    pub model: Option<Model>,
    pub sso: Option<Sso>,
    pub method: String,
}
pub struct Env(HashMap<String, String>);
impl Env {
    pub fn read() -> Result<Self> {
        let mut vars = HashMap::new();
        for (k, v) in env::vars() {
            let key = ["BACKLOGBEAR_", "JEERUH_", "VIRA_"]
                .iter()
                .find_map(|p| k.strip_prefix(p))
                .unwrap_or(&k);
            if key == k && !matches!(key, "DATABASE_URL" | "DATABASE_URL_FILE") {
                continue;
            }
            if let Some(old) = vars.insert(key.to_owned(), v.clone()) {
                ensure!(old == v, "Conflicting settings for BACKLOGBEAR_{key}")
            }
        }
        Ok(Self(vars))
    }
    fn get(&self, k: &str) -> &str {
        self.0.get(k).map(String::as_str).unwrap_or("")
    }
    fn flag(&self, k: &str) -> Result<bool> {
        match self.get(k) {
            "true" => Ok(true),
            "" | "false" => Ok(false),
            _ => anyhow::bail!("Invalid boolean for {k}"),
        }
    }
    fn secret(&self, k: &str) -> Result<String> {
        let v = self.get(k);
        let path = self.get(&format!("{k}_FILE"));
        if path.is_empty() {
            return Ok(v.into());
        }
        ensure!(v.is_empty(), "Use only one source for {k}");
        Ok(fs::read_to_string(path)
            .with_context(|| format!("Reading {k}_FILE"))?
            .trim()
            .to_owned())
    }
    pub fn required(&self, k: &str) -> Result<String> {
        let v = self.secret(k)?;
        ensure!(!v.is_empty(), "Missing {k}");
        Ok(v)
    }
    fn key(&self, k: &str) -> Result<Option<[u8; 32]>> {
        let v = self.secret(k)?;
        if v.is_empty() {
            return Ok(None);
        }
        let mut buf = [0; 32];
        hex::decode_to_slice(v, &mut buf)
            .with_context(|| format!("{k} must be a 32-byte hex key"))?;
        Ok(Some(buf))
    }
    fn sqlite(&self, demo: bool) -> Result<String> {
        if !self.get("DB").is_empty() {
            return Ok(self.get("DB").into());
        }
        let dir = PathBuf::from(if self.get("DATA_DIR").is_empty() {
            "data"
        } else {
            self.get("DATA_DIR")
        });
        fs::create_dir_all(&dir)?;
        let path = if demo {
            dir.join("demo.sqlite")
        } else {
            let files =
                ["backlogbear.sqlite", "jeeruh.sqlite", "vira.sqlite"].map(|name| dir.join(name));
            let mut existing = files.iter().filter(|p| p.exists());
            let picked = existing.next().unwrap_or(&files[0]);
            ensure!(
                existing.next().is_none(),
                "Multiple databases. Specify BACKLOGBEAR_DB."
            );
            picked.clone()
        };
        Ok(path.to_string_lossy().into_owned())
    }
    pub fn config(&self, dev: bool) -> Result<Config> {
        let demo = dev && self.get("DEMO") != "false";
        let hardened = self.flag("HARDENED")?;
        let isolated = hardened || self.flag("AIR_GAP")?;
        let mfa = hardened || self.flag("REQUIRE_MFA")?;
        let privacy = match self.get("AI_PRIVACY") {
            "" if hardened => "block",
            "" => "redact",
            v => v,
        }
        .to_owned();
        ensure!(
            matches!(privacy.as_str(), "block" | "redact") || (!hardened && privacy == "off"),
            "Invalid AI privacy policy"
        );
        let sso = match self.get("AUTH") {
            "" | "local" => None,
            "oidc" => {
                let issuer = self.required("OIDC_ISSUER")?;
                let origin = self.required("ORIGIN")?;
                let url = Url::parse(&issuer)?;
                ensure!(
                    url.scheme() == "https"
                        && url.username().is_empty()
                        && url.password().is_none()
                        && url.query().is_none()
                        && url.fragment().is_none()
                        && origin.starts_with("https://")
                        && Url::parse(&origin)?.origin().ascii_serialization() == origin,
                    "Use HTTPS for SSO and an origin without a path"
                );
                ensure!(
                    !isolated
                        || url.origin().ascii_serialization() == self.get("IDP_ALLOWED_ORIGIN"),
                    "Pin the isolated identity origin"
                );
                Some(Sso {
                    issuer,
                    origin,
                    client: self.required("OIDC_CLIENT_ID")?,
                    secret: self.required("OIDC_CLIENT_SECRET")?,
                    group: self.required("OIDC_GROUP")?,
                    owner: self.required("OWNER_SUB")?,
                    acr: if mfa {
                        self.required("OIDC_ACR")?
                    } else {
                        self.get("OIDC_ACR").into()
                    },
                })
            }
            _ => anyhow::bail!("Unsupported authentication mode"),
        };
        ensure!(
            !dev || (!isolated && !mfa && sso.is_none()),
            "Use production with security controls"
        );
        let secure = hardened || sso.is_some() || self.flag("SECURE_COOKIE")?;
        let setup = self.secret("SETUP_TOKEN")?;
        let vault = crypto::Vault(self.key("DATA_KEY")?);
        let audit = self.key("AUDIT_KEY")?;
        ensure!(
            !mfa || sso.is_some() || vault.0.is_some(),
            "Local MFA requires a data key"
        );
        ensure!(
            !hardened
                || (vault.0.is_some()
                    && audit.is_some()
                    && vault.0 != audit
                    && (sso.is_some() || setup.len() >= 32)),
            "Hardened mode requires distinct keys and a bootstrap token or SSO"
        );
        let idle = match self.get("IDLE_MINUTES") {
            "" if hardened => 15,
            "" => 60,
            v => v.parse::<i64>()?,
        };
        ensure!(
            idle >= 1 && idle <= if hardened { 30 } else { 1440 },
            "Invalid idle timeout"
        );
        let lifetime = if hardened {
            8 * 3_600_000
        } else {
            14 * 86_400_000i64
        };
        let method = crypto::hash(
            &match &sso {
                Some(t) => json!([
                    t.issuer, t.client, t.owner, t.group, t.acr, mfa, hardened, lifetime
                ]),
                None => json!([null, null, null, null, null, mfa, hardened, lifetime]),
            }
            .to_string(),
        );
        let integrations = !mfa
            && sso.is_none()
            && (!self.0.contains_key("INTEGRATIONS") || self.flag("INTEGRATIONS")?);
        let endpoint = self.get("AI_URL");
        let model_id = self.get("AI_MODEL");
        let personal = self.flag("AI_PERSONAL_KEYS")?;
        ensure!(
            endpoint.is_empty() == model_id.is_empty(),
            "Set both AI_URL and AI_MODEL"
        );
        ensure!(
            !personal || (!isolated && !endpoint.is_empty()),
            "Personal keys require a non-isolated endpoint"
        );
        let model = if endpoint.is_empty() {
            None
        } else {
            let url = Url::parse(endpoint)?;
            ensure!(
                matches!(url.scheme(), "http" | "https")
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url.fragment().is_none(),
                "Invalid inference URL"
            );
            ensure!(
                !personal
                    || url.scheme() == "https"
                    || matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
                "Use HTTPS for personal keys"
            );
            ensure!(
                !isolated
                    || matches!(
                        endpoint,
                        "http://model:8080/v1" | "http://127.0.0.1:8080/v1"
                    ),
                "Isolated inference requires the internal model service"
            );
            let allowed = self.get("AI_ALLOWED_MODELS");
            let list: Vec<_> = allowed
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect();
            ensure!(
                (!isolated && allowed.is_empty()) || list.contains(&model_id),
                "Default model must be allowed"
            );
            let mut names = vec![model_id.to_owned()];
            if !isolated {
                for item in list {
                    if !names.iter().any(|v| v == item) {
                        names.push(item.into())
                    }
                }
            }
            ensure!(
                names.len() <= 40
                    && names
                        .iter()
                        .all(|v| v.len() <= 180 && !v.chars().any(char::is_control)),
                "Invalid model names"
            );
            Some(Model {
                structured: isolated || self.flag("AI_STRUCTURED")?,
                url: endpoint.trim_end_matches('/').into(),
                names,
                personal,
                key: self.secret("AI_KEY")?,
            })
        };
        let url = if demo {
            String::new()
        } else {
            self.secret("DATABASE_URL")?
        };
        let postgres = !url.is_empty();
        let db = if postgres {
            let p = Url::parse(&url)?;
            ensure!(
                matches!(p.scheme(), "postgres" | "postgresql"),
                "DATABASE_URL must use PostgreSQL"
            );
            ensure!(
                !isolated
                    || (matches!(p.host_str(), Some("postgres" | "127.0.0.1" | "localhost"))
                        && p.query().is_none()
                        && p.fragment().is_none()),
                "Isolated mode requires internal PostgreSQL"
            );
            url
        } else {
            self.sqlite(demo)?
        };
        Ok(Config {
            db,
            postgres,
            managed: self.flag("MANAGED_SCHEMA")?,
            demo,
            vault,
            audit,
            lifetime,
            idle: idle * 60_000,
            secure,
            hardened,
            isolated,
            mfa,
            integrations,
            setup,
            privacy,
            model,
            sso,
            method,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config_env() -> Env {
        Env(HashMap::from([
            ("DB".into(), ":memory:".into()),
            ("HARDENED".into(), "true".into()),
            ("SETUP_TOKEN".into(), "x".repeat(32)),
            ("DATA_KEY".into(), "1".repeat(64)),
            ("AUDIT_KEY".into(), "2".repeat(64)),
        ]))
    }
    #[test]
    fn isolated_setup_fails_closed() {
        let mut env = config_env();
        let cfg = env.config(false).unwrap();
        assert!(cfg.secure && cfg.mfa && cfg.isolated && !cfg.integrations);
        assert_eq!(cfg.privacy, "block");
        assert!(env.config(true).is_err());
        for (name, value) in [
            ("DATA_KEY", "2".repeat(64)),
            ("AI_PRIVACY", "off".into()),
            ("AI_PERSONAL_KEYS", "true".into()),
            ("IDLE_MINUTES", "31".into()),
        ] {
            let mut invalid = config_env();
            invalid.0.insert(name.into(), value);
            assert!(invalid.config(false).is_err(), "{name}");
        }
        env.0.insert("AI_URL".into(), "http://model:8080/v1".into());
        env.0.insert("AI_MODEL".into(), "local".into());
        assert!(env.config(false).is_err());
        env.0.insert("AI_ALLOWED_MODELS".into(), "local".into());
        assert!(env.config(false).unwrap().model.unwrap().structured);
        env.0.insert("AI_URL".into(), "https://example.test".into());
        assert!(env.config(false).is_err());
    }

    #[test]
    fn encrypted_workspace_and_audit_share_a_transaction() -> Result<()> {
        let cfg = config_env().config(false)?;
        let store = Store::open(&cfg)?;
        let aborted: Result<()> = store.transaction(&cfg, |tx| {
            tx.init(&actions::first("Test", true))?;
            tx.audit("test", "example", json!({}))?;
            fail(409, "Rollback test")
        });
        assert!(aborted.is_err());
        store.transaction(&cfg, |tx| {
            assert_eq!(tx.revision()?, 0);
            assert_eq!(tx.verify(true)?["count"], 0);
            tx.init(&actions::first("Test", true))?;
            tx.audit("test", "example", json!({}))?;
            Ok(())
        })?;
        store.transaction(&cfg, |tx| {
            assert_eq!(tx.load()?.0["name"], "Test");
            assert_eq!(tx.verify(true)?["count"], 1);
            assert!(!s(&tx.db.one("SELECT body FROM workspace", &[])?["body"]).contains("Test"));
            Ok(())
        })
    }
}
