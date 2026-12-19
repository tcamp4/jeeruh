use crate::*;
use chrono::{Duration, Utc};
use std::fmt;
#[derive(Debug)]
pub struct Problem(pub u16, pub String);
impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.1)
    }
}
impl std::error::Error for Problem {}
pub fn fail<T>(code: u16, msg: impl Into<String>) -> Result<T> {
    Err(Problem(code, msg.into()).into())
}
pub fn check(ok: bool, msg: impl Into<String>) -> Result<()> {
    if !ok { fail(400, msg) } else { Ok(()) }
}
pub fn valid(ok: bool) -> Result<()> {
    check(ok, "Check the submitted fields.")
}
pub fn invalid() -> anyhow::Error {
    Problem(400, "Check the submitted fields.".into()).into()
}
pub fn now() -> i64 {
    Utc::now().timestamp_millis()
}
pub fn day(offset: i64) -> String {
    (Utc::now().date_naive() + Duration::days(offset)).to_string()
}
pub fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
pub fn a(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn array(v: &mut V) -> Result<&mut Vec<V>> {
    if v.is_null() {
        *v = json!([])
    }
    v.as_array_mut().ok_or_else(invalid)
}
pub fn obj(v: &mut V) -> Result<&mut serde_json::Map<String, V>> {
    v.as_object_mut().ok_or_else(invalid)
}
pub fn merge(target: &mut V, patch: &V) -> Result<()> {
    obj(target)?.extend(patch.as_object().ok_or_else(invalid)?.clone());
    Ok(())
}
pub fn n(v: &V) -> i64 {
    v.as_i64().unwrap_or_default()
}
pub fn b(v: &V) -> bool {
    v.as_bool().unwrap_or_default()
}
pub fn text(v: &V, max: usize) -> Result<&str> {
    let t = s(v).trim();
    valid(!t.is_empty() && t.encode_utf16().count() <= max)?;
    Ok(t)
}
pub fn by<'v>(items: &'v V, key: &str, val: &V) -> Option<&'v V> {
    a(items).iter().find(|t| &t[key] == val)
}
pub fn position(items: &V, key: &str, val: &V) -> Option<usize> {
    a(items).iter().position(|t| &t[key] == val)
}
pub fn display(v: &V) -> String {
    if v.is_string() {
        s(v).to_owned()
    } else if v.is_null() {
        String::new()
    } else {
        v.to_string()
    }
}
pub fn email(v: &V) -> Result<String> {
    let addr = text(v, 254)?.to_lowercase();
    valid(
        pattern!(r"^[^\s@.][^\s@]*@[^\s@.]+(\.[^\s@.]+)+$").is_match(&addr) && !addr.contains(".."),
    )?;
    Ok(addr)
}
pub fn utc(date: &str) -> Option<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()
}
pub fn validate(schema: &jsonschema::Validator, v: &V) -> Result<()> {
    valid(schema.is_valid(v))
}
pub fn schema(source: &str) -> jsonschema::Validator {
    jsonschema::options()
        .should_validate_formats(true)
        .build(&serde_json::from_str(source).unwrap())
        .expect("Invalid bundled contract")
}
