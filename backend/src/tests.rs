use crate::*;

#[test]
fn command_contract_rejects_synthetic_metadata() {
    let mut change = json!({"revision":3,"action":{"type":"update","id":"ORB-142","fields":{"title":"Updated"}}});
    assert!(actions::validate_command(&change).is_ok());
    for (k, v) in [
        ("id", json!("NEW-7")),
        ("project", json!("OTHER")),
        ("files", json!([])),
        ("author", json!("x")),
        ("points", json!(-1)),
    ] {
        change["action"]["fields"] = json!({(k):v});
        assert!(actions::validate_command(&change).is_err(), "{k}");
    }
}

#[test]
fn permissions_filter_ancestry_dependencies_links_and_notifications() -> Result<()> {
    let data = json!({
        "projects":[{"key":"AB","access":{"defaultRole":"viewer","grants":{}}}],
        "activity":[{"issue":"AB-3","notified":["alice","bob"]},{"issue":"AB-2"}],
        "issues":[
           {"id":"AB-1","project":"AB","restrictedTo":["alice"]},
           {"id":"AB-2","project":"AB","parent":"AB-1"},
           {"id":"AB-3","project":"AB","blockedBy":["AB-2"],"watchers":["alice","bob"],"links":[{"id":"AB-1"}]}
        ]
    });
    let me = json!({"id":"bob","admin":false});
    assert!(access::allowed(&data, &json!("AB-2"), &me, false).is_err());
    assert!(access::allowed(&data, &json!("AB-3"), &me, true).is_err());
    let shown = access::visible(data, &me)?;
    assert_eq!(a(&shown["issues"]).len(), 1);
    assert_eq!(shown["issues"][0]["watchers"], json!(["bob"]));
    assert_eq!(shown["issues"][0]["links"], json!([]));
    assert_eq!(shown["issues"][0]["blockedBy"], json!([]));
    assert_eq!(
        shown["activity"],
        json!([{"issue":"AB-3","notified":["bob"]}])
    );
    Ok(())
}

#[test]
fn integration_query_supports_functions_and_grouped_filters() -> Result<()> {
    let p = json!({"key":"AB","sprints":[{"id":"1","name":"Sprint 1"}],"config":{"fields":[{"id":"effort","name":"Effort","type":"Number"}]}});
    let me = json!({"id":"user1"});
    let rows = json!([
        {"id":"AB-12","status":"To do","assignee":"user1","sprint":"1","custom":{"effort":"20"}},
        {"id":"AB-3","status":"In review","sprint":"1","custom":{"effort":"3"}},
        {"id":"AB-5","status":"Done","sprint":"1","custom":{"effort":"5"}}
    ]);
    let members = json!([me]);
    let find = |q: &str| search::run(q, a(&rows), &members, &p, &me);
    let result = find(
        "sprint IN openSprints() AND (assignee = currentUser() OR assignee IS EMPTY) AND NOT status = Done ORDER BY key",
    )?;
    assert_eq!(
        result.iter().map(|i| s(&i["id"])).collect::<Vec<_>>(),
        vec!["AB-3", "AB-12"]
    );
    assert_eq!(find("custom.Effort > 10")?.len(), 1);
    assert!(find("status = 'unfinished").is_err());
    assert!(find("status = unknownFunction()").is_err());
    assert!(find(&format!("{}status=Done", "NOT ".repeat(100))).is_err());
    Ok(())
}

#[test]
fn rich_text_never_stores_pasted_dom_attributes() -> Result<()> {
    let mut doc = json!({"type":"doc","content":[{"type":"paragraph","attrs":{"style":"red"},"content":[{"type":"text","text":"Example","marks":[{"type":"link","attrs":{"href":"https://example.test","target":"frame"}}]}]}]});
    assert_eq!(rich::clean(&mut doc, 50)?, "Example");
    assert!(!doc.to_string().contains("style"));
    assert!(!doc.to_string().contains("target"));
    doc["content"][0]["content"][0]["marks"][0]["attrs"]["href"] = json!("javascript:alert(1)");
    assert!(rich::clean(&mut doc, 50).is_err());
    Ok(())
}
