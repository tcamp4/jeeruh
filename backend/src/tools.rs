use crate::*;
use access::role;

pub fn tokens(tx: &mut Tx, me: &V, req: &Request) -> Result<Response> {
    let user = s(&me["id"]);
    if !req.post {
        let mut rows=tx.db.rows("SELECT id,project,name,scope,expires FROM integration_tokens WHERE uid=? AND expires>? ORDER BY expires",bind![user,now()])?;
        for row in &mut rows {
            row["name"] = json!(
                tx.cfg
                    .vault
                    .decrypt(s(&row["name"]), &format!("integration:{}", s(&row["id"])))?
            );
        }
        return Ok(reply(V::Array(rows)));
    }
    let body = &req.body;
    let fields = body.as_object().ok_or_else(invalid)?;
    if req.path == "/tokens/revoke" {
        let id = s(&body["id"]);
        valid(fields.len() == 1 && uuid::Uuid::parse_str(id).is_ok())?;
        if tx.db.run(
            "DELETE FROM integration_tokens WHERE uid=? AND id=?",
            bind![user, id],
        )? == 0
        {
            return fail(404, "Token unavailable.");
        }
        tx.audit(user, "integration.revoke", json!({"targets":[id]}))?;
        return Ok(ok());
    }
    valid(
        fields
            .keys()
            .all(|k| matches!(k.as_str(), "project" | "name" | "scope" | "days")),
    )?;
    let name = text(&body["name"], 50)?;
    let project = text(&body["project"], 8)?;
    let scope = body.get("scope").map(s).unwrap_or("read");
    let days = body.get("days").map(n).unwrap_or(7);
    valid(matches!(scope, "read" | "write") && matches!(days, 1 | 7 | 30))?;
    let (data, _) = tx.load()?;
    let access = access::project(&data, &body["project"]).map_or("none", |p| role(p, me));
    if access == "none" || (scope == "write" && access != "editor") {
        return fail(403, "Insufficient project access.");
    }
    tx.db.run(
        "DELETE FROM integration_tokens WHERE expires<=?",
        bind![now()],
    )?;
    check(
        n(&tx.db.one(
            "SELECT COUNT(*) AS n FROM integration_tokens WHERE uid=?",
            bind![user],
        )?["n"])
            < 20,
        "Revoke an existing token before creating another.",
    )?;
    let id = uuid();
    let token = format!("jrh_{}", crypto::token());
    let expires = now() + days * 86_400_000;
    let secret = tx
        .cfg
        .vault
        .encrypt(name.to_owned(), &format!("integration:{id}"))?;
    tx.db.run("INSERT INTO integration_tokens(id,digest,uid,project,name,scope,expires) VALUES(?,?,?,?,?,?,?)",bind![id,crypto::hash(&token),user,project,secret,scope,expires])?;
    tx.audit(
        user,
        &format!("integration.issue.{scope}"),
        json!({"targets":[id,project]}),
    )?;
    Ok(reply(
        json!({"token":token,"record":{"id":id,"name":name,"project":project,"scope":scope,"expires":expires}}),
    ))
}

static TOOLS: LazyLock<HashMap<String, jsonschema::Validator>> = LazyLock::new(|| {
    let doc: V = serde_json::from_str(include_str!("../assets/openapi.json")).unwrap();
    doc["paths"]
        .as_object()
        .unwrap()
        .values()
        .map(|route| {
            let spec = &route["post"];
            (
                display(&spec["operationId"]),
                schema(&spec["requestBody"]["content"]["application/json"]["schema"].to_string()),
            )
        })
        .collect()
});

pub fn call(tx: &mut Tx, req: &mut Request, name: &str) -> Result<Response> {
    let token = req
        .header("authorization")
        .strip_prefix("Bearer ")
        .unwrap_or_default();
    if !pattern!(r"^jrh_[a-f0-9]{64}$").is_match(token) {
        return fail(401, "A Backlog Bear integration token is required.");
    }
    let grant = tx.db.one(
        "SELECT id,uid,project,scope FROM integration_tokens WHERE digest=? AND expires>?",
        bind![crypto::hash(token), now()],
    )?;
    if grant.is_null() {
        return fail(401, "Token expired or revoked.");
    }
    let account = tx
        .db
        .one("SELECT * FROM users WHERE id=?", bind![s(&grant["uid"])])?;
    let me = tx.person(&account, true)?;
    req.actor = display(&me["id"]);
    let Some(contract) = TOOLS.get(name) else {
        return fail(404, "Unknown tool.");
    };
    let (mut data, rev) = tx.load()?;
    let Some(p) = by(&data["projects"], "key", &grant["project"]).cloned() else {
        return fail(403, "Project unavailable.");
    };
    let access = role(&p, &me);
    if access == "none" {
        return fail(403, "Project unavailable.");
    }
    let write = access == "editor" && grant["scope"] == "write";
    if matches!(name, "create_issue" | "update_issue" | "add_comment") && !write {
        return fail(403, "Write access required.");
    }
    let mut input = req.body.clone();
    if input["id"].is_string() {
        input["id"] = json!(s(&input["id"]).trim().to_uppercase())
    }
    validate(contract, &input)?;
    let rows: Vec<_> = a(&data["issues"])
        .iter()
        .filter(|i| i["project"] == p["key"])
        .cloned()
        .collect();
    let scoped = access::visible(json!({"projects":[p],"issues":rows}), &me)?;
    let issues = a(&scoped["issues"]);
    let members = V::Array(
        tx.members()?
            .into_iter()
            .filter(|m| role(&p, m) != "none")
            .collect(),
    );
    let person = |key: &V| by(&members, "id", key).map(|m| &m["name"]);
    let sprint = &p["sprints"][0];
    let summary = |i: &V| json!({"id":i["id"],"title":i["title"],"kind":i["kind"],"status":i["status"],"priority":i["priority"],"assignee":person(&i["assignee"]),"points":i["points"],"due":i["due"],"labels":i["labels"],"sprint":by(&p["sprints"],"id",&i["sprint"]).map(|sp|&sp["name"])});
    let id = &input["id"];
    let find =
        || by(&scoped["issues"], "id", id).ok_or_else(|| Problem(404, "Issue unavailable.".into()));
    let mut ids = vec![];
    let out = match name {
        "get_project" => {
            json!({"revision":rev,"key":p["key"],"name":p["name"],"columns":workflow::stages(&p),"activeSprint":sprint["name"],"write":write})
        }
        "get_sprint" => {
            let active: Vec<_> = issues
                .iter()
                .filter(|i| i["sprint"] == sprint["id"])
                .collect();
            ids = active.iter().map(|i| i["id"].clone()).collect();
            let count = |status: &str| active.iter().filter(|i| i["status"] == status).count();
            let points = |done: bool| {
                active
                    .iter()
                    .filter(|i| !done || i["status"] == "Done")
                    .map(|i| n(&i["points"]))
                    .sum::<i64>()
            };
            let graph = access::graph(&scoped);
            let blocked: Vec<_> = active
                .iter()
                .filter(|i| {
                    i["status"] != "Done"
                        && a(&i["blockedBy"])
                            .iter()
                            .any(|k| graph.get(s(k)).is_some_and(|row| row["status"] != "Done"))
                })
                .map(|i| &i["id"])
                .collect();
            let cols: Vec<_> = workflow::stages(&p)
                .iter()
                .map(|status| json!({"status":status,"count":count(status)}))
                .collect();
            json!({"revision":rev,"project":p["key"],"name":sprint["name"],"goal":sprint["goal"],"start":sprint["start"],"end":sprint["end"],"total":active.len(),"done":count("Done"),"points":points(false),"completedPoints":points(true),"columns":cols,"blocked":blocked})
        }
        "get_issue" => {
            let i = find()?;
            ids.push(id.clone());
            let mut out = summary(i);
            merge(
                &mut out,
                &json!({"revision":rev,"description":i["description"],"parent":i["parent"],"blockedBy":i["blockedBy"],"version":i["version"],"component":i["component"]}),
            )?;
            if b(&input["includeComments"]) {
                let all = a(&i["comments"]);
                out["comments"]=V::Array(all[all.len().saturating_sub(10)..].iter().map(|c|json!({"author":person(&c["author"]),"text":c["text"],"time":c["time"]})).collect());
            }
            out
        }
        "search_issues" => {
            let offset = n(&input["offset"]) as usize;
            let limit = input["limit"].as_u64().unwrap_or(20) as usize;
            let results = search::run(s(&input["query"]), issues, &members, &p, &me)
                .map_err(|_| Problem(400, "Check your Backlog Bear query syntax.".into()))?;
            let total = results.len();
            let page: Vec<_> = results
                .into_iter()
                .skip(offset)
                .take(limit)
                .map(summary)
                .collect();
            ids = page.iter().map(|i| i["id"].clone()).collect();
            json!({"revision":rev,"total":total,"offset":offset,"issues":page})
        }
        _ => {
            let change = match name {
                "create_issue" => {
                    let mut fields = actions::defaults(if input["sprint"] == "active" {
                        &sprint["id"]
                    } else {
                        &V::Null
                    });
                    for (k, v) in input.as_object().ok_or_else(invalid)? {
                        if !matches!(k.as_str(), "revision" | "sprint") {
                            fields[k] = v.clone()
                        }
                    }
                    json!({"type":"create","project":p["key"],"fields":fields})
                }
                "update_issue" => {
                    find()?;
                    check(
                        input["fields"].as_object().is_some_and(|f| !f.is_empty()),
                        "Choose fields to change.",
                    )?;
                    json!({"type":"update","id":id,"fields":input["fields"]})
                }
                "add_comment" => {
                    find()?;
                    json!({"type":"comment","id":id,"text":input["text"]})
                }
                _ => return fail(404, "Unknown tool."),
            };
            ids = tx.commit(
                &me,
                &mut data,
                rev,
                &json!({"revision":input["revision"],"action":change}),
            )?;
            json!({"revision":rev+1,"id":ids.first(),"applied":true})
        }
    };
    tx.audit(
        &req.actor,
        &format!("integration.{name}"),
        json!({"targets":[grant["id"],p["key"]],"issues":ids,"count":ids.len()}),
    )?;
    Ok(reply(out))
}
