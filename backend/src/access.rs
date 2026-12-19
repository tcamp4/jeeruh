use crate::*;
pub fn project<'a>(data: &'a V, k: &V) -> Result<&'a V> {
    by(&data["projects"], "key", k).ok_or_else(|| Problem(404, "Project not found.".into()).into())
}
pub fn role<'a>(p: &'a V, me: &V) -> &'a str {
    if p.is_null() {
        return "none";
    }
    if b(&me["admin"]) {
        return "editor";
    }
    let access = &p["access"];
    access["grants"][s(&me["id"])]
        .as_str()
        .or(access["defaultRole"].as_str())
        .unwrap_or("editor")
}
pub fn closed(p: &V, sprint: &V) -> bool {
    !sprint.is_null()
        && !a(&p["sprints"])
            .iter()
            .any(|t| &t["id"] == sprint && t["closed"].is_null())
}
pub fn family(p: &V, i: &V, me: &V, issues: &HashMap<&str, &V>) -> bool {
    if role(p, me) == "none" {
        return false;
    }
    let mut row = i;
    for _ in 0..3 {
        if row["project"] != p["key"]
            || (!b(&me["admin"])
                && !row["restrictedTo"].is_null()
                && !a(&row["restrictedTo"]).contains(&me["id"]))
        {
            return false;
        }
        if row["parent"].is_null() {
            return true;
        }
        let Some(parent) = issues.get(s(&row["parent"])) else {
            return false;
        };
        row = parent
    }
    false
}
pub fn graph(data: &V) -> HashMap<&str, &V> {
    a(&data["issues"])
        .iter()
        .map(|i| (s(&i["id"]), i))
        .collect()
}
pub fn allowed<'a>(data: &'a V, key: &V, me: &V, write: bool) -> Result<&'a V> {
    if let Some(i) = by(&data["issues"], "id", key) {
        let p = project(data, &i["project"])?;
        let tree = if i["parent"].is_null() {
            HashMap::new()
        } else {
            graph(data)
        };
        if family(p, i, me, &tree) {
            if write && role(p, me) != "editor" {
                return fail(403, "Read-only project.");
            }
            return Ok(i);
        }
    }
    fail(404, "Issue unavailable.")
}
// Project a fresh view for every caller. Borrow only rows which need no
// redaction so serialization never has to clone a whole workspace.
use std::borrow::Cow;
#[derive(serde::Serialize)]
struct View<'a> {
    #[serde(flatten)]
    meta: V,
    issues: Vec<Cow<'a, V>>,
}

fn permitted<'a>(data: &'a V, me: &V) -> HashSet<&'a str> {
    let projects: HashMap<_, _> = a(&data["projects"])
        .iter()
        .map(|p| (s(&p["key"]), p))
        .collect();
    let tree = graph(data);
    tree.iter()
        .filter_map(|(&id, i)| {
            projects
                .get(s(&i["project"]))
                .is_some_and(|p| family(p, i, me, &tree))
                .then_some(id)
        })
        .collect()
}
fn redact_issue<'a>(i: &'a V, me: &V, allowed: &HashSet<&str>) -> Result<Cow<'a, V>> {
    let mut result = Cow::Borrowed(i);
    if !b(&me["admin"]) && i.get("restrictedTo").is_some() {
        obj(result.to_mut())?.remove("restrictedTo");
    }
    for key in ["links", "watchers", "blockedBy"] {
        let keep = |item: &V| match key {
            "links" => allowed.contains(s(&item["id"])),
            "watchers" => item == &me["id"],
            _ => allowed.contains(s(item)),
        };
        if !a(&i[key]).iter().all(keep) {
            array(&mut result.to_mut()[key])?.retain(keep);
        }
    }
    Ok(result)
}
fn activity(data: &V, me: &V, allowed: &HashSet<&str>) -> V {
    let mut events: Vec<_> = a(&data["activity"])
        .iter()
        .filter(|e| b(&me["admin"]) || allowed.contains(s(&e["issue"])))
        .cloned()
        .collect();
    for e in &mut events {
        if let Some(users) = e.get_mut("notified").and_then(V::as_array_mut) {
            users.retain(|id| id == &me["id"])
        }
    }
    V::Array(events)
}
fn view<'a>(data: &'a V, me: &V) -> Result<View<'a>> {
    let allowed = permitted(data, me);
    let mut meta = json!({"name":data["name"],"projects":data["projects"]});
    meta["activity"] = activity(data, me, &allowed);
    let projects = array(&mut meta["projects"])?;
    projects.retain(|p| role(p, me) != "none");
    for p in projects.iter_mut() {
        p["role"] = json!(role(p, me));
        if !b(&me["admin"]) {
            obj(p)?.remove("access");
        }
    }
    if let Some(filters) = data["filters"].as_array() {
        let keys: HashSet<_> = projects.iter().map(|p| s(&p["key"])).collect();
        let visible = filters
            .iter()
            .filter(|f| {
                if f["project"].is_null() {
                    f["owner"] == me["id"]
                } else {
                    keys.contains(s(&f["project"]))
                }
            })
            .cloned()
            .collect();
        meta["filters"] = V::Array(visible);
    }
    let issues = a(&data["issues"])
        .iter()
        .filter(|i| allowed.contains(s(&i["id"])))
        .map(|i| redact_issue(i, me, &allowed))
        .collect::<Result<Vec<_>>>()?;
    Ok(View { meta, issues })
}
pub fn visible(data: V, me: &V) -> Result<V> {
    let View { mut meta, issues } = view(&data, me)?;
    meta["issues"] = V::Array(issues.into_iter().map(Cow::into_owned).collect());
    Ok(meta)
}

pub fn authorize(data: &V, c: &mut V, me: &V, members: &[V]) -> Result<()> {
    let kind = s(&c["type"]).to_owned();
    if kind == "batch" {
        for child in array(&mut c["changes"])? {
            authorize(data, child, me, members)?
        }
        return Ok(());
    }
    if matches!(
        kind.as_str(),
        "configure"
            | "import"
            | "version"
            | "plan"
            | "project"
            | "sprint"
            | "rename"
            | "renameProject"
            | "delete"
            | "access"
    ) || (kind == "filter" && !c["project"].is_null())
    {
        auth::owner(me)?
    }
    let issue = if c["id"].is_string() {
        allowed(data, &c["id"], me, true)?
    } else {
        &V::Null
    };
    if kind == "rank" && !c["anchor"].is_null() {
        allowed(data, &c["anchor"], me, true)?;
    }
    if kind == "move" && !c["before"].is_null() {
        allowed(data, &c["before"], me, true)?;
    }
    if kind != "create" && kind != "update" {
        return Ok(());
    }
    let p = project(
        data,
        if kind == "create" {
            &c["project"]
        } else {
            &issue["project"]
        },
    )?;
    if role(p, me) != "editor" {
        return fail(403, "No write access.");
    }
    let fields = &mut c["fields"];
    let parent = fields.get("parent").unwrap_or(&issue["parent"]);
    if parent.is_string() {
        let i = allowed(data, parent, me, false)?;
        check(
            kind != "create" || !closed(p, &i["sprint"]),
            "Cannot add a subtask in a closed sprint.",
        )?;
    }
    if !fields["restrictedTo"].is_null() {
        auth::owner(me)?;
        for uid in a(&fields["restrictedTo"]) {
            check(
                members
                    .iter()
                    .any(|m| &m["id"] == uid && role(p, m) != "none"),
                "Share only with members of this project.",
            )?
        }
    }
    for key in ["blockedBy", "links"] {
        if fields[key].is_null() {
            continue;
        }
        for link in a(&fields[key]) {
            allowed(
                data,
                if key == "links" { &link["id"] } else { link },
                me,
                false,
            )?;
        }
        if !b(&me["admin"]) {
            for link in a(&issue[key]) {
                if allowed(
                    data,
                    if key == "links" { &link["id"] } else { link },
                    me,
                    false,
                )
                .is_err()
                {
                    array(&mut fields[key])?.push(link.clone());
                }
            }
        }
    }
    Ok(())
}
impl Tx<'_> {
    pub fn snapshot(&mut self, me: &V, data: V, rev: i64) -> Result<Response> {
        let mut members = self.members()?;
        if !b(&me["admin"]) {
            members.retain(|m| {
                m["id"] == me["id"]
                    || a(&data["projects"])
                        .iter()
                        .any(|p| role(p, me) != "none" && role(p, m) != "none")
            })
        }
        let mut output = view(&data, me)?;
        let shown = &mut output.meta;
        let issues = &output.issues;
        self.audit(
            s(&me["id"]),
            "workspace.read",
            json!({
                "targets":a(&shown["projects"]).iter().map(|p|&p["key"]).collect::<Vec<_>>(),
                "count":issues.len(),"issues":issues.iter().map(|i|&i["id"]).collect::<Vec<_>>()
            }),
        )?;
        let c = self.cfg;
        let model = c.model.as_ref();
        let origin = model
            .filter(|m| m.personal)
            .and_then(|m| url::Url::parse(&m.url).ok())
            .map(|u| u.origin().ascii_serialization());
        merge(
            shown,
            &json!({"revision":rev,"me":me,"members":members,"demo":c.demo,"model":model.map(|m|&m.names[0]),"models":model.map(|m|m.names.as_slice()).unwrap_or_default(),"personalKeyOrigin":origin,
                "security":{"integrations":c.integrations,"hardened":c.hardened,"isolated":c.isolated,"privacy":c.privacy,"mfa":c.mfa,"sso":c.sso.is_some(),"encrypted":c.vault.0.is_some(),"postgres":c.postgres,"idle":c.idle}
            }),
        )?;
        let response = Json(output).into_response();
        self.remember(data, rev);
        Ok(response)
    }
    pub fn delta(&mut self, me: &V, data: V, rev: i64, key: &V) -> Result<Response> {
        let allowed = permitted(&data, me);
        let issue = by(&data["issues"], "id", key)
            .filter(|_| allowed.contains(s(key)))
            .ok_or_else(invalid)?;
        let mut out = json!({"revision":rev,"me":me,"delta":redact_issue(issue,me,&allowed)?});
        out["activity"] = activity(&data, me, &allowed);
        self.audit(s(&me["id"]), "issue.read", json!({"targets":[key]}))?;
        self.remember(data, rev);
        Ok(reply(out))
    }
    pub fn fresh(&mut self, me: &V) -> Result<Response> {
        let (data, rev) = self.checkout()?;
        self.snapshot(me, data, rev)
    }
}
