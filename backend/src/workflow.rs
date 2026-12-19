use crate::*;
use access::{closed, family, graph, project, role};
pub fn default_config() -> V {
    json!({"columns":(["To do","In progress","In review","Done"].map(|name|json!({"name":name,"limit":0}))),
    "sequential":false,"checkDone":false,"fields":[],"components":[],"rules":[]})
}
pub fn stages(p: &V) -> Vec<&str> {
    if p["config"].is_null() {
        return vec!["To do", "In progress", "In review", "Done"];
    }
    a(&p["config"]["columns"])
        .iter()
        .map(|c| s(&c["name"]))
        .collect()
}
pub fn observe(i: &mut V, time: i64) -> Result<()> {
    let point = json!({"time":time,"sprint":i["sprint"],"status":i["status"],"points":i["points"]});
    let trail = array(&mut i["trail"])?;
    if trail.last().is_none_or(|v| {
        ["sprint", "status", "points"]
            .iter()
            .any(|&k| v[k] != point[k])
    }) {
        trail.push(point)
    }
    Ok(())
}
fn unique<'a>(values: impl Iterator<Item = &'a str>, what: &str) -> Result<()> {
    let mut seen = HashSet::new();
    for v in values {
        check(
            !v.trim().is_empty() && seen.insert(v.to_lowercase()),
            format!("Use unique {what}."),
        )?
    }
    Ok(())
}
fn field_value(f: &V, v: &str) -> bool {
    match s(&f["type"]) {
        "Number" => {
            pattern!(r"^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)$").is_match(v)
                && v.parse::<f64>().is_ok_and(f64::is_finite)
        }
        "Date" => utc(v).is_some_and(|d| d.to_string() == v),
        "Select" => a(&f["options"]).iter().any(|t| t == v),
        "Text" => true,
        _ => false,
    }
}
pub fn configure(data: &V, p: &V, next: &V, members: &[V]) -> Result<()> {
    let names: Vec<_> = a(&next["columns"]).iter().map(|c| s(&c["name"])).collect();
    check(
        names.first() == Some(&"To do") && names.last() == Some(&"Done"),
        "Keep To do first and Done last.",
    )?;
    unique(names.iter().copied(), "status names")?;
    unique(a(&next["components"]).iter().map(s), "components")?;
    for (key, field) in [("fields", "name"), ("fields", "id"), ("rules", "name")] {
        unique(a(&next[key]).iter().map(|v| s(&v[field])), key)?;
    }
    for f in a(&next["fields"]) {
        if f["type"] == "Select" {
            check(!a(&f["options"]).is_empty(), "Add options to this field.")?;
            unique(a(&f["options"]).iter().map(s), "choices")?
        }
    }
    for r in a(&next["rules"]) {
        let val = s(&r["value"]);
        check(
            r["event"] != "Transition" || s(&r["to"]).is_empty() || names.contains(&s(&r["to"])),
            "Choose a valid destination.",
        )?;
        let ok = match s(&r["action"]) {
            "Assign to" => members
                .iter()
                .any(|m| m["id"] == val && role(p, m) != "none"),
            "Set priority" => matches!(val, "Urgent" | "High" | "Medium" | "Low"),
            "Due in days" => {
                pattern!(r"^[0-9]{1,3}$").is_match(val)
                    && val.parse::<u16>().is_ok_and(|x| x <= 365)
            }
            "Add label" => val.encode_utf16().count() <= 24 && !val.contains(','),
            _ => false,
        };
        check(ok, "Invalid automation value.")?;
    }
    for issue in a(&data["issues"])
        .iter()
        .filter(|i| i["project"] == p["key"])
    {
        check(
            names.contains(&s(&issue["status"])),
            "Move issues before removing or renaming an in-use column.",
        )?;
        check(
            s(&issue["component"]).is_empty()
                || a(&next["components"]).contains(&issue["component"]),
            "Component in use.",
        )?;
        if let Some(custom) = issue["custom"].as_object() {
            for (k, v) in custom {
                check(
                    s(v).is_empty()
                        || by(&next["fields"], "id", &json!(k))
                            .is_some_and(|f| field_value(f, s(v))),
                    "Incompatible custom field values.",
                )?
            }
        }
    }
    Ok(())
}
pub fn prepare(data: &V, i: &mut V, members: &[V], old: &V) -> Result<Vec<String>> {
    let p = project(data, &i["project"])?;
    let settings = &p["config"];
    let creating = old.is_null();
    let graph = graph(data);
    let mut changes = Vec::new();
    if old["status"] != i["status"] {
        for r in a(&settings["rules"]) {
            if !b(&r["enabled"])
                || r["event"] != if creating { "Created" } else { "Transition" }
                || (!creating && !s(&r["to"]).is_empty() && r["to"] != i["status"])
                || (!s(&r["kind"]).is_empty() && r["kind"] != i["kind"])
            {
                continue;
            }
            let value = &r["value"];
            match s(&r["action"]) {
                "Set priority" => i["priority"] = value.clone(),
                "Due in days" => i["due"] = json!(day(s(value).parse()?)),
                "Add label" if !a(&i["labels"]).contains(value) => {
                    check(
                        a(&i["labels"]).len() < 5,
                        "Free a label slot for the automation.",
                    )?;
                    array(&mut i["labels"])?.push(value.clone())
                }
                "Assign to" => {
                    if !members
                        .iter()
                        .any(|m| &m["id"] == value && family(p, i, m, &graph))
                    {
                        changes.push(format!(
                            "Skipped {} · assignee has no access",
                            s(&r["name"])
                        ));
                        continue;
                    }
                    i["assignee"] = value.clone()
                }
                _ => {}
            }
            changes.push(format!("Automation · {}", s(&r["name"])))
        }
    }
    check(
        !closed(p, &i["sprint"]),
        "Choose an open sprint or the backlog.",
    )?;
    if n(&i["estimate"]) == 0 {
        obj(i)?.remove("estimate");
    }
    for k in ["labels", "blockedBy"] {
        let mut seen = HashSet::new();
        array(&mut i[k])?.retain(|v| seen.insert(s(v).to_owned()))
    }
    if !i["parent"].is_null() {
        let parent = graph.get(s(&i["parent"])).ok_or_else(invalid)?;
        check(
            parent["project"] == p["key"]
                && parent["id"] != i["id"]
                && i["kind"] != "Epic"
                && (parent["parent"].is_null()
                    || graph
                        .get(s(&parent["parent"]))
                        .is_some_and(|epic| epic["kind"] == "Epic")),
            "Invalid parent issue.",
        )?;
        check(
            !creating || !closed(p, &parent["sprint"]),
            "Cannot add work to a closed sprint issue.",
        )?;
    }
    let children = || graph.values().filter(|child| child["parent"] == i["id"]);
    check(
        old["kind"] != "Epic" || i["kind"] == "Epic" || children().next().is_none(),
        "Keep the epic type while it has children.",
    )?;
    let columns = stages(p);
    let rank = |val: &V| columns.iter().position(|c| *c == s(val));
    let new_index = rank(&i["status"])
        .ok_or_else(|| Problem(400, "Choose a status on this project’s board.".into()))?;
    check(
        !b(&settings["sequential"])
            || new_index
                <= if creating {
                    0
                } else {
                    rank(&old["status"]).unwrap_or(0) + 1
                },
        "Move through each workflow stage in order.",
    )?;
    if b(&settings["checkDone"]) && i["status"] == "Done" && old["status"] != "Done" {
        check(
            a(&i["checklist"]).iter().all(|x| b(&x["done"]))
                && a(&i["blockedBy"])
                    .iter()
                    .all(|k| graph.get(s(k)).is_some_and(|t| t["status"] == "Done"))
                && children().all(|c| c["status"] == "Done"),
            "Resolve blockers, subtasks and checklist items before moving to Done.",
        )?
    }
    check(
        s(&i["component"]).is_empty() || a(&settings["components"]).contains(&i["component"]),
        "Choose an existing component.",
    )?;
    if !s(&i["version"]).is_empty() {
        let release = by(&p["versions"], "name", &i["version"]).ok_or_else(invalid)?;
        check(
            i["version"] == old["version"] || release["released"].is_null(),
            "Reopen the release before adding more issues.",
        )?;
    }
    if let Some(custom) = i.get_mut("custom").and_then(V::as_object_mut) {
        for k in custom.keys() {
            check(
                by(&settings["fields"], "id", &json!(k)).is_some(),
                "Unknown custom field.",
            )?
        }
        custom.retain(|_, v| !s(v).is_empty())
    }
    for f in a(&settings["fields"]) {
        let value = s(&i["custom"][s(&f["id"])]);
        check(
            !b(&f["required"]) || !value.is_empty(),
            format!("{} is required.", s(&f["name"])),
        )?;
        check(
            value.is_empty() || field_value(f, value),
            format!("Invalid value for {}.", s(&f["name"])),
        )?
    }
    if !i["assignee"].is_null() {
        check(
            members
                .iter()
                .any(|m| m["id"] == i["assignee"] && family(p, i, m, &graph)),
            "Choose an assignee who can view this issue.",
        )?;
    }
    let mut linked = HashSet::new();
    for link in a(&i["links"]) {
        let key = s(&link["id"]);
        check(
            i["id"] != key
                && linked.insert(key)
                && graph.get(key).is_some_and(|other| {
                    other["project"] == i["project"]
                        && !a(&other["links"]).iter().any(|l| l["id"] == i["id"])
                }),
            "Choose a different, unlinked issue in this project.",
        )?
    }
    let mut seen = HashSet::new();
    let mut stack: Vec<_> = a(&i["blockedBy"]).iter().map(s).collect();
    while let Some(key) = stack.pop() {
        if !seen.insert(key) {
            continue;
        }
        check(i["id"] != key, "This would create a circular dependency.")?;
        let other = graph
            .get(key)
            .filter(|o| o["project"] == i["project"])
            .ok_or_else(|| Problem(400, "Blockers must belong to this project.".into()))?;
        stack.extend(a(&other["blockedBy"]).iter().map(s))
    }
    Ok(changes)
}
