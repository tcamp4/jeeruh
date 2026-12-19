//! Query language for integration tools. Operates only on the caller's visible project.
use crate::*;
use std::cmp::Ordering;
struct Token {
    word: String,
    quoted: bool,
}
struct Parser<'a> {
    tokens: Vec<Token>,
    pos: usize,
    me: &'a V,
    project: &'a V,
}
struct Context<'a> {
    project: &'a V,
    members: &'a V,
    issues: HashMap<&'a str, &'a V>,
}
enum Expr {
    All,
    Not(Box<Expr>),
    And(Vec<Expr>),
    Or(Vec<Expr>),
    Test(String, String, Vec<String>),
}
fn tokens(input: &str) -> Result<Vec<Token>> {
    let re = pattern!(
        r#"\s+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|!=|!~|>=|<=|[=~><(),]|[^\s=~<>()!,'"]+"#
    );
    let mut end = 0;
    let mut out = vec![];
    for m in re.find_iter(input) {
        valid(m.start() == end)?;
        end = m.end();
        let raw = m.as_str();
        if raw.trim().is_empty() {
            continue;
        }
        let quoted = raw.starts_with(['\'', '"']);
        let word = if quoted {
            pattern!(r"\\(.)")
                .replace_all(&raw[1..raw.len() - 1], "$1")
                .to_lowercase()
        } else {
            raw.to_lowercase()
        };
        out.push(Token { word, quoted });
    }
    valid(end == input.len())?;
    Ok(out)
}
impl Parser<'_> {
    fn peek(&self, s: &str) -> bool {
        self.tokens
            .get(self.pos)
            .is_some_and(|t| !t.quoted && t.word == s)
    }
    fn take(&mut self, s: &str) -> bool {
        if self.peek(s) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn word(&mut self) -> Result<&Token> {
        let t = self.tokens.get(self.pos).ok_or_else(invalid)?;
        valid(t.quoted || !t.word.starts_with(['(', ')', ',', '=', '~', '!', '<', '>']))?;
        self.pos += 1;
        Ok(t)
    }
    fn field(&mut self) -> Result<String> {
        let raw = self.word()?.word.clone();
        let simple = raw.replace(' ', "");
        let name = match simple.as_str() {
            "issuekey" | "id" => "key",
            "issuetype" | "kind" => "type",
            "label" => "labels",
            "title" => "summary",
            "duedate" => "due",
            "version" => "fixversion",
            "storypoints" => "points",
            "components" => "component",
            "author" => "reporter",
            k @ ("key" | "source" | "project" | "summary" | "description" | "text" | "status"
            | "statuscategory" | "priority" | "type" | "assignee" | "reporter" | "labels"
            | "sprint" | "fixversion" | "component" | "parent" | "points" | "due"
            | "created" | "updated" | "blocked" | "watcher" | "timespent") => k,
            _ => {
                let f = a(&self.project["config"]["fields"])
                    .iter()
                    .find(|f| {
                        s(&f["name"]).to_lowercase() == raw.strip_prefix("custom.").unwrap_or(&raw)
                    })
                    .ok_or_else(invalid)?;
                return Ok(format!(
                    "{}:{}",
                    if f["type"] == "Number" {
                        "number"
                    } else {
                        "custom"
                    },
                    s(&f["id"])
                ));
            }
        };
        Ok(name.to_owned())
    }
    fn value(&mut self) -> Result<Vec<String>> {
        let t = self.word()?;
        let v = t.word.clone();
        if t.quoted {
            return Ok(vec![v]);
        }
        if v == "@me" {
            return Ok(vec![s(&self.me["id"]).to_lowercase()]);
        }
        if !self.take("(") {
            if pattern!(r"^[+-]?[0-9]{1,4}[dw]$").is_match(&v) {
                let dt = v[..v.len() - 1].parse::<i64>()?;
                return Ok(vec![day(if v.ends_with('w') { dt * 7 } else { dt })]);
            }
            return Ok(vec![v]);
        }
        valid(self.take(")"))?;
        match v.as_str() {
            "currentuser" => Ok(vec![s(&self.me["id"]).to_lowercase()]),
            "now" | "startofday" | "endofday" => Ok(vec![day(0)]),
            "opensprints" | "closedsprints" | "futuresprints" => Ok(a(&self.project["sprints"])
                .iter()
                .filter(|sp| match v.as_str() {
                    "opensprints" => sp["closed"].is_null() && !b(&sp["planned"]),
                    "closedsprints" => !sp["closed"].is_null(),
                    _ => b(&sp["planned"]),
                })
                .map(|sp| s(&sp["id"]).to_lowercase())
                .collect()),
            _ => Err(invalid()),
        }
    }
    fn clause(&mut self) -> Result<Expr> {
        let k = self.field()?;
        if self.take("is") {
            let op = if self.take("not") { "filled" } else { "empty" };
            valid(self.take("empty") || self.take("null"))?;
            return Ok(Expr::Test(k, op.into(), vec![]));
        }
        let neg = self.take("not");
        if self.take("in") {
            let list = self.take("(");
            let mut values = self.value()?;
            if list {
                while self.take(",") {
                    values.extend(self.value()?)
                }
                valid(self.take(")"))?
            }
            return Ok(Expr::Test(k, if neg { "!=" } else { "=" }.into(), values));
        }
        let op = self.tokens.get(self.pos).ok_or_else(invalid)?;
        valid(
            !neg && !op.quoted
                && matches!(
                    op.word.as_str(),
                    "=" | "!=" | "~" | "!~" | "<" | ">" | "<=" | ">="
                ),
        )?;
        let op = op.word.clone();
        self.pos += 1;
        let values = self.value()?;
        valid(
            values.len() == 1
                && (!numeric(&k) || values[0].parse::<f64>().is_ok_and(f64::is_finite)),
        )?;
        Ok(Expr::Test(k, op, values))
    }
    fn atom(&mut self, depth: usize) -> Result<Expr> {
        valid(depth < 48)?;
        if self.take("not") {
            return Ok(Expr::Not(Box::new(self.atom(depth + 1)?)));
        }
        if self.take("(") {
            let e = self.expr(depth + 1)?;
            valid(self.take(")"))?;
            return Ok(e);
        }
        self.clause()
    }
    fn expr(&mut self, depth: usize) -> Result<Expr> {
        let mut or = vec![];
        loop {
            let mut and = vec![self.atom(depth)?];
            while self.take("and") {
                and.push(self.atom(depth)?)
            }
            or.push(Expr::And(and));
            if !self.take("or") {
                break;
            }
        }
        Ok(Expr::Or(or))
    }
}
fn numeric(k: &str) -> bool {
    matches!(k, "points" | "timespent") || k.starts_with("number:")
}
fn compare(k: &str, x: &str, y: &str) -> Ordering {
    if numeric(k) {
        return x
            .parse::<f64>()
            .unwrap_or_default()
            .total_cmp(&y.parse().unwrap_or_default());
    }
    if k == "priority" {
        let rank = |v: &str| {
            ["low", "medium", "high", "urgent"]
                .iter()
                .position(|&p| p == v)
        };
        return rank(x).cmp(&rank(y));
    }
    let parts = pattern!(r"[0-9]+|[^0-9]+");
    let mut left = parts.find_iter(x);
    let mut right = parts.find_iter(y);
    loop {
        let (x, y) = match (left.next(), right.next()) {
            (Some(x), Some(y)) => (x.as_str(), y.as_str()),
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            _ => return Ordering::Greater,
        };
        let cmp = match (x.parse::<u64>(), y.parse::<u64>()) {
            (Ok(a), Ok(b)) => a.cmp(&b),
            _ => x.cmp(y),
        };
        if !cmp.is_eq() {
            return cmp;
        }
    }
}
impl Context<'_> {
    fn read(&self, i: &V, key: &str) -> Vec<String> {
        let mut row: Vec<&V> = match key {
            "project" => vec![&i["project"], &self.project["name"]],
            "assignee" | "reporter" | "sprint" => {
                let (id, lookup) = match key {
                    "sprint" => (&i["sprint"], &self.project["sprints"]),
                    "reporter" => (&i["author"], self.members),
                    _ => (&i["assignee"], self.members),
                };
                let mut values = vec![id];
                if let Some(t) = by(lookup, "id", id) {
                    values.push(&t["name"])
                }
                values
            }
            "text" => vec![&i["id"], &i["sourceKey"], &i["title"], &i["description"]],
            "labels" => a(&i["labels"]).iter().collect(),
            "watcher" => a(&i["watchers"]).iter().collect(),
            "statuscategory" => {
                return vec![
                    match s(&i["status"]) {
                        "Done" => "done",
                        "To do" => "to do",
                        _ => "in progress",
                    }
                    .into(),
                ];
            }
            "timespent" => {
                return vec![
                    a(&i["worklog"])
                        .iter()
                        .map(|w| n(&w["minutes"]))
                        .sum::<i64>()
                        .to_string(),
                ];
            }
            "blocked" => {
                return vec![
                    a(&i["blockedBy"])
                        .iter()
                        .any(|k| self.issues.get(s(k)).is_none_or(|v| v["status"] != "Done"))
                        .to_string(),
                ];
            }
            "created" | "updated" => {
                return i[key]
                    .as_i64()
                    .and_then(chrono::DateTime::from_timestamp_millis)
                    .map(|d| d.date_naive().to_string())
                    .into_iter()
                    .collect();
            }
            k if k.contains(':') => vec![&i["custom"][k.split_once(':').unwrap().1]],
            k => vec![
                &i[match k {
                    "key" => "id",
                    "source" => "sourceKey",
                    "type" => "kind",
                    "summary" => "title",
                    "fixversion" => "version",
                    _ => k,
                }],
            ],
        };
        if key == "text" {
            row.extend(a(&i["labels"]));
            row.extend(a(&i["comments"]).iter().map(|c| &c["text"]))
        }
        row.into_iter()
            .map(|t| display(t).to_lowercase())
            .filter(|t| !t.is_empty())
            .collect()
    }
    fn matches(&self, i: &V, expr: &Expr) -> bool {
        match expr {
            Expr::All => true,
            Expr::And(v) => v.iter().all(|e| self.matches(i, e)),
            Expr::Or(v) => v.iter().any(|e| self.matches(i, e)),
            Expr::Not(e) => !self.matches(i, e),
            Expr::Test(k, op, options) => {
                let xs = self.read(i, k);
                if op == "empty" {
                    return xs.is_empty();
                }
                if xs.is_empty() {
                    return false;
                }
                if op == "filled" {
                    return true;
                }
                let hit = xs.iter().any(|x| match op.as_str() {
                    "=" | "!=" => options.contains(x),
                    "~" | "!~" => x.contains(&options[0]),
                    _ => {
                        let cmp = compare(k, x, &options[0]);
                        match op.as_str() {
                            ">" => cmp.is_gt(),
                            ">=" => cmp.is_ge(),
                            "<" => cmp.is_lt(),
                            _ => cmp.is_le(),
                        }
                    }
                });
                hit != op.starts_with('!')
            }
        }
    }
}
pub fn run<'a>(
    query: &str,
    issues: &'a [V],
    members: &V,
    project: &V,
    me: &V,
) -> Result<Vec<&'a V>> {
    let mut parser = Parser {
        tokens: tokens(query)?,
        pos: 0,
        me,
        project,
    };
    let expr = if parser.tokens.is_empty() || parser.peek("order") {
        Expr::All
    } else {
        parser.expr(0)?
    };
    let mut sort = vec![];
    if parser.take("order") {
        valid(parser.take("by"))?;
        loop {
            let k = parser.field()?;
            let desc = parser.take("desc");
            if !desc {
                parser.take("asc");
            }
            sort.push((k, desc));
            if !parser.take(",") {
                break;
            }
        }
    }
    valid(parser.pos == parser.tokens.len())?;
    let cx = Context {
        project,
        members,
        issues: issues.iter().map(|i| (s(&i["id"]), i)).collect(),
    };
    let mut results: Vec<_> = issues.iter().filter(|i| cx.matches(i, &expr)).collect();
    if !sort.is_empty() {
        results.sort_by(|x, y| {
            for (k, desc) in &sort {
                let left = cx.read(x, k);
                let right = cx.read(y, k);
                let cmp = match (left.first(), right.first()) {
                    (Some(l), Some(r)) => {
                        if *desc {
                            compare(k, r, l)
                        } else {
                            compare(k, l, r)
                        }
                    }
                    _ => right.len().cmp(&left.len()),
                };
                if !cmp.is_eq() {
                    return cmp;
                }
            }
            Ordering::Equal
        })
    }
    Ok(results)
}
