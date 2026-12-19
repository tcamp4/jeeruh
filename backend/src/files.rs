use crate::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};

fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}
fn validate_file(name: &str, bytes: &[u8]) -> Result<&'static str> {
    check(
        (1..=4 * 1024 * 1024).contains(&bytes.len()),
        "Choose a nonempty file up to 4 MiB.",
    )?;
    check(pattern!(r"^[^./\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069][^/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]{0,118}\.[a-zA-Z]{2,4}$").is_match(name),"Use a short, plain filename.")?;
    let ext = name.rsplit('.').next().unwrap_or_default().to_lowercase();
    match (ext.as_str(), image_mime(bytes)) {
        ("jpg" | "jpeg", Some("image/jpeg")) => Ok("image/jpeg"),
        ("png", Some("image/png")) => Ok("image/png"),
        ("webp", Some("image/webp")) => Ok("image/webp"),
        ("pdf", _)
            if bytes.starts_with(b"%PDF-")
                && bytes[bytes.len().saturating_sub(1024)..]
                    .windows(5)
                    .any(|w| w == b"%%EOF") =>
        {
            Ok("application/pdf")
        }
        ("txt" | "log", _) if !bytes.contains(&0) => {
            check(
                std::str::from_utf8(bytes).is_ok(),
                "Text files must use UTF-8.",
            )?;
            Ok("text/plain")
        }
        _ => fail(
            400,
            "Choose a PDF, PNG, JPEG, WebP, text or log file with the correct extension.",
        ),
    }
}
pub fn download(tx: &mut Tx, me: &V, path: &str) -> Result<Response> {
    let (kind, id) = if let Some(id) = path.strip_prefix("/files/") {
        ("file", id)
    } else {
        ("image", path.trim_start_matches("/images/"))
    };
    let (data, _) = tx.load()?;
    let key = json!(id);
    let Some(issue) = a(&data["issues"]).iter().find(|i| {
        if kind == "image" {
            i["cover"]["id"] == id
        } else {
            by(&i["files"], "id", &key).is_some()
        }
    }) else {
        return fail(404, "File unavailable.");
    };
    access::allowed(&data, &issue["id"], me, false)?;
    let row = tx
        .db
        .one("SELECT body,mime FROM images WHERE id=?", bind![id])?;
    if row.is_null() {
        return fail(404, "File unavailable.");
    }
    let body = tx
        .cfg
        .vault
        .open(&STANDARD.decode(s(&row["body"]))?, &format!("{kind}:{id}"))?;
    tx.audit(
        s(&me["id"]),
        &format!("{kind}.download"),
        json!({"targets":[issue["id"],id]}),
    )?;
    let mut res = body.into_response();
    let h = res.headers_mut();
    h.insert(
        "content-security-policy",
        "default-src 'none'; sandbox".parse()?,
    );
    if kind == "file" {
        let f = by(&issue["files"], "id", &key).ok_or_else(invalid)?;
        h.insert(
            "content-disposition",
            format!(
                "attachment; filename*=UTF-8''{}",
                utf8_percent_encode(s(&f["name"]), NON_ALPHANUMERIC)
            )
            .parse()?,
        );
    } else {
        h.insert("content-type", s(&row["mime"]).parse()?);
    }
    Ok(res)
}
pub fn change(tx: &mut Tx, me: &V, req: &Request) -> Result<Response> {
    let (mut data, rev) = tx.load()?;
    if req
        .param("revision")
        .parse::<i64>()
        .map_err(|_| invalid())?
        != rev
    {
        return stale();
    }
    let key = json!(req.param("issue"));
    let current = access::allowed(&data, &key, me, true)?;
    check(
        !access::closed(
            access::project(&data, &current["project"])?,
            &current["sprint"],
        ),
        "Closed sprint issues are read-only.",
    )?;
    let mut issue = current.clone();
    let idx = position(&data["issues"], "id", &key).ok_or_else(invalid)?;
    let file = req.path == "/files";
    let kind = if file { "file" } else { "image" };
    let remove = req.mime == "application/json";
    let id = if file && remove {
        text(&req.body["remove"], 64)?.to_owned()
    } else {
        uuid()
    };
    let msg = if file {
        let files = array(&mut issue["files"])?;
        if remove {
            let Some(index) = files.iter().position(|f| f["id"] == id) else {
                return fail(404, "File unavailable.");
            };
            if !b(&me["admin"]) && files[index]["author"] != me["id"] {
                return fail(403, "Only the uploader or owner can remove this file.");
            }
            tx.db.run("DELETE FROM images WHERE id=?", bind![id])?;
            files.remove(index);
            "removed a file"
        } else {
            check(
                files.len() < 10,
                "An issue can have up to ten files plus a cover.",
            )?;
            let mime = validate_file(&req.filename, &req.bytes)?;
            let body = tx.cfg.vault.seal(&req.bytes, &format!("file:{id}"))?;
            tx.db
                .run("INSERT INTO images VALUES(?,?,?)", bind![id, mime, body])?;
            files.push(json!({"id":id,"name":req.filename,"size":req.bytes.len(),"author":me["id"],"time":now()}));
            "attached a file"
        }
    } else {
        if let Some(prev) = issue["cover"]["id"].as_str() {
            tx.db.run("DELETE FROM images WHERE id=?", bind![prev])?;
        }
        if remove {
            valid(b(&req.body["remove"]))?;
            obj(&mut issue)?.remove("cover");
            "removed the attached image"
        } else {
            check(
                image_mime(&req.bytes) == Some(&req.mime),
                "Choose a PNG, JPEG or WebP image.",
            )?;
            let body = tx.cfg.vault.seal(&req.bytes, &format!("image:{id}"))?;
            tx.db.run(
                "INSERT INTO images VALUES(?,?,?)",
                bind![id, req.mime, body],
            )?;
            issue["cover"] = json!({"id":id,"name":"Attachment"});
            "attached an image"
        }
    };
    actions::activity(&mut data, &mut issue, me, msg, &[], &[])?;
    data["issues"][idx] = issue;
    tx.save(&data, rev)?;
    let targets = if file { json!([key, id]) } else { json!([key]) };
    tx.audit(
        s(&me["id"]),
        &format!("{kind}.{}", if remove { "remove" } else { "upload" }),
        json!({"targets":targets}),
    )?;
    tx.snapshot(me, data, rev + 1)
}
fn cell(value: String) -> String {
    let prefix = if pattern!(r"^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])").is_match(&value) {
        "'"
    } else {
        ""
    };
    format!("\"{prefix}{}\"", value.replace('"', "\"\""))
}
fn line(row: Vec<String>) -> String {
    row.into_iter().map(cell).collect::<Vec<_>>().join(",")
}
pub fn csv(tx: &mut Tx, me: &V, body: &V) -> Result<Response> {
    auth::owner(me)?;
    let keys = a(&body["ids"]);
    valid(
        (1..=10000).contains(&keys.len())
            && keys
                .iter()
                .all(|v| v.as_str().is_some_and(|k| k.len() <= 50)),
    )?;
    let (data, rev) = tx.load()?;
    if body["revision"] != rev {
        return stale();
    }
    let data = access::visible(data, me)?;
    let people = V::Array(tx.members()?);
    let map = access::graph(&data);
    let mut seen = HashSet::new();
    let mut rows = vec![];
    let mut projects = HashSet::new();
    for k in keys {
        if !seen.insert(s(k)) {
            continue;
        }
        let Some(&i) = map.get(s(k)) else {
            return fail(404, "Issue unavailable.");
        };
        rows.push(i);
        projects.insert(s(&i["project"]));
    }
    let mut customs = vec![];
    for p in a(&data["projects"])
        .iter()
        .filter(|p| projects.contains(s(&p["key"])))
    {
        for f in a(&p["config"]["fields"]) {
            if !customs.contains(&&f["name"]) {
                customs.push(&f["name"])
            }
        }
    }
    let mut head: Vec<_> = [
        "Issue key",
        "Summary",
        "Description",
        "Issue Type",
        "Status",
        "Priority",
        "Assignee",
        "Parent key",
        "Story Points",
        "Original Estimate",
        "Due Date",
        "Component/s",
        "Fix Version/s",
        "Labels",
        "Labels",
        "Labels",
        "Labels",
        "Labels",
        "Source key",
        "Sprint",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    head.extend(customs.iter().map(|k| format!("custom.{}", s(k))));
    let mut lines = vec![line(head)];
    for i in &rows {
        let p = access::project(&data, &i["project"])?;
        let mut row = ["id", "title", "description", "kind", "status", "priority"]
            .map(|k| display(&i[k]))
            .to_vec();
        row.push(
            by(&people, "id", &i["assignee"])
                .map(|m| display(&m["name"]))
                .unwrap_or_default(),
        );
        row.extend([
            display(&i["parent"]),
            display(&i["points"]),
            if n(&i["estimate"]) > 0 {
                (n(&i["estimate"]) * 60).to_string()
            } else {
                String::new()
            },
            display(&i["due"]),
            display(&i["component"]),
            display(&i["version"]),
        ]);
        row.extend((0..5).map(|idx| display(&i["labels"][idx])));
        row.push(display(&i["sourceKey"]));
        row.push(
            by(&p["sprints"], "id", &i["sprint"])
                .map(|t| display(&t["name"]))
                .unwrap_or_default(),
        );
        row.extend(customs.iter().map(|c| {
            by(&p["config"]["fields"], "name", c)
                .map(|f| display(&i["custom"][s(&f["id"])]))
                .unwrap_or_default()
        }));
        lines.push(line(row));
    }
    tx.audit(
        s(&me["id"]),
        "issues.csv",
        json!({"count":rows.len(),"targets":rows.iter().map(|i|&i["id"]).collect::<Vec<_>>()}),
    )?;
    Ok(reply(
        json!({"csv":format!("\u{feff}{}",lines.join("\r\n"))}),
    ))
}
