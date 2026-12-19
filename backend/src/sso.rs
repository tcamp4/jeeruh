use crate::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use config::Sso;
use crypto::{hash, token};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use reqwest::blocking::Client;
use sha2::{Digest, Sha256};
use url::Url;
const COOKIE: &str = "__Host-backlogbear-flow";
struct Flow {
    state: String,
    verifier: String,
    nonce: String,
    expires: i64,
}
pub struct Provider {
    client: Client,
    authorize: Url,
    exchange: Url,
    keys: Url,
    basic: bool,
    flows: Mutex<HashMap<String, Flow>>,
}
impl Sso {
    pub fn binding(&self) -> String {
        hash(&json!([self.issuer, self.client, self.owner]).to_string())
    }
    fn callback(&self) -> String {
        format!("{}/api/sso/callback", self.origin)
    }
}
pub fn client(timeout: u64) -> Result<Client> {
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(std::time::Duration::from_secs(timeout));
    if let Ok(path) = std::env::var("NODE_EXTRA_CA_CERTS") {
        for cert in reqwest::Certificate::from_pem_bundle(&std::fs::read(path)?)? {
            builder = builder.add_root_certificate(cert)
        }
    }
    Ok(builder.build()?)
}
pub fn response(res: reqwest::blocking::Response) -> Result<V> {
    use std::io::Read;
    anyhow::ensure!(res.status().is_success());
    let mut buf = Vec::new();
    res.take(2_097_153).read_to_end(&mut buf)?;
    anyhow::ensure!(buf.len() <= 2_097_152);
    Ok(serde_json::from_slice(&buf)?)
}
impl Provider {
    pub fn discover(cfg: &Sso) -> Result<Self> {
        let client = client(15)?;
        let doc = response(
            client
                .get(format!(
                    "{}/.well-known/openid-configuration",
                    cfg.issuer.trim_end_matches('/')
                ))
                .send()?,
        )?;
        anyhow::ensure!(doc["issuer"] == cfg.issuer, "Unexpected identity issuer");
        let endpoint = |name: &str| -> Result<Url> {
            let u = Url::parse(s(&doc[name]))?;
            anyhow::ensure!(
                u.origin() == Url::parse(&cfg.issuer)?.origin()
                    && u.username().is_empty()
                    && u.password().is_none()
                    && u.fragment().is_none(),
                "Unexpected identity endpoint"
            );
            Ok(u)
        };
        let methods = a(&doc["token_endpoint_auth_methods_supported"]);
        Ok(Self {
            client,
            authorize: endpoint("authorization_endpoint")?,
            exchange: endpoint("token_endpoint")?,
            keys: endpoint("jwks_uri")?,
            basic: !methods.is_empty() && !methods.contains(&json!("client_secret_post")),
            flows: Mutex::new(HashMap::new()),
        })
    }
    fn start(&self, cfg: &Sso) -> Result<Response> {
        let flow = Flow {
            state: token(),
            verifier: token(),
            nonce: token(),
            expires: now() + 300000,
        };
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(flow.verifier.as_bytes()));
        let mut uri = self.authorize.clone();
        uri.query_pairs_mut().extend_pairs([
            ("client_id", cfg.client.as_str()),
            ("scope", "openid email profile"),
            ("response_type", "code"),
            ("state", &flow.state),
            ("nonce", &flow.nonce),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("redirect_uri", &cfg.callback()),
        ]);
        if !cfg.acr.is_empty() {
            uri.query_pairs_mut().append_pair("acr_values", &cfg.acr);
        }
        let mut flows = self.flows.lock().unwrap();
        flows.retain(|_, f| f.expires > now());
        if flows.len() >= 3000 {
            return fail(429, "Too many pending sign-ins.");
        }
        let handle = token();
        flows.insert(hash(&handle), flow);
        let mut res = redirect(uri.as_str())?;
        auth::cookie(&mut res, COOKIE, &handle, 300, true)?;
        Ok(res)
    }
    fn finish(&self, cfg: &Sso, req: &Request) -> Result<V> {
        let flow = self
            .flows
            .lock()
            .unwrap()
            .remove(&hash(req.cookie(COOKIE)))
            .ok_or_else(invalid)?;
        valid(
            flow.expires > now()
                && crypto::equal(&flow.state, req.param("state"))
                && !req.param("code").is_empty()
                && !req.query.contains_key("error"),
        )?;
        valid(!req.query.contains_key("iss") || req.param("iss") == cfg.issuer)?;
        let callback = cfg.callback();
        let mut form = vec![
            ("grant_type", "authorization_code"),
            ("code", req.param("code")),
            ("code_verifier", &flow.verifier),
            ("redirect_uri", &callback),
        ];
        let mut post = self.client.post(self.exchange.clone());
        if self.basic {
            post = post.basic_auth(&cfg.client, Some(&cfg.secret));
        } else {
            form.extend([
                ("client_id", cfg.client.as_str()),
                ("client_secret", cfg.secret.as_str()),
            ])
        }
        let tokens = response(post.form(&form).send()?)?;
        let jwt = s(&tokens["id_token"]);
        let head = decode_header(jwt)?;
        valid(head.alg == Algorithm::RS256)?;
        let jwks: JwkSet =
            serde_json::from_value(response(self.client.get(self.keys.clone()).send()?)?)?;
        let key = match head.kid {
            Some(k) => jwks.find(&k),
            None if jwks.keys.len() == 1 => jwks.keys.first(),
            _ => None,
        }
        .ok_or_else(invalid)?;
        let mut checks = Validation::new(Algorithm::RS256);
        checks.set_issuer(&[&cfg.issuer]);
        checks.set_audience(&[&cfg.client]);
        checks.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
        checks.validate_nbf = true;
        let claims = decode::<V>(jwt, &DecodingKey::from_jwk(key)?, &checks)?.claims;
        valid(
            crypto::equal(s(&claims["nonce"]), &flow.nonce)
                && claims["iat"]
                    .as_i64()
                    .is_some_and(|t| t <= now() / 1000 + 60),
        )?;
        if a(&claims["aud"]).len() > 1 || claims.get("azp").is_some() {
            valid(claims["azp"] == cfg.client)?
        }
        identity(&claims, cfg)?;
        Ok(claims)
    }
}
fn identity(c: &V, cfg: &Sso) -> Result<()> {
    valid(
        !s(&c["sub"]).is_empty()
            && b(&c["email_verified"])
            && email(&c["email"]).is_ok()
            && a(&c["groups"]).contains(&json!(cfg.group))
            && (cfg.acr.is_empty() || c["acr"] == cfg.acr),
    )?;
    if c.get("name").is_some() {
        valid(!s(&c["name"]).trim().is_empty())?
    }
    Ok(())
}
fn federate(tx: &mut Tx, cfg: &Sso, c: &V) -> Result<Response> {
    let binding = cfg.binding();
    let first = tx.revision()? == 0;
    if !first {
        valid(
            tx.db.one(
                "SELECT value FROM security_meta WHERE name='sso-binding'",
                &[],
            )?["value"]
                == binding,
        )?
    }
    let subject = hash(&json!([cfg.issuer, c["sub"]]).to_string());
    let row = tx
        .db
        .one("SELECT * FROM identities WHERE subject=?", bind![subject])?;
    valid(n(&row["disabled"]) == 0)?;
    if let Some(id) = row["uid"].as_str() {
        return tx.grant(id);
    }
    let admin = c["sub"] == cfg.owner;
    if first {
        valid(admin)?;
        tx.init(&actions::first("Backlog Bear", tx.cfg.hardened))?;
        tx.db.run(
            "INSERT INTO security_meta VALUES('sso-binding',?)",
            bind![binding],
        )?;
    }
    let id = uuid();
    let addr = email(&c["email"])?;
    let name: String = c["name"]
        .as_str()
        .unwrap_or(&addr)
        .trim()
        .chars()
        .take(60)
        .collect();
    tx.add_user(&id, &name, &addr, "", admin, None)?;
    tx.db.run(
        "INSERT INTO identities(subject,uid) VALUES(?,?)",
        bind![subject, id],
    )?;
    tx.db.run("UPDATE workspace SET revision=revision+1", &[])?;
    tx.audit(&id, "identity.provision", json!({}))?;
    tx.grant(&id)
}
fn redirect(url: &str) -> Result<Response> {
    let mut res = ().into_response();
    *res.status_mut() = axum::http::StatusCode::FOUND;
    res.headers_mut().insert("location", url.parse()?);
    Ok(res)
}
pub fn handle(app: &App, req: &mut Request) -> Result<Response> {
    let (Some(idp), Some(cfg)) = (&app.idp, &app.cfg.sso) else {
        return fail(403, "Single sign-on is disabled.");
    };
    if req.path == "/sso" {
        return idp.start(cfg);
    }
    let mut res = match idp
        .finish(cfg, req)
        .and_then(|c| app.tx(|tx| federate(tx, cfg, &c)))
    {
        Ok(grant) => {
            let mut r = redirect("/")?;
            for cookie in grant.headers().get_all("set-cookie") {
                r.headers_mut().append("set-cookie", cookie.clone());
            }
            r
        }
        Err(_) => {
            app.tx(|tx| tx.audit("anonymous", "sso.denied", json!({"result":403})))?;
            redirect("/?sso=denied")?
        }
    };
    auth::cookie(&mut res, COOKIE, "", 0, true)?;
    auth::cookie(&mut res, "__Host-jeeruh-flow", "", 0, true)?;
    Ok(res)
}
