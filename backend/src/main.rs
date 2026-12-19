use anyhow::Result;
use axum::{
    Json,
    response::{IntoResponse, Response},
};
use serde_json::{Value as V, json};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, LazyLock, Mutex},
};

macro_rules! pattern {
    ($pattern:literal) => {{
        static RE: LazyLock<regex::Regex> =
            LazyLock::new(|| regex::Regex::new($pattern).expect("static pattern"));
        &*RE
    }};
}
macro_rules! bind {($($arg:expr),* $(,)?)=>{&[$(rusqlite::types::Value::from(($arg).to_owned())),*]}}
mod access;
mod actions;
mod agent;
mod api;
mod auth;
mod common;
mod config;
mod crypto;
mod db;
mod files;
mod rich;
mod search;
mod sso;
#[cfg(test)]
mod tests;
mod tools;
mod workflow;

use api::{App, Request};
use common::*;
use config::Config;
use db::{Store, Tx};
fn reply(v: V) -> Response {
    Json(v).into_response()
}
fn ok() -> Response {
    reply(json!({"ok":true}))
}
fn stale<T>() -> Result<T> {
    fail(
        409,
        "The workspace changed. Review the latest version and try again.",
    )
}
fn main() -> Result<()> {
    let command = std::env::args().nth(1).unwrap_or_default();
    if command == "healthcheck" {
        let port = std::env::var("PORT")
            .unwrap_or_else(|_| "3000".into())
            .parse::<u16>()?;
        reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(3))
            .build()?
            .get(format!("http://127.0.0.1:{port}/api/health"))
            .send()?
            .error_for_status()?;
        return Ok(());
    }
    if std::path::Path::new(".env").is_file() {
        dotenvy::from_path(".env")?;
    }
    let env = config::Env::read()?;
    if command == "provision" {
        return db::provision(&env);
    }
    let dev = command == "--dev";
    anyhow::ensure!(
        command.is_empty() || dev,
        "Usage: backlogbear [--dev|healthcheck|provision]"
    );
    let cfg = env.config(dev)?;
    let host = if dev {
        "127.0.0.1".to_owned()
    } else {
        std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into())
    };
    let port = std::env::var("PORT")
        .unwrap_or_else(|_| if dev { "5173".into() } else { "3000".into() })
        .parse::<u16>()?;
    let store = Store::open(&cfg)?;
    let app = Arc::new(App::new(cfg, store)?);
    // Blocking PostgreSQL and provider clients are constructed and dropped outside the async runtime.
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    rt.block_on(api::serve(app.clone(), &host, port))?;
    drop(rt);
    drop(app);
    Ok(())
}
