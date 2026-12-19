use crate::*;
use axum::http::{HeaderValue, header::SET_COOKIE};
use crypto::{equal, hash, token};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
pub fn cookie(
    res: &mut Response,
    name: &str,
    value: &str,
    seconds: i64,
    secure: bool,
) -> Result<()> {
    let value = format!(
        "{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={seconds}{}",
        if secure { "; Secure" } else { "" }
    );
    res.headers_mut()
        .append(SET_COOKIE, HeaderValue::from_str(&value)?);
    Ok(())
}
fn clear(res: &mut Response, cfg: &Config) -> Result<()> {
    for name in ["backlogbear", "jeeruh", "vira"] {
        cookie(res, name, "", 0, cfg.secure)?
    }
    Ok(())
}
pub fn owner(me: &V) -> Result<()> {
    if !b(&me["admin"]) {
        return fail(403, "Owner access required.");
    }
    Ok(())
}
pub fn local(cfg: &Config) -> Result<()> {
    if cfg.sso.is_some() {
        return fail(403, "Use single sign-on.");
    }
    Ok(())
}
pub fn credentials(app: &App, req: &mut Request) -> Result<Response> {
    let cfg = &app.cfg;
    local(cfg)?;
    let body = &req.body;
    let address = email(&body["email"])?;
    let pass = s(&body["password"]);
    valid((10..=256).contains(&pass.encode_utf16().count()))?;
    if req.path == "/register" {
        let name = text(&body["name"], 60)?;
        let invite = s(&body["invite"]);
        let title = if invite.is_empty() {
            if body.get("workspace").is_none()
                || (!cfg.setup.is_empty()
                    && !equal(&hash(s(&body["setupToken"])), &hash(&cfg.setup)))
            {
                return fail(403, "Check the bootstrap token or request an invitation.");
            }
            text(&body["workspace"], 60)?
        } else {
            valid(invite.len() == 64)?;
            ""
        };
        let encoded = crypto::password(pass, &token())?;
        return app.tx(|tx| {
            if invite.is_empty() {
                tx.init(&actions::first(title, cfg.hardened))?
            } else {
                let used = tx.db.run(
                    "DELETE FROM invites WHERE token=? AND expires>?",
                    bind![hash(invite), now()],
                )?;
                check(used == 1, "Invalid or expired invitation.")?;
                tx.db.run("UPDATE workspace SET revision=revision+1", &[])?;
            }
            let id = uuid();
            tx.add_user(&id, name, &address, &encoded, invite.is_empty(), None)?;
            tx.audit(
                &id,
                if invite.is_empty() {
                    "workspace.create"
                } else {
                    "member.join"
                },
                json!({}),
            )?;
            tx.authenticate(&id, &address)
        });
    }
    let row = app.tx(|tx| {
        tx.db.one(
            "SELECT id,hash FROM users WHERE email=?",
            bind![cfg.vault.identifier(&address)],
        )
    })?;
    let id = s(&row["id"]);
    if !id.is_empty() {
        req.actor = id.to_owned()
    }
    let original = s(&row["hash"]);
    let salt = original
        .split_once(':')
        .map(|(k, _)| k.to_owned())
        .unwrap_or_else(token);
    let derived = crypto::password(pass, &salt)?;
    if !equal(&derived, original) {
        return fail(401, "Incorrect email or password.");
    }
    app.tx(|tx| {
        if tx
            .db
            .one(
                "SELECT id FROM users WHERE id=? AND hash=?",
                bind![id, original],
            )?
            .is_null()
        {
            return fail(401, "Sign in again.");
        }
        tx.authenticate(id, &address)
    })
}
impl Tx<'_> {
    pub fn demo(&mut self) -> Result<()> {
        let mut seed: V = serde_json::from_str(include_str!("../assets/demo.json"))?;
        let delta = now() - n(&seed["epoch"]);
        let offset = chrono::Utc::now().date_naive() - utc("2026-01-12").unwrap();
        fn shift(v: &mut V, delta: i64, offset: chrono::Duration) {
            match v {
                V::Array(arr) => {
                    for x in arr {
                        shift(x, delta, offset)
                    }
                }
                V::Object(obj) => {
                    for (k, x) in obj {
                        if matches!(
                            k.as_str(),
                            "started" | "time" | "updated" | "created" | "closed"
                        ) && x.is_number()
                        {
                            *x = json!(n(x) + delta)
                        } else if matches!(k.as_str(), "start" | "end" | "due") {
                            if let Some(d) = utc(s(x)) {
                                *x = json!((d + offset).to_string())
                            }
                        } else {
                            shift(x, delta, offset)
                        }
                    }
                }
                _ => {}
            }
        }
        shift(&mut seed["data"], delta, offset);
        self.init(&seed["data"])?;
        for m in a(&seed["members"]) {
            let name = s(&m["name"]);
            let email = format!(
                "{}@acme.studio",
                name.split(' ').next().unwrap_or("").to_lowercase()
            );
            self.add_user(
                s(&m["id"]),
                name,
                &email,
                "",
                b(&m["admin"]),
                Some(n(&m["avatar"]) as i32),
            )?;
        }
        Ok(())
    }
    pub fn add_user(
        &mut self,
        id: &str,
        name: &str,
        email: &str,
        hash: &str,
        admin: bool,
        avatar: Option<i32>,
    ) -> Result<()> {
        let vault = &self.cfg.vault;
        let lookup = vault.identifier(email);
        check(
            self.db
                .one("SELECT id FROM users WHERE email=?", bind![lookup])?
                .is_null(),
            "This email is in use.",
        )?;
        let name = if vault.0.is_some() {
            vault.encrypt(
                json!({"email":email,"name":name}).to_string(),
                &format!("user:{id}"),
            )?
        } else {
            name.into()
        };
        self.db.run(
            "INSERT INTO users(id,email,name,hash,avatar,admin) VALUES(?,?,?,?,?,?)",
            bind![id, lookup, name, hash, avatar, admin as i32],
        )?;
        Ok(())
    }
    pub fn person(&self, row: &V, private: bool) -> Result<V> {
        let id = s(&row["id"]);
        if id.is_empty() {
            return fail(401, "Account unavailable.");
        }
        let decrypted: V;
        let identity = if self.cfg.vault.0.is_some() {
            decrypted = serde_json::from_str(
                &self
                    .cfg
                    .vault
                    .decrypt(s(&row["name"]), &format!("user:{id}"))?,
            )?;
            &decrypted
        } else {
            row
        };
        let mut person = json!({"id":id,"name":identity["name"],"admin":n(&row["admin"])==1});
        if !row["avatar"].is_null() {
            person["avatar"] = row["avatar"].clone()
        }
        if private {
            person["email"] = identity["email"].clone();
            person["readAt"] = row["readAt"].clone()
        }
        Ok(person)
    }
    pub fn members(&mut self) -> Result<Vec<V>> {
        let sql = if self.cfg.demo {
            "SELECT id,email,name,avatar,admin FROM users ORDER BY id"
        } else {
            "SELECT id,email,name,avatar,admin FROM users ORDER BY admin DESC,id"
        };
        self.db
            .rows(sql, &[])?
            .iter()
            .map(|row| self.person(row, false))
            .collect()
    }
    pub fn user(&mut self, req: &mut Request, touch: bool) -> Result<Option<V>> {
        let key = hash(req.session());
        let time = now();
        let mut row=self.db.one("SELECT users.* FROM users JOIN logins ON id=uid WHERE token=? AND expires>? AND last_seen>? AND method=?",bind![key,time,time-self.cfg.idle,self.cfg.method])?;
        if row.is_null() {
            if !self.cfg.demo {
                return Ok(None);
            }
            row = self.db.one("SELECT * FROM users WHERE admin=1", &[])?;
        } else if touch {
            self.db.run(
                "UPDATE logins SET last_seen=? WHERE token=?",
                bind![time, key],
            )?;
        }
        let who = self.person(&row, true)?;
        req.actor = s(&who["id"]).to_owned();
        Ok(Some(who))
    }
    pub fn signed(&mut self, req: &mut Request) -> Result<V> {
        self.user(req, true)?
            .ok_or_else(|| Problem(401, "Sign in to continue.".into()).into())
    }
    pub fn grant(&mut self, id: &str) -> Result<Response> {
        let session = token();
        let time = now();
        self.db
            .run("DELETE FROM logins WHERE expires<=?", bind![time])?;
        self.db.run(
            "INSERT INTO logins VALUES(?,?,?,?,?)",
            bind![
                hash(&session),
                id,
                time + self.cfg.lifetime,
                time,
                self.cfg.method
            ],
        )?;
        self.audit(id, "session.start", json!({}))?;
        let mut res = ok();
        cookie(
            &mut res,
            "backlogbear",
            &session,
            self.cfg.lifetime / 1000,
            self.cfg.secure,
        )?;
        for name in ["jeeruh", "vira"] {
            cookie(&mut res, name, "", 0, self.cfg.secure)?
        }
        Ok(res)
    }
    pub fn logout(&mut self, req: &mut Request) -> Result<Response> {
        let me = self.user(req, false)?;
        self.db.run(
            "DELETE FROM logins WHERE token=?",
            bind![hash(req.session())],
        )?;
        if let Some(u) = me {
            self.audit(s(&u["id"]), "session.end", json!({}))?
        }
        let mut res = ok();
        clear(&mut res, self.cfg)?;
        Ok(res)
    }
    fn authenticate(&mut self, id: &str, email: &str) -> Result<Response> {
        let enrolled = !self
            .db
            .one("SELECT uid FROM factors WHERE uid=?", bind![id])?
            .is_null();
        if !enrolled && !self.cfg.mfa {
            return self.grant(id);
        }
        self.audit(id, "mfa.challenge", json!({}))?;
        let secret = if enrolled {
            String::new()
        } else {
            data_encoding::BASE32_NOPAD.encode(&crypto::random::<20>())
        };
        let key = token();
        let encrypted = self
            .cfg
            .vault
            .encrypt(secret.clone(), &format!("challenge:{id}"))?;
        self.db.run(
            "DELETE FROM challenges WHERE expires<=? OR uid=?",
            bind![now(), id],
        )?;
        self.db.run(
            "INSERT INTO challenges VALUES(?,?,?,?)",
            bind![hash(&key), id, encrypted, now() + 300_000],
        )?;
        let mut out = json!({"challenge":key});
        if !enrolled {
            let label = utf8_percent_encode(email, NON_ALPHANUMERIC);
            out["enroll"] = json!(format!(
                "otpauth://totp/Backlog%20Bear:{label}?issuer=Backlog%20Bear&secret={secret}&algorithm=SHA1&digits=6&period=30"
            ))
        }
        Ok(reply(out))
    }
    pub fn mfa(&mut self, body: &V) -> Result<Response> {
        local(self.cfg)?;
        let code = s(&body["code"]);
        let challenge = s(&body["challenge"]);
        valid(pattern!(r"^[0-9]{6}$").is_match(code) && challenge.len() == 64)?;
        let row = self.db.one(
            "SELECT * FROM challenges WHERE token=? AND expires>?",
            bind![hash(challenge), now()],
        )?;
        if row.is_null() {
            return fail(401, "Expired verification. Sign in again.");
        }
        let uid = s(&row["uid"]);
        let factor = self
            .db
            .one("SELECT * FROM factors WHERE uid=?", bind![uid])?;
        let vault = &self.cfg.vault;
        let secret = if factor.is_null() {
            vault.decrypt(s(&row["payload"]), &format!("challenge:{uid}"))?
        } else {
            vault.decrypt(s(&factor["secret"]), &format!("factor:{uid}"))?
        };
        let mut valid_counter = None;
        for counter in [now() / 30000, now() / 30000 - 1, now() / 30000 + 1] {
            if equal(&crypto::totp(&secret, counter)?, code) && counter > n(&factor["counter"]) {
                valid_counter = Some(counter)
            }
        }
        let Some(counter) = valid_counter else {
            return fail(401, "Invalid or previously used code.");
        };
        self.db
            .run("DELETE FROM challenges WHERE uid=?", bind![uid])?;
        self.db.run("INSERT INTO factors VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET counter=excluded.counter",bind![uid,vault.encrypt(secret,&format!("factor:{uid}"))?,counter])?;
        self.audit(uid, "mfa.verified", json!({}))?;
        self.grant(uid)
    }
    pub fn remove_member(&mut self, id: &str) -> Result<()> {
        for table in ["logins", "challenges", "factors"] {
            self.db
                .run(&format!("DELETE FROM {table} WHERE uid=?"), bind![id])?;
        }
        self.db
            .run("UPDATE identities SET disabled=1 WHERE uid=?", bind![id])?;
        check(
            self.db
                .run("DELETE FROM users WHERE admin=0 AND id=?", bind![id])?
                == 1,
            "Choose an existing non-owner member.",
        )?;
        let (mut data, rev) = self.load()?;
        for issue in array(&mut data["issues"])? {
            for k in ["watchers", "restrictedTo"] {
                if let Some(arr) = issue.get_mut(k).and_then(V::as_array_mut) {
                    arr.retain(|u| u != id)
                }
            }
            if issue["assignee"] == id {
                issue["assignee"] = V::Null
            }
        }
        if let Some(fs) = data.get_mut("filters").and_then(V::as_array_mut) {
            fs.retain(|f| f["owner"] != id)
        }
        for p in array(&mut data["projects"])? {
            if p["access"].is_object() {
                obj(&mut p["access"]["grants"])?.remove(id);
            }
            if p["config"].is_object() {
                array(&mut p["config"]["rules"])?
                    .retain(|r| r["action"] != "Assign to" || r["value"] != id)
            }
        }
        self.save(&data, rev)
    }
}
