use crate::*;
fn block(t: &str) -> bool {
    matches!(
        t,
        "paragraph"
            | "heading"
            | "horizontalRule"
            | "bulletList"
            | "orderedList"
            | "taskList"
            | "blockquote"
            | "table"
            | "codeBlock"
    )
}
fn node(raw: &V, parent: &str, depth: usize, count: &mut usize) -> Result<(V, String)> {
    *count += 1;
    valid(*count <= 2500 && depth <= 14)?;
    let t = s(&raw["type"]);
    valid(match parent {
        "" => t == "doc",
        "doc" | "listItem" | "taskItem" | "blockquote" | "tableCell" | "tableHeader" => block(t),
        "heading" | "paragraph" => matches!(t, "text" | "hardBreak"),
        "codeBlock" => t == "text" && raw["marks"].is_null(),
        "bulletList" | "orderedList" => t == "listItem",
        "taskList" => t == "taskItem",
        "table" => t == "tableRow",
        "tableRow" => matches!(t, "tableCell" | "tableHeader"),
        _ => false,
    })?;
    let mut out = json!({"type":t});
    let attrs = &raw["attrs"];
    match t {
        "heading" => {
            let level = n(&attrs["level"]);
            out["attrs"] = json!({"level":if (1..=3).contains(&level){level}else{2}})
        }
        "taskItem" => out["attrs"] = json!({"checked":b(&attrs["checked"])}),
        "orderedList" => {
            let start = n(&attrs["start"]);
            if (1..=99999).contains(&start) {
                out["attrs"] = json!({"start":start})
            }
        }
        "codeBlock" if pattern!(r"^[\w-]{1,30}$").is_match(s(&attrs["language"])) => {
            out["attrs"] = json!({"language":attrs["language"]})
        }
        _ => {}
    }
    if let Some(marks) = raw.get("marks") {
        valid(marks.is_array() && a(marks).len() <= 6 && matches!(t, "text" | "hardBreak"))?;
        let mut seen = HashSet::new();
        for m in a(marks) {
            let name = s(&m["type"]);
            valid(seen.insert(name))?;
            let mut mark = json!({"type":name});
            match name {
                "link" => {
                    let href = text(&m["attrs"]["href"], 2048)?;
                    let url = url::Url::parse(href).map_err(|_| invalid())?;
                    valid(
                        pattern!(r"(?i)^https?://").is_match(href)
                            && !href.chars().any(|c| c.is_control() || c.is_whitespace())
                            && url.host().is_some()
                            && url.username().is_empty()
                            && url.password().is_none(),
                    )?;
                    mark["attrs"] = json!({"href":href});
                }
                "bold" | "italic" | "underline" | "strike" => {}
                "code" => valid(a(marks).len() == 1)?,
                _ => return Err(invalid()),
            }
            array(&mut out["marks"])?.push(mark);
        }
    }
    if t == "text" {
        valid(raw.get("content").is_none() && !s(&raw["text"]).is_empty())?;
        out["text"] = raw["text"].clone();
        return Ok((out, s(&raw["text"]).into()));
    }
    if matches!(t, "hardBreak" | "horizontalRule") {
        valid(raw.get("content").is_none())?;
        return Ok((out, "\n".into()));
    }
    let children = a(&raw["content"]);
    valid(
        (raw.get("content").is_none() || raw["content"].is_array())
            && (!children.is_empty() || matches!(t, "paragraph" | "heading" | "codeBlock")),
    )?;
    if matches!(t, "listItem" | "taskItem") {
        valid(raw["content"][0]["type"] == "paragraph")?
    }
    if t == "table" {
        let width = a(&raw["content"][0]["content"]).len();
        valid(
            (1..=15).contains(&width)
                && children.len() <= 80
                && children.iter().all(|row| a(&row["content"]).len() == width),
        )?;
    }
    let mut texts = Vec::new();
    for child in children {
        let (clean, plain) = node(child, t, depth + 1, count)?;
        array(&mut out["content"])?.push(clean);
        texts.push(plain)
    }
    Ok((
        out,
        texts.join(if matches!(t, "paragraph" | "heading" | "codeBlock") {
            ""
        } else {
            "\n"
        }),
    ))
}
pub fn clean(input: &mut V, max: usize) -> Result<String> {
    let (doc, plain) = node(input, "", 0, &mut 0)?;
    check(
        plain.encode_utf16().count() <= max && doc.to_string().encode_utf16().count() <= 100000,
        "Invalid or oversized rich text.",
    )?;
    *input = doc;
    Ok(plain)
}
