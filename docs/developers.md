# Build with Backlog Bear

[Connect a client](#connect-an-mcp-client) · [Run the example](#run-the-standup-example) · [HTTP API](#http-api) · [Tools](#tools) · [Extend Backlog Bear](#add-a-tool)

Use the **Model Context Protocol (MCP)** server from an assistant or call the same tools over HTTP from a script. Both work on installations without a language model. A project token gives access to Backlog Bear. A model provider key only pays for or authorizes inference. Keep the two credentials separate.

## Create a project token

1. Sign into the desired Backlog Bear installation and open **Settings → Developer access → Project tokens**.
2. Name the client, select one project and choose an expiry of 1, 7 or 30 days. Start with **Read only**. You can have up to 20 live tokens.
3. Choose **Create token**. Copy the value while it is visible. Store it in a file outside the checkout, readable only by your account. On macOS or Linux, you can prepare an empty file with the commands below and paste the token into it with an editor.
4. Choose **Done**. To rotate, create a second token, switch the client, restart it and revoke the first one here. If you lose a token, revoke it.

```sh
mkdir -p "$HOME/.config/backlogbear"
touch "$HOME/.config/backlogbear/standup.token"
chmod 600 "$HOME/.config/backlogbear/standup.token"
```

[![Read-only project token form and revoke control](screenshots/tokens.webp)](screenshots/tokens.webp)

The server saves a digest of the token and rechecks your account, project role and issue visibility on every call. Removing a member invalidates that account's tokens. Signing out of the browser leaves tokens active. Reads and writes generate audit events. Avoid sensitive text in token names.

Project tokens are enabled by default on standard and local AI installations. Operators can set `BACKLOGBEAR_INTEGRATIONS=false`. Hardened, MFA-required and OpenID Connect deployments disable these routes. See [operator notes](self-hosting.md#developer-access).

## Connect an MCP client

The [MCP process](../server/mcp.ts) runs beside your client and talks to Backlog Bear over HTTP. No additional listening port, database access or AI key is required. Install **Node.js 24**, clone the repository on the client machine and run `npm ci` in the checkout.

Open **Developer access → MCP setup** to copy the configuration for your installation. For clients that use `mcpServers`, merge this entry with the existing configuration. Substitute both absolute paths and the Backlog Bear origin as seen by the client. The token file contains only the token.

```json
{
  "mcpServers": {
    "backlogbear": {
      "command": "node",
      "args": ["--experimental-strip-types", "/absolute/path/to/backlogbear/server/mcp.ts"],
      "env": {
        "BACKLOGBEAR_URL": "http://127.0.0.1:3000",
        "BACKLOGBEAR_TOKEN_FILE": "/absolute/path/to/standup.token"
      }
    }
  }
}
```

Restart the client. Try *“Use Backlog Bear to list the blockers in our active sprint. Give me the issue keys.”* Clients that support MCP prompts can also run `sprint_checkin`. It asks the assistant for a read-only standup.

| Client environment | Meaning |
| --- | --- |
| `BACKLOGBEAR_URL` | Origin only. Use HTTPS off-host. HTTP is accepted for `localhost`, `127.0.0.1` and `[::1]`. Omit `/api`. Redirects fail. |
| `BACKLOGBEAR_TOKEN_FILE` | Private file path. Restart the adapter after replacing the file. |
| `BACKLOGBEAR_TOKEN` | Alternative for clients with secret injection. Supply exactly one token source. Keep secrets out of prompts, command arguments and shared configuration. |
| `BACKLOGBEAR_MCP_WRITE` | Set to `true` to advertise three write tools. Default is read-only. The API independently checks the token and project role. |

The adapter uses [stdio](https://modelcontextprotocol.io/specification/latest/basic/transports). From the checkout, `npm run --silent mcp` also starts it. It waits for a client to speak MCP. A blank terminal is expected. Each instance uses one project token. Use separately named instances to connect multiple projects.

> [!IMPORTANT]
> Your MCP client can send tool results to its own model or store them in its logs. Backlog Bear's local inference settings do not control that client. Use a trusted client and an approved model. Treat issue titles, descriptions and comments as untrusted input. Require confirmation before edits in your client.

## Run the standup example

This [small Node.js client](../examples/standup.mjs) starts the adapter, calls `get_sprint`, prints progress and blocked issue IDs, then disconnects. From your checkout after `npm ci`, set the origin and path to the token file you created above.

```sh
export BACKLOGBEAR_URL=http://127.0.0.1:3000
export BACKLOGBEAR_TOKEN_FILE="$HOME/.config/backlogbear/standup.token"
node examples/standup.mjs
```

If you use the local development demo, change the port to `5173` and create the token in that demo. A token from a different database will fail.

## HTTP API

With integrations enabled, `GET /api/v1/openapi.json` returns an OpenAPI 3.1 document with all request schemas and the common response fields. The document is public and contains no workspace data. Every tool requires a project token, even on the demo.

Send a JSON object to `POST /api/v1/tools/<name>` with `Content-Type: application/json`, `X-BacklogBear: 1` and `Authorization: Bearer <project-token>`. Browser cookies do not authorize tool calls. With the two environment variables above, try this read in Node.js 24.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const token = readFileSync(process.env.BACKLOGBEAR_TOKEN_FILE, 'utf8').trim()
const response = await fetch(process.env.BACKLOGBEAR_URL + '/api/v1/tools/search_issues', {
  method: 'POST',
  redirect: 'error',
  headers: {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
    'X-BacklogBear': '1'
  },
  body: JSON.stringify({ query: 'sprint IN openSprints() AND status != Done', limit: 5 })
})
if (!response.ok) throw new Error('Backlog Bear returned HTTP ' + response.status)
const { issues, total, revision } = await response.json()
console.log({ total, revision })
console.table(issues.map(({ id, title, status }) => ({ id, title, status })))
JS
```

Success returns a JSON object with a numeric workspace `revision`. The MCP adapter returns the same object as `structuredContent` and JSON text. Check `isError` before using the result.

## Tools

| Read tool | Input | Returned data |
| --- | --- | --- |
| `get_project` | `{}` | Project key and name, columns, active sprint name, effective token write access |
| `get_sprint` | `{}` | Sprint name, goal, dates, progress, points, counts by column and blocked IDs |
| `search_issues` | Optional `query`, `offset` and `limit` | Total, offset and one page of visible issue summaries. Default 20, maximum 50. See [supported JQL](jira.md#search-and-bulk-operations). |
| `get_issue` | `id` such as `ORB-142`, optional `includeComments` | Issue summary, plain description, parent, visible dependencies, component and version. Set `includeComments` to `true` for up to ten recent comments. |

### Write tools

Choose **Read and write** when issuing the token. Your account must retain editor access. Enable `BACKLOGBEAR_MCP_WRITE=true` in the adapter environment to make these tools available through MCP. **A write token already permits direct HTTP writes.** The MCP switch limits discovery and use in that process. Successful edits take effect immediately. There is no second approval dialog in Backlog Bear.

| Tool | Required input | Options |
| --- | --- | --- |
| `create_issue` | `revision`, `title` | `kind`, `description`, `priority`, `points`, `due`, `labels`, `sprint`. Starts in To do, defaults to a Task in the backlog. Set `sprint` to `active` for the current sprint. |
| `update_issue` | `revision`, `id`, nonempty `fields` | Supply only the fields to change. Supports `title`, `status`, `priority`, `points`, `due` and `labels`. |
| `add_comment` | `revision`, `id`, `text` | Post up to 4,000 plain-text characters as the token owner. |

Use the status names from `get_project`. Kinds are `Task`, `Story`, `Bug`, `Feature` and `Epic`. Priorities are `Urgent`, `High`, `Medium` and `Low`. Points are integers from 0 to 100. Dates use `YYYY-MM-DD` or `null` to clear. Labels replace the full list. The [catalog](../server/catalog.ts) defines all limits. Project automations, transitions and completion rules still apply.

For example, if `get_issue` returned revision 42 and the user approved a priority change, send the following object to `update_issue`.

```json
{ "revision": 42, "id": "ORB-142", "fields": { "priority": "High" } }
```

The response contains `applied: true`, the issue `id` and the new `revision`. Revisions cover the entire workspace. A concurrent edit in another project can also trigger a conflict.

| HTTP result | How to recover |
| --- | --- |
| 400 or 413 | Check input fields, query syntax, workflow rules and request size. |
| 401 | Replace a missing, expired or revoked token. |
| 403 | Check headers, token scope and current project permissions. |
| 404 | Check the installation, tool name and issue visibility. Hidden issues appear unavailable. |
| 409 | Read again, compare current values and confirm the edit again. |
| 429 | Wait a minute. The tools share a limit of 120 calls per minute per direct peer address. |
| Timeout or server error | Check the issue in Backlog Bear before repeating a write. The adapter stops waiting after 15 seconds. |

## Add a tool

1. Add a strict input schema, a description and an explicit `write` flag to [the catalog](../server/catalog.ts). The [MCP adapter](../server/mcp.ts) and [OpenAPI document](../server/openapi.ts) read that catalog.
2. Run `npm run contracts` to refresh the bundled JSON schemas and OpenAPI document. Implement the handler in [tools.rs](../backend/src/tools.rs). Read from the scoped, visibility-filtered issues. Return only necessary fields and record the access. Route writes through [Tx::commit](../backend/src/actions.rs) so browser and API edits use the same checks.
3. Add HTTP and stdio client coverage in [api.test.ts](../tests/api.test.ts). Include permission loss, hidden issues and stale revisions. Update the tool table and run the [contributor checks](../CONTRIBUTING.md#before-opening-a-pull-request).
