use crate::*;
use access::{closed, project};
use workflow::{observe, prepare};
static COMMAND: LazyLock<jsonschema::Validator> =
    LazyLock::new(|| schema(include_str!("../assets/command.json")));
pub fn validate_command(body: &V) -> Result<()> {
    validate(&COMMAND, body)
}
pub fn defaults(sprint: &V) -> V {
    json!({"title":"","description":"","status":"To do","kind":"Task","priority":"Medium","labels":[],"sprint":sprint,"assignee":null,"points":1,"due":null,"blockedBy":[],"checklist":[]})
}
fn new_project(key: &str, name: &str, icon: &str, hardened: bool) -> V {
    let mut p = json!({"key":key,"name":name,"icon":icon,"sequence":0,"sprints":[{"id":format!("{key}-1"),"name":"Sprint 1","started":now(),"start":day(0),"end":day(13)}]});
    if hardened {
        p["access"] = json!({"defaultRole":"none","grants":{}})
    }
    p
}
pub fn first(name: &str, hardened: bool) -> V {
    json!({"name":name,"projects":[new_project("PRJ","First project","orbit",hardened)],"activity":[],"issues":[]})
}
fn project_mut<'a>(data: &'a mut V, key: &V) -> Result<&'a mut V> {
    array(&mut data["projects"])?
        .iter_mut()
        .find(|p| &p["key"] == key)
        .ok_or_else(|| Problem(404, "Project not found.".into()).into())
}
fn trim_strings(obj: &mut V, keys: &[&str]) -> Result<()> {
    for k in keys {
        if obj[*k].is_string() {
            obj[*k] = json!(s(&obj[*k]).trim())
        }
    }
    Ok(())
}
fn fields(mut fields: V) -> Result<V> {
    trim_strings(&mut fields, &["title", "component", "version", "status"])?;
    if fields.get("title").is_some() {
        text(&fields["title"], 200)?;
    }
    for key in ["labels", "checklist"] {
        if let Some(arr) = fields.get_mut(key).and_then(V::as_array_mut) {
            for f in arr {
                if key == "labels" {
                    *f = json!(text(f, 24)?)
                } else {
                    *f = json!({"text":text(&f["text"],300)?,"done":f["done"]})
                }
            }
        }
    }
    if let Some(map) = fields.get_mut("custom").and_then(V::as_object_mut) {
        for value in map.values_mut() {
            *value = json!(s(value).trim())
        }
    }
    if let Some(doc) = fields.get_mut("descriptionDoc") {
        let plain = rich::clean(doc, 12000)?;
        fields["description"] = json!(plain)
    }
    Ok(fields)
}
fn duration(minutes: i64) -> String {
    match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}
pub fn activity(
    data: &mut V,
    issue: &mut V,
    me: &V,
    message: &str,
    changes: &[String],
    mentions: &[V],
) -> Result<()> {
    let mut recipients = a(&issue["watchers"]).to_vec();
    for m in mentions {
        if !recipients.contains(m) {
            recipients.push(m.clone())
        }
    }
    let mut recipient = &issue["assignee"];
    if matches!(message, "commented on this issue" | "edited a comment")
        && (recipient.is_null() || *recipient == me["id"])
    {
        recipient = &issue["author"]
    }
    let time = now();
    let mut event = json!({"issue":issue["id"],"actor":me["id"],"time":time,"title":issue["title"],"message":message,"recipient":recipient,"notified":recipients});
    issue["updated"] = json!(time);
    if !changes.is_empty() {
        event["changes"] = json!(changes)
    }
    let log = array(&mut data["activity"])?;
    log.insert(0, event);
    log.truncate(600);
    Ok(())
}
fn describe(i: &V, old: &V, members: &[V], changes: &mut Vec<String>) -> String {
    let name = |id: &V| {
        members
            .iter()
            .find(|u| &u["id"] == id)
            .map(|u| s(&u["name"]))
            .unwrap_or("Unassigned")
    };
    if i["assignee"] != old["assignee"] {
        changes.push(format!(
            "Assignee · {} → {}",
            name(&old["assignee"]),
            name(&i["assignee"])
        ))
    }
    let show = |v: &V| {
        if v.is_null() {
            "None".to_owned()
        } else {
            display(v)
        }
    };
    for (k, label) in [
        ("status", "Status"),
        ("priority", "Priority"),
        ("kind", "Type"),
        ("points", "Points"),
        ("due", "Due date"),
    ] {
        if old[k] != i[k] {
            changes.push(format!("{label} · {} → {}", show(&old[k]), show(&i[k])))
        }
    }
    if i["estimate"] != old["estimate"] {
        changes.push(format!(
            "Estimate · {} → {}",
            duration(n(&old["estimate"])),
            duration(n(&i["estimate"]))
        ))
    }
    if i["description"] != old["description"] || i["descriptionDoc"] != old["descriptionDoc"] {
        changes.push("Description updated".into())
    }
    for (k, label) in [
        ("title", "Summary"),
        ("labels", "Labels"),
        ("checklist", "Checklist"),
        ("blockedBy", "Dependencies"),
        ("links", "Links"),
        ("restrictedTo", "Visibility"),
        ("sprint", "Sprint"),
        ("component", "Component"),
        ("version", "Fix version"),
        ("custom", "Custom fields"),
    ] {
        if i[k] != old[k] {
            changes.push(format!("{label} updated"))
        }
    }
    if old["status"] != i["status"] {
        format!("moved this issue to {}", s(&i["status"]))
    } else if old["assignee"] != i["assignee"] {
        "changed the assignee".into()
    } else if old["sprint"] != i["sprint"] {
        if i["sprint"].is_null() {
            "moved this issue to the backlog".into()
        } else {
            "added this issue to the sprint".into()
        }
    } else {
        "updated this issue".into()
    }
}
fn create(data: &mut V, key: &V, raw: V, me: &V, members: &[V]) -> Result<V> {
    let p = project_mut(data, key)?;
    let seq = n(&p["sequence"]) + 1;
    p["sequence"] = json!(seq);
    let id = json!(format!("{}-{seq}", s(key)));
    let mut i = fields(raw)?;
    merge(
        &mut i,
        &json!({"project":key,"id":id,"author":me["id"],"comments":[],"created":now(),"updated":now()}),
    )?;
    if a(&i["restrictedTo"]).is_empty() {
        obj(&mut i)?.remove("restrictedTo");
    }
    let changes = prepare(data, &mut i, members, &V::Null)?;
    observe(&mut i, now())?;
    activity(data, &mut i, me, "created this issue", &changes, &[])?;
    array(&mut data["issues"])?.insert(0, i);
    Ok(id)
}
fn update(data: &mut V, idx: usize, patch: V, me: &V, members: &[V]) -> Result<()> {
    let mut i = data["issues"][idx].clone();
    observe(&mut i, now())?;
    let old = i.clone();
    let patch = fields(patch)?;
    check(
        patch.get("parent").is_none() || patch["parent"] == i["parent"],
        "Choose a parent when creating a subtask.",
    )?;
    if patch.get("description").is_some()
        && patch.get("descriptionDoc").is_none()
        && patch["description"] != i["description"]
    {
        obj(&mut i)?.remove("descriptionDoc");
    }
    merge(&mut i, &patch)?;
    if patch["restrictedTo"].is_array() && a(&patch["restrictedTo"]).is_empty() {
        obj(&mut i)?.remove("restrictedTo");
    }
    let mut changes = prepare(data, &mut i, members, &old)?;
    observe(&mut i, now())?;
    let message = describe(&i, &old, members, &mut changes);
    activity(data, &mut i, me, &message, &changes, &[])?;
    data["issues"][idx] = i;
    Ok(())
}
fn import(data: &mut V, c: &V, me: &V, members: &[V]) -> Result<Vec<V>> {
    let key = &c["project"];
    let mut imported: HashMap<String, V> = a(&data["issues"])
        .iter()
        .filter(|i| i["project"] == *key && i["sourceKey"].is_string())
        .map(|i| (s(&i["sourceKey"]).to_owned(), i["id"].clone()))
        .collect();
    let mut ids = Vec::new();
    for row in a(&c["rows"]) {
        let source = s(&row["key"]);
        check(
            !imported.contains_key(source),
            format!("Already imported {source}."),
        )?;
        let mut f = row["fields"].clone();
        check(
            f["parent"].is_null()
                && f["restrictedTo"].is_null()
                && a(&f["blockedBy"]).is_empty()
                && a(&f["links"]).is_empty()
                && f["sprint"].is_null(),
            "Import to the backlog using source parent keys.",
        )?;
        if row["parentKey"].is_string() {
            f["parent"] = imported
                .get(s(&row["parentKey"]))
                .ok_or_else(|| Problem(400, format!("Import the parent of {source} first.")))?
                .clone();
        }
        let p = project_mut(data, key)?;
        if p["config"].is_null() {
            p["config"] = workflow::default_config()
        }
        let comps = array(&mut p["config"]["components"])?;
        if !s(&f["component"]).is_empty() && !comps.contains(&f["component"]) {
            check(
                comps.len() < 100
                    && !comps
                        .iter()
                        .any(|v| s(v).eq_ignore_ascii_case(s(&f["component"]))),
                "Check component names.",
            )?;
            comps.push(f["component"].clone())
        }
        if !s(&f["version"]).is_empty() && by(&p["versions"], "name", &f["version"]).is_none() {
            let versions = array(&mut p["versions"])?;
            check(
                !versions
                    .iter()
                    .any(|v| s(&v["name"]).eq_ignore_ascii_case(s(&f["version"]))),
                "Check release names.",
            )?;
            versions.push(json!({"name":f["version"],"date":null,"notes":""}));
        }
        let id = create(data, key, f, me, members)?;
        data["issues"][0]["sourceKey"] = json!(source);
        imported.insert(source.to_owned(), id.clone());
        ids.push(id);
    }
    ids.reverse();
    Ok(ids)
}
fn sprint(data: &mut V, c: &V, me: &V) -> Result<()> {
    let mut details = c["details"].clone();
    check(
        s(&details["start"]) <= s(&details["end"]),
        "Sprint must end on or after its start.",
    )?;
    details["name"] = json!(text(&details["name"], 60)?);
    obj(&mut details)?.retain(|k, _| matches!(k.as_str(), "name" | "start" | "end" | "goal"));
    let key = &c["project"];
    let plan_id = if c["type"] == "plan" {
        &c["planId"]
    } else {
        &c["next"]
    };
    let future = a(&project(data, key)?["sprints"])
        .iter()
        .position(|p| b(&p["planned"]) && &p["id"] == plan_id);
    if c["type"] == "plan" {
        check(
            c["planId"].is_null() || future.is_some(),
            "Select a future sprint.",
        )?;
        if b(&c["remove"]) {
            check(
                future.is_some()
                    && !a(&data["issues"])
                        .iter()
                        .any(|i| i["sprint"] == c["planId"]),
                "Move issues out before deleting a planned sprint.",
            )?;
            array(&mut project_mut(data, key)?["sprints"])?.remove(future.ok_or_else(invalid)?);
        } else {
            let list = array(&mut project_mut(data, key)?["sprints"])?;
            if let Some(idx) = future {
                merge(&mut list[idx], &details)?
            } else {
                details["id"] = json!(uuid());
                details["planned"] = json!(true);
                list.push(details)
            }
        }
    } else {
        let list = array(&mut project_mut(data, key)?["sprints"])?;
        if !b(&c["finish"]) {
            return merge(&mut list[0], &details);
        }
        check(
            c["next"].is_null() || future.is_some(),
            "Planned sprint not found.",
        )?;
        let time = now();
        let current = list[0]["id"].clone();
        list[0]["closed"] = json!(time);
        let next = future
            .map(|idx| list.remove(idx)["id"].clone())
            .unwrap_or_else(|| json!(uuid()));
        details["id"] = next.clone();
        details["started"] = json!(time);
        list.insert(0, details.clone());
        let mut issues = std::mem::take(array(&mut data["issues"])?);
        for i in &mut issues {
            if i["project"] != *key {
                continue;
            }
            if i["sprint"] == current && i["status"] != "Done" {
                observe(i, time - 1)?;
                let backlog = b(&c["carryToBacklog"]);
                i["sprint"] = if backlog { V::Null } else { next.clone() };
                let msg = if backlog {
                    "returned this issue to the backlog".into()
                } else {
                    format!("carried this issue into {}", s(&details["name"]))
                };
                activity(data, i, me, &msg, &[], &[])?;
            }
            if i["sprint"] == next
                || i["sprint"] == current
                || a(&i["trail"])
                    .last()
                    .is_some_and(|t| t["sprint"] == current)
            {
                observe(i, time)?;
            }
        }
        data["issues"] = V::Array(issues);
    }
    Ok(())
}

fn reorder(data: &mut V, c: &V, idx: usize, me: &V, members: &[V]) -> Result<()> {
    let i = &data["issues"][idx];
    let p = project(data, &i["project"])?;
    let rank = c["type"] == "rank";
    let target = c.get("sprint").unwrap_or(&i["sprint"]);
    check(
        !closed(p, &i["sprint"]) && !closed(p, target),
        "Choose an open sprint or the backlog.",
    )?;
    let anchor = if rank { &c["anchor"] } else { &c["before"] };
    let matches = |other: &&V| {
        if other["project"] != i["project"] {
            return false;
        }
        if rank {
            return !closed(p, &other["sprint"])
                && (c.get("sprint").is_none() || other["sprint"] == *target);
        }
        other["status"] == c["status"]
            && if b(&c["kanban"]) {
                other["sprint"].is_null() || other["sprint"] == p["sprints"][0]["id"]
            } else {
                other["sprint"] == i["sprint"]
            }
    };
    let rest: Vec<_> = a(&data["issues"])
        .iter()
        .filter(|v| v["id"] != i["id"])
        .collect();
    let dest = if !anchor.is_null() {
        rest.iter()
            .position(|v| &v["id"] == anchor && matches(v))
            .ok_or_else(invalid)?
            + usize::from(rank && b(&c["after"]))
    } else if rank {
        rest.len()
    } else {
        rest.iter().rposition(matches).map(|x| x + 1).unwrap_or(0)
    };
    if rank && target != &i["sprint"] {
        update(data, idx, json!({"sprint":target}), me, members)?
    } else if !rank && i["status"] != c["status"] {
        update(data, idx, json!({"status":c["status"]}), me, members)?
    }
    let issues = array(&mut data["issues"])?;
    let row = issues.remove(idx);
    issues.insert(dest, row);
    Ok(())
}
fn edit(data: &mut V, c: &V, me: &V, members: &[V]) -> Result<()> {
    let idx = position(&data["issues"], "id", &c["id"])
        .ok_or_else(|| Problem(404, "Issue not found.".into()))?;
    let mut i = data["issues"][idx].clone();
    let kind = s(&c["type"]);
    if !matches!(kind, "watch" | "comment" | "editComment" | "removeComment") {
        check(
            !closed(project(data, &i["project"])?, &i["sprint"]),
            "Closed sprint issues are read-only.",
        )?
    }
    let mut mentions = Vec::new();
    let message = match kind {
        "update" => return update(data, idx, c["fields"].clone(), me, members),
        "rank" | "move" => return reorder(data, c, idx, me, members),
        "watch" => {
            let watchers = array(&mut data["issues"][idx]["watchers"])?;
            watchers.retain(|v| *v != me["id"]);
            if b(&c["enabled"]) {
                watchers.push(me["id"].clone())
            }
            return Ok(());
        }
        "comment" | "editComment" | "removeComment" => {
            let pos = n(&c["index"]) as usize;
            let comments = array(&mut i["comments"])?;
            if kind != "comment" {
                let old = comments
                    .get(pos)
                    .ok_or_else(|| Problem(404, "Comment unavailable.".into()))?;
                if old["author"] != me["id"] && !(kind == "removeComment" && b(&me["admin"])) {
                    return fail(403, "You cannot change this comment.");
                }
            }
            if kind == "removeComment" {
                comments.remove(pos);
                "removed a comment".into()
            } else {
                let mut entry = if kind == "comment" {
                    json!({"author":me["id"],"time":now()})
                } else {
                    json!({"author":me["id"],"time":comments[pos]["time"],"edited":now()})
                };
                let plain = if let Some(doc) = c.get("doc") {
                    entry["doc"] = doc.clone();
                    rich::clean(&mut entry["doc"], 4000)?.trim().to_owned()
                } else {
                    text(&c["text"], 4000)?.to_owned()
                };
                check(!plain.is_empty(), "Enter a comment.")?;
                mentions = members
                    .iter()
                    .filter(|m| plain.contains(&format!("@{}", s(&m["name"]))))
                    .map(|m| m["id"].clone())
                    .collect();
                entry["text"] = V::String(plain);
                if kind == "comment" {
                    comments.push(entry);
                    "commented on this issue".into()
                } else {
                    comments[pos] = entry;
                    "edited a comment".into()
                }
            }
        }
        "logWork" => {
            array(&mut i["worklog"])?.insert(0,json!({"id":uuid(),"time":now(),"author":me["id"],"minutes":c["minutes"],"note":s(&c["note"]).trim()}));
            format!("logged {}", duration(n(&c["minutes"])))
        }
        "removeWork" => {
            let entries = array(&mut i["worklog"])?;
            let pos = entries
                .iter()
                .position(|w| w["id"] == c["entry"] && (b(&me["admin"]) || w["author"] == me["id"]))
                .ok_or_else(|| Problem(403, "You cannot remove this work entry.".into()))?;
            format!(
                "removed a {} work entry",
                duration(n(&entries.remove(pos)["minutes"]))
            )
        }
        "delete" => {
            let issues = array(&mut data["issues"])?;
            check(
                !issues.iter().any(|v| v["parent"] == i["id"]),
                "Delete the subtasks before deleting this issue.",
            )?;
            issues.remove(idx);
            for other in issues {
                if let Some(links) = other.get_mut("links").and_then(V::as_array_mut) {
                    links.retain(|l| l["id"] != i["id"])
                }
                array(&mut other["blockedBy"])?.retain(|v| *v != i["id"]);
            }
            return activity(data, &mut i, me, "deleted this issue", &[], &[]);
        }
        _ => return Err(invalid()),
    };
    activity(data, &mut i, me, &message, &[], &mentions)?;
    data["issues"][idx] = i;
    Ok(())
}

pub fn apply(data: &mut V, c: &V, me: &V, members: &[V], hardened: bool) -> Result<Vec<V>> {
    let key = &c["project"];
    match s(&c["type"]) {
        "project" => {
            check(
                by(&data["projects"], "key", &c["key"]).is_none(),
                "This project key is already taken.",
            )?;
            array(&mut data["projects"])?.push(new_project(
                s(&c["key"]),
                text(&c["name"], 60)?,
                s(&c["icon"]),
                hardened,
            ))
        }
        "rename" => data["name"] = json!(text(&c["name"], 60)?),
        "renameProject" => {
            let p = project_mut(data, key)?;
            p["name"] = json!(text(&c["name"], 60)?);
            p["icon"] = c["icon"].clone();
        }
        "filter" => {
            if !key.is_null() {
                project(data, key)?;
            }
            let list = array(&mut data["filters"])?;
            let name = text(&c["name"], 60)?;
            list.retain(|f| f["name"] != name || f["project"] != *key || f["owner"] != me["id"]);
            if !b(&c["remove"]) {
                check(
                    list.iter().filter(|f| f["owner"] == me["id"]).count() < 100,
                    "Remove an existing saved filter first.",
                )?;
                let mut f = json!({"owner":me["id"],"name":name,"query":s(&c["query"]).trim()});
                if !key.is_null() {
                    f["project"] = key.clone()
                }
                list.push(f)
            }
        }
        "configure" => {
            workflow::configure(data, project(data, key)?, &c["config"], members)?;
            project_mut(data, key)?["config"] = c["config"].clone()
        }
        "access" => {
            let grants = c["access"]["grants"].as_object().ok_or_else(invalid)?;
            check(
                grants.keys().all(|k| members.iter().any(|m| m["id"] == *k)),
                "Unknown team member.",
            )?;
            project_mut(data, key)?["access"] =
                json!({"defaultRole":c["access"]["defaultRole"],"grants":grants})
        }
        "version" => {
            let versions = array(&mut project_mut(data, key)?["versions"])?;
            let name = text(&c["name"], 60)?;
            let found = versions
                .iter()
                .position(|v| s(&v["name"]).to_lowercase() == name.to_lowercase());
            check(
                b(&c["create"]) == found.is_none(),
                "Unknown or duplicate version.",
            )?;
            let mut v = json!({"name":name,"date":c["date"],"notes":s(&c["notes"]).trim()});
            if b(&c["released"]) {
                v["released"] = json!(
                    found
                        .and_then(|idx| versions[idx]["released"].as_i64())
                        .unwrap_or_else(now)
                )
            }
            if let Some(idx) = found {
                check(versions[idx]["name"] == name, "Unknown version.")?;
                versions[idx] = v
            } else {
                versions.insert(0, v)
            }
        }
        "sprint" | "plan" => sprint(data, c, me)?,
        "import" => return import(data, c, me, members),
        "batch" => {
            let mut ids = Vec::new();
            for child in a(&c["changes"]) {
                ids.extend(apply(data, child, me, members, hardened)?)
            }
            return Ok(ids);
        }
        "create" => return Ok(vec![create(data, key, c["fields"].clone(), me, members)?]),
        _ => edit(data, c, me, members)?,
    }
    Ok(["id", "project", "key"]
        .iter()
        .find_map(|k| c.get(*k).cloned())
        .into_iter()
        .collect())
}
impl Tx<'_> {
    pub fn commit(&mut self, me: &V, data: &mut V, rev: i64, body: &V) -> Result<Vec<V>> {
        validate_command(body)?;
        if body["revision"] != rev {
            return stale();
        }
        let mut cmd = body["action"].clone();
        let members = self.members()?;
        access::authorize(data, &mut cmd, me, &members)?;
        if cmd["type"] == "delete"
            && let Some(i) = by(&data["issues"], "id", &cmd["id"])
        {
            for file in a(&i["files"]).iter().chain(std::iter::once(&i["cover"])) {
                if let Some(id) = file["id"].as_str() {
                    self.db.run("DELETE FROM images WHERE id=?", bind![id])?;
                }
            }
        }
        let mut baselines = HashSet::new();
        let time = now();
        for p in array(&mut data["projects"])? {
            if p["sprints"][0]["started"].is_null() {
                p["sprints"][0]["started"] = json!(time);
                baselines.insert(s(&p["sprints"][0]["id"]).to_owned());
            }
        }
        if !baselines.is_empty() {
            for i in array(&mut data["issues"])? {
                if baselines.contains(s(&i["sprint"])) {
                    observe(i, time)?;
                }
            }
        }
        let ids = apply(data, &cmd, me, &members, self.cfg.hardened)?;
        self.save(data, rev)?;
        let mut detail = json!({"targets":ids});
        if cmd["type"] == "access" {
            detail["access"] = cmd["access"].clone()
        }
        self.audit(s(&me["id"]), &format!("change.{}", s(&cmd["type"])), detail)?;
        Ok(ids)
    }
}
