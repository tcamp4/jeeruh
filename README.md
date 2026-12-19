<p align="center">
  <a href="https://backlogbear.com/">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/masthead-phone.png">
      <img src="docs/masthead.png" width="100%" alt="Backlog Bear — Open-source issue tracking.">
    </picture>
  </a>
</p>

<p align="center">
  Plan sprints and track bugs on your own servers.<br>
  A local AI agent suggests changes for you to review.
</p>

<p align="center">
  <a href="https://backlogbear.com/demo/"><strong>Try live demo</strong></a> &nbsp;·&nbsp;
  <a href="#quick-start">Get started</a> &nbsp;·&nbsp;
  <a href="#models-and-keys">Local AI</a> &nbsp;·&nbsp;
  <a href="#connect-mcp">MCP</a> &nbsp;·&nbsp;
  <a href="docs/developers.md#http-api">HTTP API</a> &nbsp;·&nbsp;
  <a href="#deployment-options">Self-hosting</a>
</p>

<p align="center">
  <a href="https://backlogbear.com/#demos">
    <picture>
      <source media="(max-width: 600px) and (prefers-reduced-motion: reduce)" srcset="docs/demos/sprint-phone.png">
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/demos/sprint.png">
      <source media="(max-width: 600px)" srcset="docs/demos/sprint-phone.webp">
      <img src="docs/demos/sprint.webp" width="100%" alt="One day in Sprint 24. Maya hands off a design, Alex files a bug, and the team tests a change in capacity. Open the interactive walkthrough.">
    </picture>
  </a>
</p>

## Quick start

Want to try the board first? [Open the live demo](https://backlogbear.com/demo/) with three sample projects. Edits stay in this browser tab. Use **Reset** to start over. AI, uploads and invitations are available when you self-host.

Already running an earlier release? See the [rename guide](docs/self-hosting.md#upgrading-to-backlog-bear) and [Rust upgrade steps](docs/self-hosting.md#upgrading-to-the-rust-server) to keep your workspace.

Start with **Git** and **Docker Compose v2**. These commands build Backlog Bear and run its AI agent on your CPU. **No GPU or API key is required.**

```sh
git clone https://github.com/tcamp4/backlogbear.git
cd backlogbear
docker compose -f compose.ai.yaml up --build -d --wait
```

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)** and create your workspace. The first person to register becomes the owner. Backlog Bear binds to loopback by default. Finish setup and [configure HTTPS](docs/self-hosting.md#deployment) before inviting your team.

The first run needs an internet connection to download the [Qwen2.5 1.5B Instruct weights](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) (1.12 GB). The [download script](scripts/fetch-quickstart-model.sh) verifies the SHA-256 checksum and stores the model locally for llama.cpp. Allow a few minutes for the first build and download.

**Prefer the app without a model?** Use `docker compose up --build -d --wait` in place of the last line. You can also [connect LiteLLM or use your own keys](#models-and-keys).

### Try your first issue

1. Open **⋯ → Edit project** beside the project name and name your first project.
2. Choose **Create issue → Templates → Bug report**, write the steps, and save.
3. Open **Ask Backlog Bear** and try *“Suggest two test cases for the bug I just filed.”* For a proposed assignment plan, choose **Balance the workload**.

<details>
<summary><strong>Stop, restart, or troubleshoot your installation</strong></summary>

For the local AI setup, inspect the services and recent logs from the cloned directory.

```sh
docker compose -f compose.ai.yaml ps -a
docker compose -f compose.ai.yaml logs --tail 80 weights model backlogbear
```

Stop the services or restart them with the same volumes.

```sh
docker compose -f compose.ai.yaml down
docker compose -f compose.ai.yaml up -d --wait
```

The download container exits successfully once the weights are ready. Docker volumes keep the workspace and model across restarts. Avoid `down -v` unless you intend to erase them. When switching presets, run the matching `down` first and keep the same project directory to reuse your workspace.

If port 3000 is busy, set `BACKLOGBEAR_PORT=3100` in a local `.env` file before starting and open [port 3100](http://127.0.0.1:3100). For a remote machine, forward the default port with `ssh -L 3000:127.0.0.1:3000 you@your-host` and open the local URL.

</details>

[Explore the features](#inside-backlog-bear) · [Import from Jira](#moving-from-jira) · [Review benchmarks](#performance) · [Develop locally](#develop-locally)

## Inside Backlog Bear

Follow one day in the fictional Orbit workspace. Select any recording to open it with playback controls, or [try the walkthrough on backlogbear.com](https://backlogbear.com/#demos).

### One board, two ways to plan

**9:15 AM** · Maya moves the new homepage design into review. The card keeps its assignee, labels, comments and attachments.

<p align="center">
  <a href="https://backlogbear.com/demo-board.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="site/demos/board.jpg">
      <img src="docs/demos/board.webp" width="580" alt="Maya moves ORB-137 from In progress to In review. Open the board recording to pause or replay it.">
    </picture>
  </a>
</p>

Choose **Sprint** for the active sprint or **Kanban** to include unscheduled backlog work. Switching keeps your filters and layout. Issues keep their rank, status and sprint assignment. Owners set the team default under **⋯ → Project settings → Workflow**.

Choose **Columns**, **List** or **Calendar** in either mode. Drag a list row to reorder it, or drop it on a status to move it through the workflow. On a phone, drag the grip. With a keyboard, focus the grip and press <kbd>Alt</kbd> + <kbd>↑</kbd> or <kbd>↓</kbd>. Everyone using manual order sees the change.

[View the full sprint board](docs/board.webp) · [See list view](docs/screenshots/list.webp)

### Write an issue people can act on

**10:40 AM** · Alex gets signed out in a second tab. The bug report template captures the steps to reproduce the problem, the expected behavior and the actual result.

<p align="center">
  <a href="https://backlogbear.com/demo-compose.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="site/demos/compose.jpg">
      <img src="docs/demos/compose.webp" width="580" alt="Alex uses the bug report template to enter steps, expected behavior, and the sign-in failure in a second tab.">
    </picture>
  </a>
</p>

The [issue editor](docs/screenshots/compose.webp) puts the description beside the planning fields. Start with a bug, story, feature or task template. Use headings, lists, checkboxes, quotes, links, inline code, code blocks and tables. Select **Create another** to keep entering issues.

### Check team capacity

**2:30 PM** · What if Alex is out tomorrow? With 48 points remaining and five people available at eight points each, Orbit is eight points over capacity. At ten points each, the team has two points to spare.

<p align="center">
  <a href="https://backlogbear.com/demo-insights.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="site/demos/insights.jpg">
      <img src="docs/demos/insights.webp" width="580" alt="The team marks Alex away and changes capacity from 8 to 10 points per person. The sprint goes from 8 points over capacity to 2 points spare.">
    </picture>
  </a>
</p>

Use **Insights → What if?** to test a teammate’s absence or change the capacity per person. Your assignments stay as they are. [Try the capacity slider](https://backlogbear.com/#demos) in the **Team capacity** example.

## Ask Backlog Bear

Choose **Balance the workload** to find owners for unassigned issues. Check the proposed assignments, apply them together or dismiss the proposal.

<p align="center">
  <a href="https://backlogbear.com/demo-agent.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="site/demos/agent.jpg">
      <img src="docs/demos/agent.webp" width="580" alt="Backlog Bear proposes assigning two issues to Lily and Maya. The reviewer checks both changes before applying them.">
    </picture>
  </a>
</p>

[Try the approval flow with sample issues](https://backlogbear.com/#ai) · [View the full AI workspace](docs/screenshots/agent.webp)

| Try asking | What happens |
| --- | --- |
| “Give me a sprint brief” | See completed work, remaining points, blocked issues and the next priority. |
| “Trace our biggest blockers” | Find upstream work that holds up other issues. |
| “Balance the workload” | Review proposed assignments based on remaining story points. |
| “Triage the backlog” | Get suggested owners and labels from similar issues in this project, with example issue IDs. |
| “Draft three tasks to test the new sign-in flow” | A configured language model can propose new issues for review. |

The first four requests run inside Backlog Bear. For open-ended requests, Backlog Bear sends the configured model your prompt, recent chat and a limited selection of project data you can access. Automatic context excludes comment bodies and attachments. The server validates proposed edits and checks the workspace revision before applying them. **You can inspect or dismiss every proposal.**

The quick start uses a small CPU model. Check its answers and test larger models against your own workload. To connect an existing OpenAI-compatible endpoint, use the standard Compose file and [model configuration guide](docs/self-hosting.md#model-configuration-and-data-flow).

## Models and keys

| How you run Backlog Bear | What powers the assistant |
| --- | --- |
| **Local AI quick start** · `compose.ai.yaml` | **Qwen2.5 1.5B Instruct** in 4-bit Q4_K_M format, served by llama.cpp. Downloaded once and kept on your machine. |
| **App only** · `compose.yaml` | No model by default. [Built-in actions](#ask-backlog-bear) still handle sprint briefs, blocker tracing, triage and workload balancing. |
| **Your own endpoint** · `compose.yaml` | A LiteLLM proxy or another OpenAI-compatible chat completions service with JSON output. Choose the model size, provider and hardware. |
| **Disconnected installation** · [offline guide](docs/hospital.md#choose-a-model) | Supply an approved local GGUF. The optional SmolLM2 **360M** example is a smoke test for installation. |

### Bring your own LiteLLM proxy

Use standard Compose for your own gateway. If you started the local AI preset, first run `docker compose -f compose.ai.yaml down` in the same directory. Keep the data volume. In your local `.env`, substitute the base URL and aliases from your [LiteLLM proxy](https://docs.litellm.ai/docs/proxy/user_keys).

```dotenv
BACKLOGBEAR_AI_URL=https://gateway.example.org/v1
BACKLOGBEAR_AI_MODEL=team-default
BACKLOGBEAR_AI_ALLOWED_MODELS=team-default,engineering
BACKLOGBEAR_AI_PERSONAL_KEYS=true
```

- **One workspace key** — Set `BACKLOGBEAR_AI_KEY` to a restricted [virtual key](https://docs.litellm.ai/docs/proxy/virtual_keys) in the server environment. Leave out `BACKLOGBEAR_AI_PERSONAL_KEYS` to disable personal keys.
- **Individual keys** — With the opt-in above, open **Ask Backlog Bear → Model** below the prompt. Choose an alias and select **Use my API key for this chat**. Check the destination shown. Backlog Bear passes the key to that gateway for model requests and clears it when you reset or close the chat.

Run `docker compose up --build -d --wait`. Try *“Draft three tests for our login flow.”* The operator controls the endpoint and model list. Review [data flow, HTTPS and logging](docs/self-hosting.md#litellm-and-compatible-gateways) before connecting a provider. Personal keys are disabled in isolated mode.

## Connect MCP

Give an assistant access to **one project** or build an integration without running a model. Ask *“Which issues are blocked this sprint, and what has to ship first?”*

1. In **Settings → Developer access**, create a **Read only** token. Choose a project and expiry. Save the token in a private file outside the checkout.
2. On the client machine, install **Node.js 24** and run `npm ci` in your Backlog Bear checkout.
3. Open **MCP setup**, copy the configuration, replace the two paths and restart your MCP client. [Full configuration and example](docs/developers.md#connect-an-mcp-client).

<p align="center">
  <a href="docs/screenshots/personal.webp"><img width="22%" src="docs/screenshots/personal.webp" alt="Choose a model and personal key in Ask Backlog Bear"></a>
  <a href="docs/screenshots/tokens.webp"><img width="40%" src="docs/screenshots/tokens.webp" alt="Create a scoped, expiring project token"></a>
  <a href="docs/screenshots/mcp.webp"><img width="33%" src="docs/screenshots/mcp.webp" alt="Copy the MCP client configuration"></a>
</p>

| Default access | Tools |
| --- | --- |
| Read | `get_project` · `get_sprint` · `search_issues` · `get_issue` |
| Opt-in writes | `create_issue` · `update_issue` · `add_comment` |

The stdio adapter also provides the `sprint_checkin` prompt. Writes require editor access, a write token and `BACKLOGBEAR_MCP_WRITE=true` in the MCP client. **A write token permits direct HTTP changes immediately.** Use a client approved to handle your data. The hardened, MFA-required and SSO profiles disable developer tokens.

<details>
<summary><strong>Try the included standup client with a read-only token</strong></summary>

From your checkout after `npm ci`, set your origin and token path. The [example](examples/standup.mjs) launches the MCP server, reads the active sprint and prints completed work, points and blocked issue keys.

```sh
export BACKLOGBEAR_URL=http://127.0.0.1:3000
export BACKLOGBEAR_TOKEN_FILE="$HOME/.config/backlogbear/standup.token"
node examples/standup.mjs
```

</details>

**Building an integration?** Fetch `GET /api/v1/openapi.json` on your instance, [call the HTTP tools](docs/developers.md#http-api) or [add a tool](docs/developers.md#add-a-tool). One catalog supplies the HTTP input schemas, OpenAPI and MCP.

## Performance

In a local workspace with **10,000 issues**, the median title edit took **79.36 ms** with compact Rust replies, down from **179.54 ms** on the previous Node.js server. Returning only the changed issue and activity updates cut the response from **5.8 MB to 3 KB** after decompression. Clients can still request the full workspace.

| Issues | Node.js full | Rust full | Rust compact | Compact speedup |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 4.68 ms | 4.34 ms | **3.27 ms** | 1.4× |
| 1,000 | 16.79 ms | 11.24 ms | **7.85 ms** | 2.1× |
| 5,000 | 88.22 ms | 67.78 ms | **28.32 ms** | 3.1× |
| 10,000 | 179.54 ms | 161.45 ms | **79.36 ms** | 2.3× |

Speedup compares the previous Node.js server with Rust using compact replies. The two full columns show the same edit with a full workspace response. [Explore the chart](https://backlogbear.com/#performance).

**How we measured** &nbsp; One client sent a title edit over local HTTP to a synthetic workspace in an unencrypted SQLite file. Each value is the median of 11 requests after 3 warmups, from sending `POST /api/action` through receiving the response body. JSON parsing and UI rendering are excluded. Full workspace reads varied across runs. These results don't predict AI latency or performance under concurrent load.

On the same Apple Silicon Mac, Node.js 24.4.1 ran natively and Rust 1.92.0 ran an x86-64 release build under Rosetta. To measure your own hardware, [install the build tools](#develop-locally), run `npm ci`, then `npm run benchmark`. The [benchmark script](scripts/benchmark.mjs) uses temporary databases. [See the recorded results](docs/benchmark.json), including reads, parsing time and exact byte counts.

## Workspace features

| Workflow | What you can do |
| --- | --- |
| **Organize** | Create projects with custom issue keys. Set type, priority, status, sprint, assignee, due date, story points, time estimate and labels. Clone an issue as an owner. |
| **Break work down** | Group stories, bugs and tasks under an epic. Add subtasks and checklists, link duplicates and trace dependencies. Backlog Bear checks for cycles. |
| **Collaborate** | Watch issues, mention teammates, edit comments and follow updates in Inbox. Attach a cover image and up to ten files per issue, each up to 4 MiB. |
| **Track effort** | Log time with notes, compare actual work with the original estimate and see who changed key fields in History. |
| **Plan a sprint** | Set dates and goals. Drag work between the backlog and future sprints. Send unfinished issues to the next sprint or return them to the backlog. |
| **Set up a workflow** | Configure 2–10 columns, work-in-progress warnings, transition rules, completion checks, components and up to 30 custom fields. |
| **Automate routine work** | On creation or a status change, use local rules to assign an owner, set priority, add a label or schedule a due date. |
| **Find and edit work** | Search across projects with a subset of JQL. Save personal filters, share team filters as an owner and preview changes to up to 100 issues at once. |
| **Ship a version** | Check scope, remaining work and blockers. Record release notes, mark a version released or reopen it. |
| **Review delivery** | Check sprint burndown and velocity, open issues by status, compare time estimates and run saved filters from Reports. |
| **Control access** | Set default and per-member project roles, restrict individual issues and review signed audit events. Subtasks respect their parent’s visibility. |

### Explore the workspace

**Settings** covers the whole workspace. Use **⋯** beside a project in the sidebar or page header for **Project settings**, **Edit project** and **Project access**. You can edit a different project's name or access while keeping your current board open.

<details>
<summary><strong>Project settings, workflows, search, releases, reports and planning views</strong></summary>

| Manage a project | Test a capacity change |
| :---: | :---: |
| [![Nova Mobile’s project menu opened from a different board](docs/screenshots/project-menu.webp)](docs/screenshots/project-menu.webp) | [![Insights showing work affected by an unavailable teammate](docs/screenshots/insights.webp)](docs/screenshots/insights.webp) |
| **Set workflow rules** | **Search and bulk edit** |
| [![Workflow settings with a five-stage board and a limit on Testing](docs/screenshots/workflow.webp)](docs/screenshots/workflow.webp) | [![Issue navigator with a project query and selectable rows](docs/screenshots/issues.webp)](docs/screenshots/issues.webp) |
| **Track a release** | **Review sprint progress** |
| [![Release scope with an epic, issue and subtask](docs/screenshots/releases.webp)](docs/screenshots/releases.webp) | [![Sprint report with burndown and scope totals](docs/screenshots/reports.webp)](docs/screenshots/reports.webp) |
| **Map deadlines** | **Plan on a calendar** |
| [![Timeline with each issue plotted against its deadline](docs/screenshots/timeline.webp)](docs/screenshots/timeline.webp) | [![Calendar view of issues by due date](docs/screenshots/calendar.webp)](docs/screenshots/calendar.webp) |

</details>

<details>
<summary><strong>See the backlog, issue details and mobile views</strong></summary>

[![Backlog planning with separate sprint and backlog lists](docs/screenshots/backlog.webp)](docs/screenshots/backlog.webp)

[![Issue details including attachments, checklist, related work and discussion](docs/screenshots/issue.webp)](docs/screenshots/issue.webp)

<p align="center">
  <img src="docs/screenshots/phone.webp" width="38%" alt="Sprint board on a phone">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile.webp" width="38%" alt="Mobile issue composer with rich-text controls">
</p>

</details>

**Keyboard shortcuts** &nbsp; <kbd>C</kbd> Create issue &nbsp; · &nbsp; <kbd>⌘ / Ctrl</kbd> + <kbd>K</kbd> Search &nbsp; · &nbsp; <kbd>⌘ / Ctrl</kbd> + <kbd>J</kbd> Ask Backlog Bear &nbsp; · &nbsp; <kbd>Esc</kbd> Close

## Moving from Jira

Start with the [feature comparison and migration guide](docs/jira.md). It covers Jira Cloud workflows, supported queries and what still needs a separate plan.

1. Create a test project and check who has access. Open **Issues → Import Jira CSV** as the owner.
2. Try the [four-issue sample](docs/jira-example.csv). Review the mappings, confirm access and import the batch.
3. Search for `source = DEMO-11` to verify the imported story, its epic, subtask and release.

[![Preview of Jira issue keys, parent relationships, assignee and status mappings before import](docs/screenshots/import.webp)](docs/screenshots/import.webp)

Imports accept up to 500 rows per batch. **Permissions, comments, attachments, sprint history and change history stay in Jira.** Check every issue can be shared with the destination project before importing real work. Keep your original export and test your queries against the [supported JQL subset](docs/jira.md#search-and-bulk-operations).

## Deployment options

| Your environment | Start here |
| --- | --- |
| Laptop or small server | [Quick start](#quick-start) with SQLite, local AI and persistent Docker volumes |
| Existing inference service | [Standard installation](docs/self-hosting.md) with a configurable endpoint, HTTPS, backups and upgrades |
| Private or disconnected network | [Hardened installation](docs/hospital.md) with PostgreSQL, local inference, TLS, MFA, encrypted content, signed audit history and age-encrypted backups |
| Hospital directory | [OpenID Connect](docs/identity.md) with group and MFA assurance checks, plus a Keycloak client template for brokering SAML or LDAP |
| Private Kubernetes cluster | [Kubernetes guide](docs/kubernetes.md) with restricted pods, network policies, preloaded images, persistent storage and scheduled backups |

> [!IMPORTANT]
> The quick start is for evaluation. For healthcare use, start with synthetic data and review the [HIPAA safeguards checklist](docs/hipaa.md) with your security and privacy teams. Self-hosting alone cannot establish compliance.

Backlog Bear runs one workspace per installation with a single application replica. Back up your database before upgrading. Test your expected workload and review the [upgrade notes](docs/jira.md#existing-installations) before rolling it out.

## Develop locally

Backlog Bear runs a [Rust HTTP server](backend/src/main.rs) with a React and TypeScript interface. The production container includes the server and compiled web assets. Node.js is used for UI development, tests and the separate MCP adapter.

For a source checkout, install **Rust 1.92 or newer**, **Node.js 24**, npm and a C compiler. On Debian or Ubuntu, install `build-essential pkg-config libssl-dev`. The Docker quick start includes the build tools.

The demo signs you in as the owner of three fictional projects. Keep it on loopback.

```sh
npm ci
npm run dev
```

Open the [local demo](http://127.0.0.1:5173). Vite forwards API requests to Rust. The sample database lives in `data/demo.sqlite`. Restart after editing Rust code.

For a separate production workspace at [port 3000](http://127.0.0.1:3000), run these commands from the repository root.

```sh
npm run build
./backend/target/release/backlogbear
```

`npm start` also launches the release server. Run `npm test` for the Rust and integration tests, or `npm run benchmark` to compare local synthetic workloads. Existing installations should follow the [Rust upgrade steps](docs/self-hosting.md#upgrading-to-the-rust-server) before switching.

Build the public website separately with `npm run site:build`. See [website development](CONTRIBUTING.md#public-website) for the preview and deployment steps.

[Developer guide](docs/developers.md) · [Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/tcamp4/backlogbear/issues/new) · [Checks](https://github.com/tcamp4/backlogbear/actions/workflows/checks.yml)

## License

Backlog Bear is open source under the [MIT License](LICENSE). All Backlog Bear features are in this repository. See the [third-party notices](public/third-party.txt), [artwork credits](docs/artwork.md) and [model details](docs/example-model.md) for the separately licensed components. Model weights are downloaded separately.
