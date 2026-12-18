# Moving a Jira team to Backlog Bear

**Scope of this comparison** — Backlog Bear 0.4 and Atlassian's Jira Cloud software features, reviewed December 2026. Availability varies by Jira plan and project type. Backlog Bear is independently developed. This comparison covers workflows and data portability. It does not imply Atlassian API, app or migration compatibility.

A single team can test planning, ranking, assignment, releases, local automation and reporting with a small export today. Teams that depend on complete history, cross-team portfolio planning, existing Jira apps, service management or high availability should test those requirements separately before switching.

## One board, two ways to plan

Jira [team-managed spaces can enable or disable sprints](https://support.atlassian.com/jira-software-cloud/docs/enable-sprints/). Company-managed spaces can use [multiple boards based on saved filters](https://support.atlassian.com/jira-software-cloud/docs/create-a-board-based-on-filters/) with [a board switcher](https://support.atlassian.com/jira-software-cloud/docs/switch-between-projects-and-boards/).

Backlog Bear has one **Board** per project. Owners choose the default in **⋯ → Project settings → Workflow** beside the project name. A person can use the mode dropdown on Board without changing the default or moving an issue.

| Mode | Work shown | New work starts in |
| --- | --- | --- |
| Sprint | The active sprint only | The active sprint |
| Kanban | The active sprint and unscheduled backlog | The backlog |

Both modes support Columns, List and Calendar. Future sprints live in Backlog. Closed sprints remain available in sprint history and reports. **Timeline**, **Insights** and **Sprint brief** use the active sprint. Selecting Kanban leaves sprint planning available.

## Migration rehearsal

1. Use an isolated test workspace. Make a project with the right access settings before importing anything. Set the project default to **No access** and grant only the people who should see the import. Use fictional work first.
2. Download the [four-row sample](jira-example.csv) or follow Atlassian's [CSV export instructions](https://support.atlassian.com/jira/kb/how-to-export-issues-from-jira-cloud-in-csv-format/). Export one project per file. Include **Issue key** and **Summary**, plus **Issue id**, **Parent key** or **Parent** where applicable. Include the source security level when available. Preserve the original export separately.
3. In the target project, open **⋯ → Project settings** beside its name. Create any extra statuses and matching custom fields. Check required fields, transition rules and automations first. They run during import. A sequential workflow accepts new work only in To do.
4. Open **Issues → Import Jira CSV**. Select a UTF-8 file with comma or semicolon delimiters. Use at most 500 rows and 5 MiB per file. Mapped values must fit the 512 KiB request body. Split long descriptions into smaller batches of rows.
5. Match unknown statuses and assignees, then review the warnings. Resolve missing parents, duplicates and invalid rows before continuing. An explicit nonempty security level stops the import. **An export can omit this column.** Independently verify every issue may be shared with every member of the destination project. Keep restricted work in a separately scoped destination.
6. Confirm the mapping and import. The server commits a batch in one transaction. If a row fails, the whole batch stays unapplied. Import parents in the same batch as their children or import the parents first and refer to them by original key.
7. The sample maps Sub-task to Task and Highest to Urgent. It produces one epic, a story with one child task, and one completed bug. Search for `source = DEMO-11` and open the story. Check parent links, description, labels, release and estimate. Verify access from a second test account. Move the chosen items into a sprint using Backlog or Bulk edit.

**Before cutover**, rehearse with a representative approved export, check counts and fields by project, sample the longest descriptions and verify access with real roles. Retain an independently protected source backup. Freeze writes during the final transfer. Use a fresh destination for the final run. There is no automatic synchronization or undo after a successful import.

### Mapping and omissions

| Jira export | Backlog Bear behavior |
| --- | --- |
| Issue key or Work item key | Gets a new Backlog Bear key. Keeps a searchable source key, unique in this destination project. Duplicate imports are refused. |
| Parent key, Parent or Epic Link | Resolves an original key, or an ID present in the same file. Supports epic → issue → subtask. A subtask becomes a Task with a parent. |
| Summary, Description, Issue Type | Plain text with quoted newlines preserved. Up to 200 and 12,000 characters respectively. Unknown types become Task with a warning. |
| Status, Priority, Assignee | Maps common names and priorities. Pick a valid member or Unassigned when a name or ID cannot be matched. The importer is the Backlog Bear reporter. |
| Labels, Component/s, Fix Version/s | Up to five labels, 24 characters each. Repeated columns supported. The first component and fix version are kept and created if absent. |
| Due Date, Original Estimate, Story Points | ISO dates or English dates like `3/Apr/26`. Estimates are seconds rounded up to minutes. Points must be integers from 0 to 100. |
| Custom field (Name) or custom.Name | Matches configured fields by name. Check field types and select options before import. |
| Comments, historical work logs, original timestamps, issue links, permissions, files, sprints and change history | Excluded. The importer never downloads external URLs. Keep a source archive and reconcile these separately. |

CSV exports are owner-only, include the selected or matched rows, and are recorded in the audit log. Treat the result as a plaintext report. Cells that look like spreadsheet formulas receive a leading apostrophe. Use a text import mode in spreadsheets. A CSV cannot restore a deployment. See [backups and recovery](self-hosting.md).

## Search and bulk operations

Open **Issues**. Run these queries against your visible workspace. Replace project keys, labels, version and field names with yours.

```text
project = ORB AND sprint IN openSprints() AND assignee IS EMPTY
assignee = currentUser() AND status != Done ORDER BY priority DESC, due ASC
project = ORB AND (type = Bug OR labels = QA) AND updated >= -7d
due < startOfDay() AND statusCategory != Done
text ~ "sign in" AND NOT blocked = true
"custom.Environment" = Production AND fixVersion = "1.1"
source IS NOT EMPTY ORDER BY key
```

Backlog Bear evaluates a subset of JQL locally against the workspace the server authorized. Use **Syntax** for the supported fields. Dates are UTC days. The text operator performs a case-insensitive substring match. Time spent is minutes. Negative comparisons exclude empty fields. The watcher field exposes only your own watch state. Query history operators such as `WAS` and `CHANGED`, plugin functions, and Jira's full-text analyzer are unavailable.

Save a query privately or, as an owner, share its text with a project. Members rerun it with their own visibility. Add a project clause to scope cross-project results. Do not put sensitive information in the name or text of a shared query. Reuse a saved filter on the board under **Filter**, or see its first ten matches under **Reports**.

Select up to 100 editable results. **Bulk edit → Review changes** previews the selection. The server checks access, workflow and workspace revision. A single failed change rejects the batch. Sprint, release and component edits require a single project. Changes to the same field within the same batch are applied in order.

## Capability comparison

Each row links to the relevant Atlassian guide. The right column identifies work to check before retiring Jira.

| Area | Available in Backlog Bear 0.4 | Differences to evaluate |
| --- | --- | --- |
| [Board columns](https://support.atlassian.com/jira-software-cloud/docs/configure-columns/) and [transitions](https://support.atlassian.com/jira-software-cloud/docs/available-workflow-rules-in-team-managed-projects/) | Two to ten stages, reorderable middle columns, WIP warnings before board filters, sequential progress, optional blockers, child and checklist gates on Done | One status per column. To do and Done are fixed. No separate workflow schemes by issue type, custom transition graph, transition screens or swimlanes. |
| [Ranking](https://support.atlassian.com/jira-software-cloud/docs/rank-an-issue/) and [sprints](https://support.atlassian.com/jira-software-cloud/docs/plan-a-sprint/) | Drag in Columns, List and Backlog. Use the grip on a phone or Alt + arrow keys on a keyboard. Drop on a List stage to change status. Plan future sprints and choose where unfinished work goes. | One active sprint. Ranks are shared. Reordering a sorted list returns it to manual order. Closed sprint issue fields are read-only. |
| [Types](https://support.atlassian.com/jira-cloud-administration/docs/what-are-issue-types/) and [custom fields](https://support.atlassian.com/jira-cloud-administration/docs/create-a-custom-field/) | Epics, stories, features, bugs, tasks, child issues and links. Up to 30 project fields including required text, number, date and single choice. | Fixed hierarchy. Choose a parent at creation. No custom work types, screen schemes or global field contexts. |
| [Files](https://support.atlassian.com/jira-software-cloud/docs/add-an-attachment-to-an-issue/) and collaboration | Rich text, mentions, watchers, Inbox, work logs, cover image and ten supporting files per issue up to 4 MiB each. | PDF, UTF-8 TXT or LOG, JPEG, WebP and PNG only. No outbound mail, dedicated malware scanner or document co-editing. |
| [Search](https://support.atlassian.com/jira-software-cloud/docs/jql-operators/), [filters](https://support.atlassian.com/jira-software-cloud/docs/save-your-search-as-a-filter/) and [bulk changes](https://support.atlassian.com/jira-software-cloud/docs/edit-multiple-issues/) | Grouped predicates, a subset of functions, sorting, private and shared queries, and reviewed bulk updates. | No subscription mail, history queries or bulk deletion. Test existing JQL before switching. |
| [Components](https://support.atlassian.com/jira-software-cloud/docs/what-are-jira-components/) and [versions](https://support.atlassian.com/jira-software-cloud/docs/use-the-release-page-to-check-the-progress-of-a-version/) | Track release dates, notes, open blockers and progress. Release or reopen a version. | One component and fix version per issue. No component lead routing, affected versions or deployment verification. |
| [Automation](https://support.atlassian.com/cloud-automation/docs/create-and-edit-jira-automation-rules/) | Local creation and transition triggers with type and destination conditions. Assign, label, set priority or set a due date. History records rule names. | Rules run once in order. No schedules, external web requests, branching or user scripts. |
| [Burndown](https://support.atlassian.com/jira-software-cloud/docs/what-is-the-sprint-burndown-report/), [velocity](https://support.atlassian.com/jira-software-cloud/docs/view-and-understand-the-velocity-chart/) and [dashboards](https://support.atlassian.com/jira-software-cloud/docs/add-and-customize-gadgets/) | Visible issue history, point totals, recorded sprint scope, last eight closed sprints, status drill-down, time totals, saved filter results and an absence simulator. | Tracking begins with recorded observations. Deleted issues disappear. No historical reconstruction from Jira, configurable gadget layouts, control chart or cumulative flow chart. |
| [Plans](https://support.atlassian.com/jira-software-cloud/docs/what-is-advanced-roadmaps/) and [development data](https://support.atlassian.com/jira-cloud-administration/docs/what-development-data-can-i-view-in-jira-software/) | Per-project timeline, calendar, dependencies, blocker tracing, cross-project search and direct issue links. | No portfolio scheduling, repository event ingestion, build status or Marketplace app compatibility. |
| [Permissions](https://support.atlassian.com/jira-cloud-administration/docs/what-are-permission-schemes-in-jira/) and operations | Owner and project roles, issue restrictions, inherited visibility, local AI, optional MFA, SSO and signed audit history. | One workspace and one application replica. No Jira permission scheme import or distributed cluster. Test scale, identity controls and backups independently. |
| [Service management](https://support.atlassian.com/jira-service-management-cloud/docs/what-is-jira-service-management/) | Teams can track internal work with custom stages and fields. | Jira Service Management is a separate product. A customer portal, service queues, SLAs, asset management and on-call rotations are outside this release. |

## Existing installations

Back up the database and deployment configuration first. New fields live in the workspace document. Older workspaces initially use their existing four columns and Sprint mode. The first edit starts recording a baseline for existing active sprints. Archived sprints without observations have no measured commitment. Keep the application and its data together when rolling back. Older builds cannot interpret custom statuses, nested work and file references reliably.

For sensitive deployments use the [hospital deployment guide](hospital.md) and [safeguards checklist](hipaa.md). Test imports and downloads with synthetic data, including revoked access and a failed upload. Files are submitted individually after issue creation. A failed file leaves the issue and already accepted files intact.
