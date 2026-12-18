<p align="center">
  <img src="docs/masthead.svg" width="100%" alt="Vira — Self-hosted issue tracking with a local AI agent">
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
  <a href="#inside-vira">Product tour</a> &nbsp;·&nbsp;
  <a href="#ask-vira">Local AI</a> &nbsp;·&nbsp;
  <a href="#deployment-options">Self-hosting</a> &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">Contribute</a> &nbsp;·&nbsp;
  <a href="LICENSE">MIT license</a>
</p>

[![Vira sprint board showing an active sprint, a four-column workflow and an illustrated sunset over a mountain lake](docs/board.webp)](docs/board.webp)

**Vira** is an open-source alternative to Jira for teams that want to run their own issue tracker and AI. Plan a sprint, trace a blocker through the backlog, or see how the plan changes when someone is out. Vira can suggest edits. You decide which ones reach the board.

## Quick start

You need **Git** and **Docker with Compose v2**. Run these three lines from a connected computer.

```sh
git clone https://github.com/tcamp4/vira.git
cd vira
docker compose -f compose.ai.yaml up --build -d --wait
```

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)** and create your workspace. The first person to register becomes the owner. Vira binds to loopback by default. Finish setup and [configure HTTPS](docs/self-hosting.md#deployment) before inviting your team.

On first launch, Docker builds Vira, downloads the [Qwen2.5 1.5B Instruct model](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) (1.12 GB), and verifies its SHA-256 checksum. The model runs on your CPU through llama.cpp. **No API key or GPU is required.** The first start can take a few minutes.

1. Open **Settings → Edit project** and name your first project.
2. Choose **Create issue → Templates → Bug report**, write the steps, and save.
3. Open **Ask Vira** and try *“Suggest two test cases for the bug I just filed.”* For a proposed assignment plan, choose **Balance the workload**.

<details>
<summary><strong>Run without a language model, stop, restart, or troubleshoot</strong></summary>

From the cloned directory, start just the app and SQLite with the following command. Sprint briefs, dependency tracing, workload balancing and backlog triage still work.

```sh
docker compose up --build -d --wait
```

For the local AI setup, inspect startup, stop both services, or bring them back with these commands.

```sh
docker compose -f compose.ai.yaml ps -a
docker compose -f compose.ai.yaml logs --tail 80 weights model vira
docker compose -f compose.ai.yaml down
docker compose -f compose.ai.yaml up -d --wait
```

The download container exits successfully once the weights are ready. Docker volumes keep the workspace and model across restarts. Avoid `down -v` unless you intend to erase them. When switching presets, run the matching `down` first and keep the same project directory to reuse your workspace.

If port 3000 is busy, set `VIRA_PORT=3100` in a local `.env` file before starting and open [port 3100](http://127.0.0.1:3100). For a remote machine, forward the default port with `ssh -L 3000:127.0.0.1:3000 you@your-host` and open the local URL.

</details>

## Inside Vira

### Write an issue people can act on

Go from a rough note to a reproducible bug report. The editor puts the description and planning fields side by side. Pick a template for a bug, story, feature or task, then use headings, lists, checkboxes, quotes, links, inline code, code blocks and tables. **Create another** keeps you in the flow during backlog entry.

[![The Vira issue editor with formatted reproduction steps, expected behavior and scheduling details](docs/screenshots/compose.webp)](docs/screenshots/compose.webp)

| Workflow | What you can do |
| --- | --- |
| **Organize** | Create projects with custom issue keys. Set type, priority, status, sprint, assignee, due date, story points, time estimate and labels. Clone an issue as an owner. |
| **Break work down** | Turn a parent issue into independently tracked subtasks, add checklists, link related and duplicate issues, and see what blocks what. Vira rejects dependency cycles. |
| **Collaborate** | Watch an issue, mention teammates, edit comments, attach a PNG, JPEG or WebP preview, follow updates in Inbox and share a direct issue link. |
| **Track effort** | Log time with notes, compare actual work with the original estimate and see who changed key fields in History. |
| **Plan a sprint** | Move work between backlog and sprint, drag cards across four stages, set sprint dates, carry unfinished work forward and revisit closed sprints. |
| **Find work** | Search across accessible projects, open My issues, filter by person, priority, type, label or blockers, and sort by due date, priority or last update. |
| **Control access** | Set default and per-member project roles, restrict individual issues and review signed audit events. Subtasks respect their parent’s visibility. |

### See the sprint from every angle

| Review an AI proposal | Test a capacity change |
| :---: | :---: |
| [![Vira proposing two assignments with an explicit approval button](docs/screenshots/agent.webp)](docs/screenshots/agent.webp) | [![Insights showing work affected by an unavailable teammate](docs/screenshots/insights.webp)](docs/screenshots/insights.webp) |
| **Map deadlines** | **Plan on a calendar** |
| [![Timeline with each issue plotted against its deadline](docs/screenshots/timeline.webp)](docs/screenshots/timeline.webp) | [![Calendar view of issues by due date](docs/screenshots/calendar.webp)](docs/screenshots/calendar.webp) |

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

**Keyboard shortcuts** &nbsp; <kbd>C</kbd> Create issue &nbsp; · &nbsp; <kbd>⌘ / Ctrl</kbd> + <kbd>K</kbd> Search &nbsp; · &nbsp; <kbd>⌘ / Ctrl</kbd> + <kbd>J</kbd> Ask Vira &nbsp; · &nbsp; <kbd>Esc</kbd> Close

## Ask Vira

| Try asking | What happens |
| --- | --- |
| “Give me a sprint brief” | See completed work, remaining points, blocked issues and the next priority. |
| “Trace our biggest blockers” | Find upstream work that holds up other issues. |
| “Balance the workload” | Review proposed assignments based on remaining story points. |
| “Triage the backlog” | Get suggested owners and labels from similar issues in this project, with example issue IDs. |
| “Draft three tasks to test the new sign-in flow” | A configured language model can propose new issues for review. |

The first four requests run inside Vira. For open-ended requests, Vira sends the configured model your prompt, recent chat and a limited selection of project data you can access. Automatic context excludes comment bodies and attachments. The server validates proposed edits and checks the workspace revision before applying them. **You can inspect or dismiss every proposal.**

The quick start uses a small CPU model. Check its answers and test larger models against your own workload. To connect an existing OpenAI-compatible endpoint, use the standard Compose file and [model configuration guide](docs/self-hosting.md#model-configuration-and-data-flow).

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

Vira runs one workspace per installation with a single application replica. Its workflow is **To do → In progress → In review → Done**. Load-test your expected workload before rolling it out. Jira import is currently unavailable.

## Develop locally

Use **Node.js 24** and npm. The demo opens a fictional workspace with three projects. It automatically signs in as an owner, so keep it on loopback.

```sh
npm ci
npm run dev
```

Open the [local demo](http://127.0.0.1:5173). The sample database lives in `data/demo.sqlite`. Run `npm test` for the test suite and `npm run build` for type checking and the production build. To run without Docker, use `npm start` after building. It serves a separate workspace at [port 3000](http://127.0.0.1:3000).

[Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/tcamp4/vira/issues/new) · [Checks](https://github.com/tcamp4/vira/actions/workflows/checks.yml)

## License

Vira is open source under the [MIT License](LICENSE). All Vira features are in this repository. See the [third-party notices](public/third-party.txt), [artwork credits](docs/artwork.md) and [model details](docs/example-model.md) for the separately licensed components. Model weights are downloaded separately.
