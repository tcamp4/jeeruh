use crate::*;
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{ConnectInfo, DefaultBodyLimit, FromRequest, Multipart, State},
    http::{HeaderMap, Method, StatusCode},
    routing::any,
};
use std::net::{IpAddr, SocketAddr};
use tower_http::{
    compression::CompressionLayer,
    services::{ServeDir, ServeFile},
};

type RequestLimits = HashMap<(IpAddr, &'static str), (i64, u32)>;

pub struct App {
    pub cfg: Config,
    store: Store,
    pub idp: Option<sso::Provider>,
    limits: Mutex<RequestLimits>,
    workers: Arc<tokio::sync::Semaphore>,
    passwords: Arc<tokio::sync::Semaphore>,
}
impl App {
    pub fn new(cfg: Config, store: Store) -> Result<Self> {
        let idp = cfg.sso.as_ref().map(sso::Provider::discover).transpose()?;
        Ok(Self {
            cfg,
            store,
            idp,
            limits: Mutex::new(HashMap::new()),
            workers: Arc::new(tokio::sync::Semaphore::new(16)),
            passwords: Arc::new(tokio::sync::Semaphore::new(2)),
        })
    }
    pub fn tx<T>(&self, f: impl FnOnce(&mut Tx) -> Result<T>) -> Result<T> {
        self.store.transaction(&self.cfg, f)
    }
    fn limit(&self, ip: IpAddr, path: &str) -> Result<()> {
        let (key, max) = match path {
            "/login" | "/register" | "/sso" | "/sso/callback" => ("auth", 20),
            "/mfa" => ("mfa", 10),
            "/invite" => ("invite", 12),
            "/csv" => ("csv", 15),
            "/images" => ("images", 30),
            "/files" => ("files", 30),
            "/ask" => ("ask", 30),
            "/tokens" => ("tokens", 12),
            p if p.starts_with("/v1/tools/") => ("tools", 120),
            _ => return Ok(()),
        };
        let mut limits = self.limits.lock().unwrap();
        let t = now();
        limits.retain(|_, v| v.0 > t);
        let entry = limits.entry((ip, key)).or_insert((t + 60_000, 0));
        entry.1 += 1;
        if entry.1 > max {
            return fail(429, "Too many attempts. Try again in one minute.");
        }
        Ok(())
    }
    fn dispatch(&self, req: &mut Request) -> Result<Response> {
        let path = req.path.clone();
        let route = (req.post, path.as_str());
        let cfg = &self.cfg;
        match route {
            (false, "/health") => {
                return self.tx(|tx| {
                    tx.db.one("SELECT 1 AS ok", &[])?;
                    Ok(ok())
                });
            }
            (false, "/state") => {
                return self.tx(|tx| {
                    let Some(me) = tx.user(req, req.active)? else {
                        let screen = if cfg.sso.is_some() {
                            "sso"
                        } else if tx.revision()? != 0 {
                            "login"
                        } else if cfg.setup.is_empty() {
                            "setup"
                        } else {
                            "bootstrap"
                        };
                        return Ok(reply(json!({"screen":screen})));
                    };
                    if req.param("user") == s(&me["id"])
                        && req.param("revision") == tx.revision()?.to_string()
                    {
                        return Ok(StatusCode::NO_CONTENT.into_response());
                    }
                    tx.fresh(&me)
                });
            }
            (false, "/sso" | "/sso/callback") => return sso::handle(self, req),
            (true, "/register" | "/login") => return auth::credentials(self, req),
            (true, "/mfa") => return self.tx(|tx| tx.mfa(&req.body)),
            (true, "/logout") => return self.tx(|tx| tx.logout(req)),
            (true, "/ask") => return agent::ask(self, req),
            (false, "/v1/openapi.json") if cfg.integrations => {
                return Ok((
                    [("content-type", "application/json")],
                    include_str!("../assets/openapi.json"),
                )
                    .into_response());
            }
            (true, p) if cfg.integrations && p.starts_with("/v1/tools/") => {
                return self.tx(|tx| tools::call(tx, req, &p[10..]));
            }
            (_, p) if p.starts_with("/v1/") || (!cfg.integrations && p.starts_with("/tokens")) => {
                return fail(404, "Unknown endpoint.");
            }
            _ => {}
        }
        self.tx(|tx| {
            let me = tx.signed(req)?;
            let id = s(&me["id"]);
            let body = &req.body;
            match route {
                (true, "/invite") => {
                    auth::local(cfg)?;
                    auth::owner(&me)?;
                    let token = crypto::token();
                    tx.db
                        .run("DELETE FROM invites WHERE expires<=?", bind![now()])?;
                    tx.db.run(
                        "INSERT INTO invites VALUES(?,?)",
                        bind![crypto::hash(&token), now() + 172_800_000],
                    )?;
                    tx.audit(id, "invite.create", json!({}))?;
                    Ok(reply(json!({"token":token})))
                }
                (true, "/revoke-invites") => {
                    auth::owner(&me)?;
                    tx.db.run("DELETE FROM invites", &[])?;
                    tx.audit(id, "invite.revoke", json!({}))?;
                    Ok(ok())
                }
                (true, "/remove-member") => {
                    auth::owner(&me)?;
                    let uid = text(&body["id"], 128)?;
                    tx.remove_member(uid)?;
                    tx.audit(id, "member.remove", json!({"targets":[uid]}))?;
                    tx.fresh(&me)
                }
                (false, "/audit") => {
                    auth::owner(&me)?;
                    let full = req.param("export") == "1";
                    tx.audit(
                        id,
                        if full { "audit.export" } else { "audit.read" },
                        json!({}),
                    )?;
                    Ok(reply(tx.verify(full)?))
                }
                (true, "/csv") => files::csv(tx, &me, body),
                (false, "/export") => {
                    auth::owner(&me)?;
                    let (mut data, _) = tx.load()?;
                    tx.audit(
                        id,
                        "workspace.export",
                        json!({"count":a(&data["issues"]).len()}),
                    )?;
                    if let Some(filters) = data.get_mut("filters").and_then(V::as_array_mut) {
                        filters.retain(|f| !f["project"].is_null() || f["owner"] == id)
                    }
                    data["members"] = V::Array(tx.members()?);
                    Ok(reply(data))
                }
                (true, "/read") => {
                    let time = now();
                    tx.db
                        .run("UPDATE users SET \"readAt\"=? WHERE id=?", bind![time, id])?;
                    tx.audit(id, "inbox.clear", json!({}))?;
                    Ok(reply(json!({"readAt":time})))
                }
                (true, "/action") => {
                    let (mut data, rev) = tx.checkout()?;
                    // A single edit keeps ordering and visibility stable. Legacy clients, new
                    // sprint baselines and changes to access still receive a full snapshot.
                    let cmd = &body["action"];
                    let compact = body["deltaFor"] == me["id"]
                        && cmd["type"] == "update"
                        && cmd["fields"].get("restrictedTo").is_none()
                        && cmd["fields"].get("parent").is_none()
                        && a(&data["projects"])
                            .iter()
                            .all(|p| !p["sprints"][0]["started"].is_null());
                    tx.commit(&me, &mut data, rev, body)?;
                    if compact {
                        tx.delta(&me, data, rev + 1, &cmd["id"])
                    } else {
                        tx.snapshot(&me, data, rev + 1)
                    }
                }
                (false, p) if p.starts_with("/files/") || p.starts_with("/images/") => {
                    files::download(tx, &me, p)
                }
                (true, "/files" | "/images") => files::change(tx, &me, req),
                (false, "/tokens") | (true, "/tokens" | "/tokens/revoke") => {
                    tools::tokens(tx, &me, req)
                }
                _ => fail(404, "Unknown endpoint."),
            }
        })
    }
}
pub struct Request {
    pub actor: String,
    pub post: bool,
    pub path: String,
    pub headers: HeaderMap,
    pub query: HashMap<String, String>,
    pub body: V,
    pub bytes: Vec<u8>,
    pub mime: String,
    pub filename: String,
    active: bool,
}
impl Request {
    pub fn param(&self, key: &str) -> &str {
        self.query.get(key).map(String::as_str).unwrap_or_default()
    }
    pub fn header(&self, key: &str) -> &str {
        self.headers
            .get(key)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
    }
    pub fn cookie(&self, key: &str) -> &str {
        self.header("cookie")
            .split(';')
            .filter_map(|c| c.trim().split_once('='))
            .find(|(k, _)| *k == key)
            .map(|(_, v)| v)
            .unwrap_or_default()
    }
    pub fn session(&self) -> &str {
        ["backlogbear", "jeeruh", "vira"]
            .into_iter()
            .map(|name| self.cookie(name))
            .find(|value| pattern!(r"^[a-f0-9]{64}$").is_match(value))
            .unwrap_or_default()
    }
    async fn parse(&mut self, req: axum::extract::Request) -> Result<()> {
        if !self.post {
            return Ok(());
        }
        let marker = ["x-backlogbear", "x-jeeruh", "x-vira"]
            .iter()
            .find_map(|name| self.headers.get(*name));
        if marker.is_none_or(|v| v != "1") {
            return fail(403, "Invalid request format.");
        }
        let json = self.mime == "application/json";
        let file = self.path == "/files" && self.mime == "multipart/form-data";
        let image = self.path == "/images"
            && matches!(
                self.mime.as_str(),
                "image/webp" | "image/jpeg" | "image/png"
            );
        if !json && !file && !image {
            return fail(403, "Invalid request format.");
        }
        if file {
            let mut form = Multipart::from_request(req, &())
                .await
                .map_err(|_| invalid())?;
            let field = form
                .next_field()
                .await
                .map_err(|_| invalid())?
                .ok_or_else(invalid)?;
            valid(field.name() == Some("file"))?;
            self.filename = field.file_name().ok_or_else(invalid)?.to_owned();
            self.bytes = field.bytes().await.map_err(|_| invalid())?.to_vec();
            valid(form.next_field().await.map_err(|_| invalid())?.is_none())?;
        } else {
            let bytes = to_bytes(
                req.into_body(),
                if json { 512 * 1024 } else { 4 * 1024 * 1024 },
            )
            .await
            .map_err(|_| Problem(413, "Request too large.".into()))?;
            if json {
                self.body = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
                valid(self.body.is_object())?
            } else {
                self.bytes = bytes.to_vec()
            }
        }
        Ok(())
    }
}
fn error(code: u16, message: &str) -> Response {
    (
        StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        Json(json!({"error":message})),
    )
        .into_response()
}
async fn handle(
    State(app): State<Arc<App>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    input: axum::extract::Request,
) -> Response {
    if !matches!(*input.method(), Method::GET | Method::HEAD | Method::POST) {
        return error(405, "Unknown method.");
    }
    let path = input
        .uri()
        .path()
        .strip_prefix("/api")
        .unwrap_or_default()
        .to_owned();
    let headers = input.headers().clone();
    let mime = headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let active = ["x-backlogbear-active", "x-jeeruh-active", "x-vira-active"]
        .iter()
        .find_map(|k| headers.get(*k))
        .is_some_and(|v| v == "1");
    let mut req = Request {
        post: input.method() == Method::POST,
        headers,
        path,
        active,
        actor: "anonymous".into(),
        query: url::form_urlencoded::parse(input.uri().query().unwrap_or("").as_bytes())
            .into_owned()
            .collect(),
        body: V::Null,
        bytes: vec![],
        mime,
        filename: String::new(),
    };
    let limit = app.limit(addr.ip(), &req.path);
    let password = if matches!(req.path.as_str(), "/login" | "/register") {
        app.passwords.clone().try_acquire_owned().ok()
    } else {
        None
    };
    if matches!(req.path.as_str(), "/login" | "/register") && password.is_none() {
        return error(429, "Please try again.");
    }
    let Ok(slot) = app.workers.clone().try_acquire_owned() else {
        return error(503, "Busy. Retry shortly.");
    };
    let parsed = match limit {
        Ok(()) => req.parse(input).await,
        Err(e) => Err(e),
    };
    tokio::task::spawn_blocking(move || {
        let _permits = (slot, password);
        match parsed.and_then(|_| app.dispatch(&mut req)) {
            Ok(res) => res,
            Err(err) => {
                let (code, msg) = err
                    .downcast_ref::<Problem>()
                    .map(|e| (e.0, e.1.as_str()))
                    .unwrap_or((500, "Something went wrong on the server."));
                // Never copy arbitrary URLs, body data or credentials into logs.
                let route = match req.path.as_str() {
                    "/action" | "/ask" | "/login" | "/mfa" | "/register" | "/images" | "/files"
                    | "/tokens" | "/audit" | "/csv" | "/export" | "/invite" | "/remove-member" => {
                        req.path.as_str()
                    }
                    p if p.starts_with("/v1/tools/") => "/v1/tools/:name",
                    _ => "request",
                };
                if app
                    .tx(|tx| {
                        tx.audit(
                            &req.actor,
                            &format!("denied.{route}"),
                            json!({"result":code}),
                        )
                    })
                    .is_err()
                {
                    return error(503, "Storage unavailable.");
                }
                error(code, msg)
            }
        }
    })
    .await
    .unwrap_or_else(|_| error(500, "Service unavailable."))
}
async fn headers(req: axum::http::Request<Body>, next: axum::middleware::Next) -> Response {
    let api = req.uri().path().starts_with("/api/");
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert("x-frame-options", "DENY".parse().unwrap());
    if api {
        h.insert("cache-control", "no-store".parse().unwrap());
    } else {
        h.insert("content-security-policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'".parse().unwrap());
    }
    res
}
pub async fn serve(app: Arc<App>, host: &str, port: u16) -> Result<()> {
    let router = Router::new()
        .route("/api/{*path}", any(handle))
        .route("/api", any(handle))
        .fallback_service(
            ServeDir::new("dist")
                .fallback(ServeFile::new("dist/index.html"))
                .precompressed_gzip(),
        )
        .layer(DefaultBodyLimit::max(4 * 1024 * 1024 + 8192))
        .layer(axum::middleware::from_fn(headers))
        .layer(CompressionLayer::new())
        .with_state(app);
    let socket = tokio::net::TcpListener::bind((host, port)).await?;
    println!("Backlog Bear · http://{}", socket.local_addr()?);
    axum::serve(
        socket,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;
    Ok(())
}
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("SIGTERM");
        tokio::select! {_=term.recv()=>{},_=tokio::signal::ctrl_c()=>{}}
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
