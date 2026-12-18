# RPCs and agent tools

Every RPC lives in `shared/contracts.ts`, and its handler in `index.server.ts`. Agent tools are tuples in
`server/mcp.mjs`: `[name, description, rpc, properties, required]`. `tests/docs.test.ts` fails when an RPC or a tool
is missing from AGENTS.md or docs/, so add a line here when you add one.

## How tools reach an agent

- **Native (Paseo 0.15+).** `server/native-tools.ts` turns the tuples into `AgentToolDefinition`s on
  `request.tools`. Claude sees them as `mcp__paseo__follow_<name>` and Codex as `paseo.follow_<name>`. Every provider
  gets them, not only Claude and Codex: Paseo serves plugin tools through its agent MCP to any provider that takes MCP
  servers (OpenCode, Pi, Copilot, Cursor, any ACP agent). `FOLLOW_UP_TOOL_PROVIDERS` narrows it for the isolated
  harness only (an-agent-on-any-provider-gets-follow-up).
  - Each call runs the RPC handler in-process through the `handlers` map, as the caller (`context.agent.id`).
  - `live()` re-checks the caller's role on every call.
  - Details: [native-agent-tools.md](native-agent-tools.md).
- **Stdio bridge (Paseo 0.14, or when the host serves no plugin tools).** `server/session-mcp.ts` adds a per-launch
  MCP server that runs `plugin-data/follow-up/mcp.mjs`. It connects to the daemon as `PASEO_AGENT_ID` and calls
  the same RPCs. The same file is a CLI: `node "$FOLLOW_UP_CLI" list` or `call <tool> '<json>' [--compact]`.
  `list` names every tool (the reference); `call` runs only what this shell's session may, and refuses the rest by
  role: an action names what the shell lacks (a Paseo agent id, the root agent, a running Follow-up), never "Unknown tool".
  - There is never a global MCP registration. `server/mcp-registrations.ts` removes the old user-scope one, with a
    `.follow-up-unregister.bak`.
  - `server/agent-mcp.ts` builds the stdio definition.
- **Which tools a session gets** is one table, `ROLE_TOOLS` in `server/mcp.mjs` (agent-tools-by-role, invariant 139).
  `toolList()` is what a role lists, `callableTools()` what it may call (its list plus the actions its role may run
  by name), and `availableTools()` in `server/native-tools.ts` re-checks it on every native call. A native session
  lists everything a root agent's role could list for its lifetime (`attachableTools`: the main agent's, a
  contributor's and an untracked agent's lists together, about 22 tools), since the list is fixed at session open.
  A root contributor's session gets `needs_you` too while the inbox is on, so being made main needs no new session;
  what each role can call is recorded for the turn-end checks ([hooks.md](hooks.md#a-check-asks-only-for-tools-the-session-has)).
  The ~100 actions are not listed: [the action lookup](#the-action-lookup-find_action-run_action) reaches them.

| Session | Lists | May also run (through `run_action`) |
| --- | --- | --- |
| Tracked main agent | Core tools (below), `needs_you` while the inbox is on, `make_main_agent`, `find_action`, `run_action`. About 5.8k tokens of schema. | Every action. |
| Contributor (another root agent of a tracked workspace) | `workspace_status`, `workspace_now`, `register_pr`, `sync_workspace`, `show_card`, `link_item`, `unlink_item`, `note_question`, `context_reply`, `wait_for_checks`, `make_main_agent` (its claim rules apply), `find_action`, `run_action`. | `report_issue`, `request_secrets`. |
| Recovery agent | Core tools except `declare_done`, `sync_workspace`, the question tools, `show_card`, `link_item`, `unlink_item`, `note_question`, `context_reply` and `wait_for_checks`. | Nothing. |
| Untracked root agent | `wait_for_checks` (it names where else to wait), `make_main_agent`, `find_action`, `run_action`, and `needs_you` while the inbox is on. | Every action. |
| Assistant | The untracked root agent's list and the Assistant tools. | Every action. |
| Linked agent (not a root agent; its first prompt named an open task: [workspaces.md](workspaces.md#tasks-obligations), Hand-offs link their task) | `register_pr` and `update_obligation`, natively only (`ROLE_TOOLS.linked`). A session opens with them when a link can apply (`linkPossible`: its workspace has open tasks or its parent owns one); each call needs the link (`Live.linked`). update_obligation takes only its task's id and keeps the task's recorded owner; register_pr registers in that task's workspace with the agent as the PR's owner. | Nothing. |
| Other subagents | None (Wait still applies: [wait.md](wait.md)). |
| Any interactive Claude session | `wait_prepare_job`, `wait_for_job`, `wait_get_job` while Wait is on. |

- **Recognising tool calls in chat.** `shared/chat.ts` recognises Follow-up's tool calls in every spelling (native,
  bridge, CLI). `client/chat.tsx` renders them as compact rows.
- **Read-only and destructive tools.** `readOnlyTools` and `destructiveTools` in `server/mcp.mjs` mark tools
  read-only or destructive. `merge` is the only destructive one.

## Core tools (the workspace's own bookkeeping)

No core tool answers ok without acting (invariant 111). A write in a workspace Paseo still has archived is refused
with why and what to call (`archivedAskError`, `shared/reopen.ts`); one Paseo shows live again is reopened first. Other
paths that change nothing say so too: tracking off or opted out ("Tracking is inactive"), not the main agent (the access
error), the inbox off (`needs_you` errors), a dismissed ask restated (`needs_you`'s `note`).

An invalid call of any tool is refused with what was wrong and one valid call to copy (invariant 256): `teach` in
`server/mcp.mjs`, through `checkArgs` on every path (native, bridge, CLI, `run_action`) and on the worker's own argument
rules (`needs_you`). The examples are `TOOL_EXAMPLES` in `shared/agent-text.mjs`, else built from the input schema.

| Tool | RPC | Use |
| --- | --- | --- |
| `workspace_status` | `follow.agent-status` | The workspace's goal, PRs, tasks and work queue. `detail=full` adds evidence. Finished items (merged or closed PRs, done or waived tasks, settled questions, batches and PR actions) are a count plus the newest few in both details (`history`); `history=<kind>` with `offset`/`limit` pages one kind; `detail=full live=<kind>` pages live evidence when budget pressure compacts it (see [Bounded answers](#bounded-answers)). Includes the PR workflow, `nextMessage` (recipient, tasks, exact text, reason, eta: Preview's agent form), `heldTasks` and `githubWait` (while GitHub's budget is low, when Follow-up checks this workspace's PRs again; null otherwise). `coordination` (when there are open tasks or hot files): the band, the lanes and the hot files (docs/workspaces.md, Lanes and hot files). |
| `workspace_now` | `follow.workspace-now` | read. Every agent in the caller's workspace, main agent first: what it is working on toward the goal (`work`: text, source, the agent's own done/next and its place, "2 of 4") and its state (working, a permission, an ask, compacting, a background job, CI, idle), the same line the panel and Home draw (`nowOf`, [shared/now.ts](../shared/now.ts)). Built from the record and the inbox rows the worker holds; no daemon read, nothing woken. |
| `sync_workspace` | `follow.sync` | Confirms the sidebar matches the work. The Stop hook asks for it after code-changing turns. Its reply names the caller's due tasks (`due`, invariant 246), so the turn ends with no Stop reminder. Optional `milestone {now, done?, next?}`: what the agent is working on toward the goal, in a few words, with the milestones before and after it (each ≤80 chars, ≤8 per list). Stored per agent on the workspace record (`milestones`); omitted keeps the last one, null clears it; cleared at Done and when the agent leaves. The panel and Home show it as the agent's line (`workspace_now`). |
| `enroll_workspace` | `follow.enroll` | Refines the goal of a workspace the developer activated. |
| `register_pr` | `follow.register-pr` | Registers a submitted PR (or GitLab merge request) and its stack and parent: its `url`, or `repo` and `number`; the reply names it (`registered`). `state` (`open`, `merged`, `closed`) records whether it is still open where Follow-up can't read the PR (a Forgejo or Gitea host, a read that never completed); a complete read of the PR always wins ([one state](#bounded-answers)). `agentMerges: true` marks a PR the agent merges itself: Follow-up never asks the developer to review or merge it. In a No review repository every PR counts as `agentMerges` unless the agent sets it false ([review mode](prs.md#review-mode)). |
| `exclude_stack` | `follow.exclude-stack` | Removes a wrongly registered stack, with an audit (`server/exclusions.ts`). |
| `update_obligation` | `follow.obligation` | Creates or updates a task (an obligation), with an optional trigger and communication receipt; a call that sets either gets that field's rules in its reply's `note` (`fieldNotes`, invariant 208). `status: working` records the caller as the task's agent, or `workingAgentId` (another agent Paseo knows). `ask`, with `blocked`, is the question the developer must answer; only then does the task ask them. `question: "Q<n>"`, with `blocked`, points at a question already asked with `ask_question` instead: no second card (`one-decision-one-card`), and the reply's `note` says when the task is already asked or answered as a question; the card a task makes itself is never named (the turn's `needs_you` folds into it on the server). `need` (`decision` or `action`), with `blocked` and `ask`, says whether the developer decides or does something and reports back; an action's card has Done (`one-ask-one-item`). Without `id`, a title close to an open task's is refused with that task's id (`a-new-task-is-checked-once`); `new: true` adds it anyway, and the caller's own exact title updates its task. `touches`: the paths or globs the task edits (coordination's lanes and hot files; `[]` clears). |
| `acknowledge_batch` | `follow.acknowledge` | Records a repair batch's result: completed or blocked; blocked with `humanOnly` when only a person can move it (a PR item for the developer, not an agent failure); `in_progress` when the agent or its subagent is already on it; `waitingOn` names the part only a person (never an agent or a report) can move, with any outcome (a person item until its task is gone; later messages tell the agent to leave it); `""` takes it back, also as a restated `in_progress` answer on a batch already settled in progress. |
| `ask_question`, `record_answer`, `withdraw_question` | `follow.ask-question`, `follow.record-answer`, `follow.withdraw-question` | Questions for the developer (`server/questions.ts`). `record_answer` with id `"card"`: the developer's chat message answered the agent's own open card (`Inbox.recordReply`, invariant 280), which reads "You replied"; a card about a stored question takes that question's id instead. |
| `show_card` | `follow.show` | Shows the developer something in the workspace view: a card of typed blocks, replaced by id, removed with `remove: true`, read back with the id alone ([cards.md](cards.md)). Main agents and contributors. Replaced `set_spec` (2.6): a spec is the card with id `spec`. The view reads `follow.cards`, `follow.card-media` and `follow.card-act`. |
| `link_item`, `unlink_item` | `follow.link-item`, `follow.unlink-item` | Links what the work is about (a Linear key is confirmed with Linear first; a PR is refused), or removes one for good ([linked-items.md](linked-items.md)). Main and contributors. |
| `needs_you` | `follow.needs-you` | The end-of-turn brief: what the developer must do next. In a tracked workspace its reply names the caller's due tasks not yet named (`due`, invariant 246). From a workspace Follow-up read as archived it reopens the workspace when Paseo shows it live, else the ask still reaches Needs you and the reply's `note` says the workspace is archived (invariant 111). |
| `declare_done` | `follow.done` | Declares the goal fulfilled and returns any blockers. |
| `wait_for_checks` | `follow.wait-for-checks` | Waits for a PR's checks without polling: answers at once from the caller's own workspace read, then sends one message after the turn when the checks on the current head finish (or it merges, closes or conflicts). Every root agent (main, contributors, untracked); not recovery. PRs Follow-up can't see get the way on (Paseo's `subscribe_change_request` on 0.17+) ([wait-for-checks.md](wait-for-checks.md)). |
| `note_question` | `follow.note-question` | Records the developer's question typed in this agent's chat on Your questions (`via: "chat"`), the developer's words; returns `{ requestId, already, next }` (`next`: send `context_reply` with just the answer before the turn ends). Main agents and contributors of a tracked workspace ([needs-you.md](needs-you.md#your-questions)). |
| `context_reply` | `follow.context-reply` | Answers the developer's question (Your questions, More context) with the `requestId` the ask carried; only the agent it was asked of may answer ([needs-you.md](needs-you.md#your-questions)). Main agents and contributors get it (`/ask` can ask a contributor); recovery sessions don't. |

## The action lookup (find_action, run_action)

Until 2.6.0-beta.3 every root agent listed all of the action tools below: 117 tools, about 22k tokens of schema for a
main agent, loaded every turn on Codex and ACP agents (Claude Code defers them, so it paid for the names). Now a role
lists what it uses every turn and reaches the rest through two tools:

| Tool | RPC | Use |
| --- | --- | --- |
| `find_action` | none (answered in `server/mcp.mjs`, `findActions`) | read. `query`: a few words, the best six actions with their input schemas; `names`: those actions' schemas; no arguments: every action the caller may run, a line each. |
| `run_action` | `follow.agent-act` | `{ action, args }`: runs that action exactly as its own tool would (`runTool`): its input is checked against its schema first, then it goes through `follow.agent-act` with the same plan/confirm step, `agent:<id>` audit and per-call role check. Errors name the action and say how to find it (`resolveAction`). |

The bridge and the CLI still call an action by its own name (`node "$FOLLOW_UP_CLI" call list_prs '{}'`), and
`list` prints every tool. Action names in Follow-up's text stay bare (`TOOL_NAMES` in `server/agent-hook.mjs` holds only
names a session can list), and `tests/tool-budget.test.ts` scans each role's session text: every tool it names is one
that role lists, or an action it can run through `run_action`.

## Action tools (agent parity)

All of these go through `follow.agent-act`. The handlers are in `AgentActions` (`server/agent-actions.ts`,
`AGENT_TOOLS`), or in `RPC_TOOLS` (`server/agent-parity.ts`) for tools that mirror one developer RPC. Planned tools
return a dry run and run only with `confirm: true` and the plan id. Both stay small (invariant 264,
`shared/plan-change.ts`): the dry run shows only the rows its change touches as they are now, and the confirm each
changed value before → after, never the whole config. `PARITY` maps every client RPC to its tools.

**Who acted** (`shared/actor.ts`): an agent tool runs the same handler as the developer's click, but it is never the
developer's action. `AgentActions.runRpc` hands every RPC the acting agent (id and title) through the worker's RPC
bridge (`context.actor`); a call without one came from the app. Handlers read `actorOf(context)` and record it: the
inbox ledger (`by: "agent:<id>"`, never `"developer"`), a brief's `answeredBy`/`answeredByTitle`, a question's answer
(`by: "agent"`, `agentId`), the spec link (`source: "agent"`), linked items (`by`), and `inbox_act` notes each row it
touched. A card answer an agent sends carries "Answered by <agent> (agent <id>) for the developer." so the receiving
agent, its chat card ("<agent>'s answer"), the Chat section ("Answer from <agent>") and the classifier never read it as
the developer's; it never clears a Needs-you flag and never passes the Assistant's new-workspace gate. Invariant
`only-developer-acts-as-developer` (`actorViolations`, `tests/agent-actor.test.ts`).

| Tool | Mirrors | Kind |
| --- | --- | --- |
| `list_prs` | `follow.list`, `follow.get` | read |
| `workspace_cards`, `card_action` | `follow.cards`, `follow.card-act` | read / planned: what agents show in a workspace's view, and its ⋯ menu ([cards.md](cards.md)) |
| `add_reviewers` | `follow.request-reviewers` | planned |
| `merge`, `enable_merge_when_ready`, `disable_merge_when_ready` | `follow.prepare-pr-action`, `follow.confirm-pr-action` | planned |
| `send_repairs` | `follow.send` | write |
| `add_repair` | `follow.control` (`repairCheck`) | write. Add to repairs beside a failing optional check in the new view's PR reader and the Pull requests pane (invariant 222). |
| `rerun_checks` | `follow.rerun-checks` | planned. Rerun failed checks on tracked PRs by key (a GitLab MR retries its head pipeline), the PR sheet's and Needs you's button (invariant 476); `pr_batch` `rerun_checks` is the Pull requests page's. |
| `set_auto_send`, `clear_hold`, `retry_batch` | `follow.control` | write. `set_auto_send` with `task` is the task sheet's Auto-send switch (`taskAuto`); `retry_batch` with `task` is a capped task's Retry (`retryTask`). |
| `snooze_workspace` | `follow.control` (`snooze`) | planned; Later and Bring back now on a workspace-only Needs-you row |
| `make_main_agent` | `follow.control` (`mainAgentId`) | planned; claim rules in `checkMainClaim` |
| `track` | `follow.activate` (`engine.activate`): follow a workspace again after an opt-out | write |
| `refresh` | `follow.refresh` | write (cheap) |
| `run_recovery` | `follow.recover` | planned |
| `workspace_about` | `follow.workspace-about` | read (writes a Summary when none is cached) |
| `features`, `set_feature` | `follow.features`, `follow.set-feature` (the big features' one switch each: [settings.md](settings.md#feature-switches)) | read / planned |
| `agent_settings`, `set_agent_setting`, `set_wait_for_jobs`, `set_outside_runs` | `follow.agent-settings`, `follow.set-agent-setting`, `follow.set-wait`, `follow.set-outside-runs`, `follow.set-outside-runs` | read / planned |
| `display_settings`, `set_display` | the host's `settings.display` document, Home's order (`home_sort`; alone it sets the sidebar's too) and the sidebar view's (`sidebar_sort`), how its list is arranged (`home_view`: grouping, title, show, filters), Home's right pane width (`home_detail_fraction`), Catch up's queue rail width (`catch_up_rail_fraction`), the search-from-anywhere key (`search_shortcut`) and one sidebar row instead of four (`enable_one_sidebar_row`) among it | read / planned |
| `question_settings`, `set_question_mode` | the host's `settings.questions` document: what agents do while a question you were asked is open (`stop`, `work-around`, `keep-building`; Settings → Agents → With your agents, setup's Choose page). The write is planned (dry run, then `confirm` with the `planId`); 2.9, invariant 437. |
| `follow_settings`, `set_follow_settings` | `follow.follow-settings`, `follow.set-follow-settings` | read / planned |
| `set_report_destination` | `follow.set-report-destination` (its dry run's `before` is `follow.report-destination`) | planned: Settings → General → Developer, where Follow-up's reports go (GitHub issues, or a followed workspace on this host; [report-issue.md](report-issue.md#reports-to-a-workspace)) |
| `project_settings`, `set_project_tracking` | `follow.project-settings`, `follow.set-project-tracking` | read / planned |
| `pr_workflow`, `set_pr_workflow` | `follow.pr-workflow`, `follow.set-pr-workflow` | read / planned: the [workflows](prs.md#workflows) (each with its repository count), the rule for new repositories (`own`: under the developer's GitHub logins; `other`), each repository's workflow and why (`workflowFrom`), and `canMerge` (false: only its maintainers can merge, [who merges](prs.md#who-merges)); set_pr_workflow defines, edits, renames, deletes and assigns workflows and sets the rule; each repository row carries its merge queue (`queue`, and the override `queueSetting`), and `mergeQueue` sets or clears (null) the override ([merge queues](prs.md#merge-queues), invariant 829) |
| `pr_stats` | `follow.pr-stats` | read: one repository's PR statistics for a period (people, team numbers, PRs waiting for a first review now with their urls), a person's drill-down with `person`, and `fresh: true` for one sync first ([pr-stats.md](pr-stats.md)) |
| `pr_stats_settings`, `set_pr_stats` | `follow.pr-stats-settings`, `follow.set-pr-stats` | read / planned: Settings → Pull requests → PR statistics; turning a repository on shows the estimate (`estimate: true`) as the dry run's `before` |
| `pr_inbox` | `follow.pr-inbox` | read: the Pull requests page's sections, at most 25 rows each with their words, glyph words and actions ([prs.md](prs.md#the-pull-requests-page)) |
| `pr_detail` | `follow.pr-detail` | read: one PR's description, the signed links of its images, its review threads (open ones with their newest comments and ids, resolved ones a line each; `threads_after` pages past 50: invariant 329), its sent reviews with words (`reviews`, invariant 386) and its changed files with +/− (`files_after` pages past 100: invariant 331) |
| `pr_patch` | `follow.pr-patch` | read: one changed file's patch, read when asked (one REST page of patches per 100 files, kept per head; clipped at 20,000 characters: invariant 331) |
| `pr_reply` | `follow.pr-thread` (dry run `follow.pr-thread-plan`) | planned: reply on one review thread the read returned; refused where the repository's Review comments is Fix only or Off (invariant 330) |
| `pr_review` | `follow.pr-review-act` (dry run `follow.pr-review-plan`) | planned: the review on a PR's description (invariants 384, 385, 386): `add` a comment on a `quote` the description has as written, or on an `image` (1-based) with an optional `box` {x, y, w, h}, `edit`, `remove`, `summary`, `submit` (`event` comment, approve or request_changes: one GitHub review, or on a GitLab merge request draft notes published once and, for approve, an approval pinned to the head, invariants 409-411; the plan shows exactly what the forge gets), `discard`; refused where the repository's Review comments is Fix only or Off. `pr_detail` returns the unsent review as `review` (`follow.pr-review` is the pane's read of it) |
| `pr_resolve` | `follow.pr-thread` (dry run `follow.pr-thread-plan`) | planned: resolve one review thread, or unresolve it with `resolved: false`; same rules as `pr_reply` |
| `pr_batch` | `follow.pr-batch` (dry run `follow.pr-batch-plan`) | planned: one action (merge, approve, auto_merge, auto_merge_off, ready, draft, add_reviewers, which takes `reviewers` for Pick reviewers…, remove_reviewers, which needs `reviewers`: the Undo of Add reviewers, invariant 372, unapprove: the Undo of Approve on a GitLab merge request, invariant 409, dequeue: Remove from merge queue, fast_track: GitHub's queue jump, invariant 829) on some PRs; merge on a repository with a merge queue adds to it; the plan names each run's pinned head and what it refuses (invariant 327) |
| `pr_send_to_agent` | `follow.dispatch` (dry run `follow.dispatch-preview`) | planned: the Pull requests page's Send to an agent; dispatch with the PR's link as the source and the page's words ("Fix review comments", "Work on this PR", "Review this PR") as the note unless `note` is given |
| `triage_issues` | `follow.issue-triage` | read: Issue triage's queue for one repository, as the Issues tab shows it ([prs.md](prs.md#issues)). Not offered while the feature is off. |
| `decide_issue` | `follow.issue-decide` (dry run `follow.issue-decide-plan`) | planned: one decision on one issue (mine, duplicate with `duplicateOf`, not_planned, completed, agent with the `workspaceId` dispatch started), or `undo: true`; recorded with `by: "agent"`. Refused while the feature is off. Turn the feature on or off with `set_feature issues`. |
| `set_pr_sections` | `follow.set-pr-sections` (dry run `follow.pr-sections`) | planned: the page's sections, the whole value: each one's sort, fold and hide, and up to 6 custom sections (a name and a GitHub search filter; their order is the page's, so Move is a reorder and Delete leaves one out). The page's Add section and every gear item send the same value (invariant 375); the server refuses a duplicate name or a filter that can never match |
| `reviewer_settings`, `reviewer_suggestions`, `save_reviewers` | `follow.reviewer-settings`, `follow.reviewer-suggestions`, `follow.save-reviewers` | read / planned |
| (client only) | `follow.forge-hosts` | read |
| `onboarding_status`, `onboarding_checks`, `set_onboarding` | `follow.onboarding`, `follow.onboarding-checks`, `follow.set-onboarding` | read / planned |
| `priorities`, `set_priorities` | `follow.priorities` | read / planned |
| `rank_status`, `rerank_priorities` | `follow.rank-status`, `follow.rank-now` | read / planned |
| `usage` | `follow.usage` | read |
| `activity`, `retry_job` | `follow.plugin-activity`, `follow.retry-job` | read / planned: Follow-up activity, the whole page's model (`followUpActivity`, `shared/activity-page.ts`): the headline, Right now, each background job's last and next run from the job register (`server/job-runs.ts`), what it did, and what it cost (`cost.ai` as `usage_stats`; `cost.github`, the GitHub view of invariant 439 unchanged: each account's buckets and holds, the last hour per path, warnings, the day's totals, the hourly series and agents' gh commands ([prs.md](prs.md#github-usage)); `cost.machine`). `follow.github-usage` stays as an RPC with no tool of its own; `retry_job` is the page's Retry on a failing job ([usage.md](usage.md#activity)) |
| `agent_tree` | `follow.agent-tree` | read (an action: main, untracked and contributor roles through `run_action`). Every agent under an agent (default: the caller), at every depth, as the agents pill shows it: `counts` in Paseo's words ("1 needs input, 4 working"), `total`, `depth`, and per agent its id, parent, depth, title, state (needs_input, failed, working, waiting, done), workspace when not the root's, age, background work and line (`treeForAgent`, [shared/agent-tree.ts](../shared/agent-tree.ts)). Never wakes an agent. Archive and Archive finished are Paseo's own `archive_agent` |
| `usage_stats` | `follow.usage-stats` | read: Follow-up's own model use for a period (`window`, `today`, `week`), the page's model: the number (its share of the 5-hour limit with Smart Session's window cost), each feature with its models, switch and, on a heavy line, the cheaper setting it would write; acting is `set_agent_setting`, `set_feature`, `set_compass` and `set_follow_settings`; with several hosts it sums every host's use as the app last handed it over, `hosts` naming each (invariant 508) ([usage.md](usage.md#several-hosts)) |
| `overseer_status`, `overseer_start`, `overseer_restart`, `overseer_ask` | `follow.overseer-status`, `follow.overseer-start`, `follow.overseer-restart`, `follow.overseer-ask` | read / planned |
| `assistant_host` | `follow.assistant-host` | read: where the one Assistant lives with Follow-up on two hosts or more, what runs there, the rows it reads from other hosts, and its queued sends (invariant 478) |
| `settings_hosts`, `use_host_settings` | `follow.settings-hosts`, `follow.settings-use-host` | read / planned: whether the developer's settings are the same on every host, each host with Follow-up, what was set differently before they were kept the same; `use_host_settings { host }` is the first-meeting card's choice, carried out by the app the next time it sees every host (invariant 481) |
| `inbox_list`, `inbox_brief` | `follow.inbox-list`, `follow.inbox-brief` | read (`inbox_list` rows carry `prs`: each PR the row is about, with its url; under Display's filters it returns `filter` and `outsideFilter`, and rows outside carry `outsideFilter: true`) |
| `read` (`sign_off`: its alias for one release), `snooze`, `set_finish_flags`, `inbox_act` | `follow.inbox-act` | planned; other agents only |
| `brief_action` | `follow.brief-action` | planned; never your own brief; `reply` is the card's Reply (invariant 280) |
| `queue_list` | `follow.queue-list` | read: the message queue per workspace or agent (state, why it waits, next try), plus the newest sent |
| `queue_action` | `follow.queue-action` | planned: retry a queued or failed message now, or cancel it (a card's Retry, Needs you's message row) |
| `dismiss_item` | `follow.dismiss` | planned; the small x on any Needs-you item for the developer: `{ workspaceId, key }` (an item's key, `question:Qn` included) or `{ agentId }` for another agent's turn-end brief, or `{ issue }` for a Nobody's-on-it row (an issue with no workspace: raised to Urgent or High in the queue, or an urgent Compass ask; it takes both), or `{ compass }` for one Compass suggestion by note id. Sends no agent anything (`dismissing-anything-in-needs-you-sends-the-agent-nothing`); `undo: true` brings it back. Refused for your own brief or question, and for your own workspace's items. |
| `alert_action` | `follow.alert-act` | planned; the one button on another plugin's Needs-you row (`{ id }` as `<plugin>/<key>`): runs the item's action on the plugin that sent it, as the row does, with `value` for the row's field (sent for that one press, shown as `(hidden)` in the dry run, never kept or echoed); a link button answers its https url as text; an item already gone answers `{ ok: false, gone: true }` and runs nothing. The dry run lists every live item (`follow.alerts`: Home-level and per workspace). `dismiss_item { alert }` removes a Home-level one, `{ workspaceId, key: "alert:<id>" }` a workspace's ([needs-you.md](needs-you.md#other-plugins)). |
| `dismiss_question` | `follow.dismiss-question` | planned; the question-only alias of `dismiss_item` (`key: "question:Qn"`). Dismisses another agent's question for the developer and sends that agent nothing (`dismissing-a-question-sends-the-agent-nothing`); `undo: true` reopens it. Refused for a question you asked or own: that is `withdraw_question`. |
| `answer_question` | `follow.answer-question` | planned; never your own question. The tool sends (`action: "send" \| "resend"`); the UI's Copy and Put in chat are client-only drafts that record nothing (invariant 292), so they have no tool. |
| `set_workspace_spec` | `follow.workspace-spec` | planned |
| `set_task_trigger` | `follow.set-task-trigger` | planned |
| `waive_task` | `follow.waive-task` | planned; a task row's Not needed for the developer (`{ workspaceId, obligationId, expectedRevision, reason }`): waives that one task with the reason (Activity reads "Not needed"), leaves the other tasks and sends no agent anything. The task records who marked it (`waivedBy`: `developer` for the app, `agent:<id>` for this tool). A main agent waives its own task with `update_obligation` status `waived`. |
| `ai_rename` | `follow.rename-status` (the dry run: name now, suggestion, undoable rename), `follow.rename-workspace` (rename or `undo`) | planned. `title` skips the model; `undo=true` restores the name before the last rename for 24 h. |
| `dispatch` | `follow.dispatch-preview` (the dry run: source, action, project and why, base, branch, agent, the exact instructions), `follow.dispatch` (confirm) | planned. Dispatch's start from a Linear key or link, a GitHub issue or PR link, another link or words; confirm is refused when the instructions changed since the dry run ([dispatch.md](dispatch.md)). |
| `dispatch_sources`, `dispatch_records` | `follow.dispatch-sources` (open Linear issues, or `query` to search, plus the latest starts), `follow.dispatch-records` (the last 50) | read |
| `mark_important` | `follow.control` `important` (the same mutator as the row menu's Mark important / Not important) | planned. Its Needs-you rows lead Needs you after blocking asks (invariant 319); recorded as `agent:<id>`. |
| `pin_workspace` | Paseo's `setPinned` on the workspace (the same pin as Paseo's sidebar) | planned. Pin to top or Unpin, as the row menu does |
| `use_sidebar_view` | Display `sidebar_view_request` (no RPC: Paseo keeps the sidebar view per device, so each open client on Paseo 0.21+ calls `client.sidebarView.select` once) | planned. Use Follow-up's view, as setup and Settings → In the sidebar do (invariant 801); older Paseo can't be switched, and the reply says where to pick it |
| `dispatch_undo` | `follow.dispatch-undo` | planned. Cancels a start still waiting for Paseo, or archives what it created within 10 minutes. |
| `dispatch_actions`, `set_dispatch_actions` | `follow.dispatch-actions`, `follow.set-dispatch-actions` (upsert, move, hide, reset, delete, reset-all) | read / planned |
| `dispatch_settings`, `set_dispatch_settings` | `follow.dispatch-settings`, `follow.set-dispatch-settings` (team rules, bases, the no-team rule) | read / planned |
| `linear_queue` | `follow.linear-queue` | read: the Morning brief's queue by priority (`filter` all, no-workspace, changed; `limit`), each issue's workspace or none and its change, the changes since the developer last read the brief (or `since`), and the sweep's time and health. The brief's own read (`open: true`, not on the tool) marks the read "since" stands on ([morning-brief.md](morning-brief.md)). |
| `daily_message` | `follow.daily-message` | read. Today's message as the Assistant row, its chat card and the Assistant panel show it (invariant 323), with the row's signal (`signal`: title and dot); for an agent the headline, title and signal line end with what waits on the developer now ("· 3 need you", `liveDay`, invariant 904), whether a build runs and when Regenerate last ran ([morning-brief.md](morning-brief.md#the-daily-message)). |
| `regenerate_day` | `follow.regenerate-day` | planned: builds today's message again, like Regenerate; answers at once (`started`, `running`, `recent` with `at`), at most once per 5 minutes. |
| `sources_scan` | `follow.sources-scan` | read. Setup by conversation ([morning-brief.md](morning-brief.md#setup-by-conversation)): what connecting gives, every server the developer's Claude Code, Codex and Pi list (or mcpproxy has) with its kind, how it's reached and its health. Lists only: no read, no model call. |
| `source_test` | `follow.source-test` | read. One read of one found server, as a count ("Read 23 issues"), never its content; lists its tools first when nothing has. Kept as its tested line. |
| `source_connect` | `follow.source-connect` | planned. Adds a server to Claude Code (`claude mcp add`, an argument array): the dry run reads `follow.source-connect-plan` (the exact command and its scope) and is the connect card's Apply / Cancel; the confirm runs it once (invariant 340). A stdio command needs the developer's Approve first (invariant 310); a remote address doesn't. |
| `source_sign_in` | `follow.source-sign-in` | write. A sign-in link: claude.ai's connectors page for a connector, else a headless `mcp login --no-browser` Follow-up starts, its link and a paste-back. `callback` finishes that login with the address the browser failed to open: `localhost`/`127.0.0.1` on that login's port and path, never used twice (invariant 341), handed to the login's own input, never fetched by Follow-up. |
| `sweep_queue` | `follow.regenerate-day` | planned: `regenerate_day`'s old name, the same call; it goes in the next minor. The queue screen's Sweep now is `follow.sweep-queue` (passes `wait: false`, gets `running` at once, then polls `follow.linear-queue`); agents sweep with `regenerate_day`. |
| `brief_settings`, `set_brief_settings` | `follow.brief-settings`, `follow.set-brief-settings` | read / planned: the brief's own settings (Settings → Compass → When): sweep time, `since` (read or workday), time zone and workdays, and the zone and week in use; the read includes the queue's settings and the plan. The queue's states and the chat and calendar windows are `set_compass` `queue` (the RPC still takes them, for Settings). |
| `brief_plan`, `set_brief_plan` | `follow.brief-plan`, `follow.set-brief-plan` | read / planned, aliases of `compass`'s `plan` and `set_compass` `plan` for one minor release: this week's plan. Mode (compass, link, off; "auto" reads as compass), replace-when-newer, `find` (read the sources that post the plan now); the link in use and where it came from (env, link, found: from a Compass source, previous), the sources that post it, the last read. A change naming a person or channels is refused: who posts the plan is a Compass source. `brief_plan {link}` reads that link's title first, and is `set_brief_plan`'s dry run. |
| `brief_sources`, `set_brief_sources` | `follow.brief-sources`, `follow.set-brief-sources` | read / planned, aliases of `compass`'s `inputs` and `set_compass` `inputs` for one minor release: the built-in inputs. Every mcpproxy server matched by its tools (a recipe's source, one with no recipe yet, one with no read tools) plus GitHub and Paseo, with health (ok, sign-in, failed, off), what each adds, its cost and whether it's on. `check` asks mcpproxy again (Settings sends it on open). The change turns sources on or off (`on: {id: bool}`; an Ask source only after a preview under 24 h old), Retries one (`retry`), checks again (`check`) or previews an Ask source (`preview`: one ask, nothing turned on); a check, Retry or preview runs after the reply and the read says `checking` / `retrying` / `previewing`. |
| `brief_chat_search` | `follow.brief-chat-search` | read, an alias of `compass_find` for one minor release: people or channels from the chat tool's own search. |
| `compass`, `compass_find` | `follow.compass` (`workspace` narrows the notes and adds its AI priority rank and the Assistant's agent), `follow.compass-find` (`kind` people, channels, docs, file, trackers or calendars, `query`) | read: Compass ([compass.md](compass.md)). Its sources, glossary, presets the connected tools allow, each place's last read, the live notes and `blocked` (why Compass doesn't read: Summaries on a provider with no guard); without `workspace`, also `plan`, `inputs` and `brief` (every priority input, invariant 108). `compass_find` lists people and conversations from the chat tool's own search, pages from the docs tool's, a local Markdown or text file it checked, tracker scopes (the Linear queue's projects and milestones, a GitHub repository's labels and milestones) and calendars, each with the place `set_compass` takes: the only way an agent learns a place id. |
| `set_compass`, `read_compass` | `follow.set-compass`, `follow.read-compass` | planned: add, edit or remove a source (who, places, roles, How to read this), the global reading notes, the glossary and expiry, `plan`, `inputs` and `queue` (one change for every priority input); Read now (waits up to 30 s, then `running`). The dry run shows Compass as it is now. |
| `compass_note` | `follow.compass-note` (`action` pin, edit, unpin or tell; `id`, `workspace`, `what`, `until`, `strength`) | planned: change one Compass note or tell its workspace's main agent (one queued message, invariant 107). The dry run is `compass` for the workspace. Returns the view and `told` (the agent told). |
| `why_suggested` | `follow.why-suggested` (`workspace`, `issue` or `note`) | read: the Compass notes behind it, each with its quote, who, when, source, role, strength, until and how it matched, and `needsYou` (Compass doesn't add Needs you rows yet). |
| `link_items`, `set_linked_items` | `follow.linked-items`, `follow.set-linked-items` (add, remove, undo) | read / planned. The Linked sheet calls both; `link_item` and `unlink_item` also count for `follow.set-linked-items`. |
| `link_items` (per workspace) | `follow.linked-index` | read. Home's search over every workspace's linked keys and titles, fetched only while the search field has text. |
| `pr_controls`, `browser_status` | `follow.pr-control-status`, `follow.browser-status` | read |
| `telegram_status` | `follow.telegram-status` (the Telegram channel: connected, the bot's @username, who is paired, an open pairing code and its link, dropped messages, the poller's state; never the token; [channels.md](channels.md#settings-and-tools)) | read |
| `telegram_act` | `follow.telegram-act` (`connect` with `secret_file`, the file Attach Secrets wrote, read once and kept as Follow-up's own 0600 copy; `pair`, a one-time code; `unpair` with `who`, or everyone; `disconnect`, which deletes the copy and forgets pairing; `redaction` with `enable_redaction` and/or `rules`, the outgoing-text rules, off by default, [channels.md](channels.md#redaction); `reactions` with `enable_reactions`, the bot's 👀/👍 marks, on by default; pair's result carries `pairing.say`, what to tell the developer) | planned |
| `telegram_send` | `follow.telegram-send` (an agent's message to the developer on Telegram: HTML, once per `key`, to `to` or whoever wrote last; a reply to it comes back to the sender; the Assistant lists it directly; [channels.md](channels.md#outbound)) |
| `send_to_paseo_status` | `follow.send-to-paseo` (Send to Paseo's setup state: absent, installing, off, unpaired, working, unknown, checking; [prs.md](prs.md#setting-it-up)) | read |
| `recommended_plugins` | `follow.works-well` (setup's Works well with: Navigator and Smart Session, each absent, installing, installed or unknown; [settings.md](settings.md#getting-started-onboarding)) | read |
| `install_recommended` | `follow.install-recommended` (`pluginId`: Paseo installs that recommended plugin from npm, only when absent) | planned, behind the developer's approval like `set_up_send_to_paseo` (invariant 310). |
| `set_up_send_to_paseo` | `follow.set-up-send-to-paseo` (`install`: Paseo installs the plugin from npm; `turn-on`: an installed plugin turned off in Paseo) | planned, behind the developer's approval. Its confirm doesn't run it: it installs or starts code from outside Follow-up, so it becomes an Approve/Decline row in Needs you, and only the developer's Approve runs it ([invariant 310](../AGENTS.md), `shared/approvals.ts`). |
| `release_notes` | `follow.release-notes` | read (notes since `previous` in full, older ones bounded: `older`, `offset`/`limit`) |
| `updates_status`, `check_updates` | `follow.updates` | read / write (no plan); with two hosts or more `updates_status` carries `hosts`: every host's version and state as the Hosts card last saw them, the one version they update to, which are behind (invariant 493) |
| `set_updates`, `install_update` | `follow.set-updates`, `follow.install-update` | planned ([updates.md](updates.md)); `install_update { host }` installs on this host only, and names another host only to be refused with how that host gets the update (invariant 493, U8); `install_update`, and `set_updates` turning on mode auto or channel beta, behind the developer's approval. Its confirm doesn't run it: it installs or starts code from outside Follow-up, so it becomes an Approve/Decline row in Needs you, and only the developer's Approve runs it ([invariant 310](../AGENTS.md), `shared/approvals.ts`). |
| `retry_move` | `follow.retry-move` | planned ([updates.md](updates.md#moving-from-1x)), behind the developer's approval. Its confirm doesn't run it: it installs or starts code from outside Follow-up, so it becomes an Approve/Decline row in Needs you, and only the developer's Approve runs it ([invariant 310](../AGENTS.md), `shared/approvals.ts`). |
| `request_secrets` | `follow.agent-act` | not planned (asking the developer is the action, like `ask_question`); main agents and contributors. `{ why, secrets: [{ name, kind?: text\|pem\|json, label? }] }`, at most 8: each secret becomes one Follow-up row in the workspace's Needs you with a masked field and Write. The value never passes through the tool; when the developer writes one, the agent gets a message with the file's path. An open name asked again is the same row; a removed one isn't asked again. `alert_action` refuses a value for these rows ([needs-you.md](needs-you.md#secret-requests)). |
| `report_issue` | `follow.report-issue-send`, `follow.report-issue-link` | its own dry run and confirm (`SELF_PLANNED_TOOLS`); files a bug, feature request or feedback in Follow-up's repository after the developer's yes. In a report workspace it asks through the question card and `end` closes the report ([report sessions](report-issue.md#report-sessions)). `workspace_id`: a report about that workspace (its view comes back locally; the issue gets only structural rows, invariant 154). Served to contributors too. [report-issue.md](report-issue.md) |
| `report_send` | `follow.report-issue-place` (the dry run), `follow.report-issue-send` | planned; opens a workspace for the developer's report, like Report an issue's Send: its agent asks them in Needs you and files after their yes; `fromWorkspaceId` picks the project, `workspaceId` names the workspace it's about. [report-issue.md](report-issue.md#report-workspaces) |
| `workspace_status` | `follow.created-items` | read. The chat's created-agent / created-workspace cards: live states from the engine's cached directory rows and Follow-up's line for the workspace ([client.md](client.md#created-agent-and-workspace-cards)). |
| `trust_bypass_status` | `follow.trust-bypass` | read |
| `daily_brief` | `follow.daily-message` | read: `daily_message`'s old name, the same call; it goes in the next minor. |
| `catch_up_deck` | `follow.catch-up-deck` | read. Catch up's deck as Home would deal it (one card per ask, Home's Needs-you order and `home_sort`), each card with its More context ask; under Display's filters only the cards they keep, with `filter` and `outsideFilter`. Built when read from the worker's own state; the client deals the same deck from Home's model ([needs-you.md](needs-you.md#catch-up)). |
| `context_requests`, `ask_context`, `question_action` | `follow.context-list`, `follow.context-ask`, `follow.question-action` | read / planned / planned. Your questions and More context: `ask_context` asks a workspace's main agent, a named agent (main or contributor of a tracked workspace) or, with `cardKey`, More context about a card (a queued message; it may wake, since the developer asked); never the caller. `context_requests` filters by `state` (all, open, tasks) and `query`. `question_action` is Read (`read`; `done` is its old name), Reply, Make a task or Withdraw, recorded as `agent:<id>`; it never reads an answer for the developer, and the asked agent can't act on its own question. The RPC's `seen` (a chat question's answer landed while its chat was on screen) is the client's alone and has no tool: an agent can't see the developer's screen, so parity has nothing to mirror. |

`use_sidebar_view` with `view=default` puts Paseo's own sidebar back instead (`one-click-sidebar-where-paseo-allows-it`): each open client calls `client.sidebarView.selectDefault`, else `select("default")`.

Features that change only one person's view (no RPC) are listed in `VIEW_PARITY` with the tools that read the
same data: section search in the panel reads what `workspace_status` and `list_prs` return; Catch up's Skip and Back
move only the developer's view, and `catch_up_deck` reads the deck they move through.

Exempt in `PARITY`, with the reason recorded there:

- `follow.check-pr-action`: the PR sheet's progress poll.
- `follow.whats-new-seen`: a person closing What's new.
- `follow.dismiss-update-notice`: a person hiding Home's update line.

### Bounded answers

History uses `shared/finished.ts` for each kind. A withdrawn or dismissed question is finished without needing an
answer or delivery; a stale task reference cannot make it live again. A merged or closed PR is finished history,
consistently in `workspace_status` and `list_prs`, and settled for the workspace completion gate too (`settled` in
`shared/model.ts` is `finishedPr`); a disposition is optional context and nothing waits for it. Merged or closed is
`prState` (invariant 442), the one reading every surface uses (the PR rows, the counts, the stack bar, the workspace
view's summary, the completion gate): a complete GitHub or GitLab read of the PR; without one, the state the agent
recorded with register_pr `state`; else what a partial read saw. A PR settled only on the agent's word shows Merged or
Closed and has nothing to refresh or deploy-check. A disposition written before `state` existed that starts with
"merged" or "closed" is lifted into the recorded state once, where the state is parsed; free text is never read again. A merged PR in a
repository with a deploy check still waits for its deploy before Done. Completed, cancelled
and superseded batches are finished even without settlement timestamps; a blocked batch without settlement or
supersession remains live.

Delivered answers kept as context for unfinished tasks retain their answer, delivery and task link in compact
question records; pending questions and pending deliveries stay whole while they fit. When live evidence exceeds
the budget, every
section keeps its glance and `detail=full live=<kind>` with `offset`/`limit` pages the complete original records.
`live.<kind>` counts the complete records shown and carries the page pointer. If shortened glances still exceed
the budget, each live section keeps a bounded urgent/newest preview and its page pointer instead of failing.
The preview and its full-record pages use the same stable ordering. A page keeps the other sections’
glances and all recent history; `history` and `live` select alternative evidence pages. The budget measures the
final summary after
compaction, or the full reply for `detail=full`, including the handler’s extra fields. Finished-task glances omit
evidence and notes; `history=tasks` pages those records whole.

Every list-returning agent tool answers within `TOOL_BUDGET` (`shared/paged.ts`), however big a workspace's history:
what is live comes whole while it fits, otherwise as glances with live evidence pages; what is finished comes as
the newest `PAGE.recentDone` plus a count (`boundDone`), and
`offset`/`limit` page the rest, newest first, `PAGE.toolPage` a page by default. 2026-11-26: `workspace_status`
summary was ~207k characters in a busy workspace (357 PRs, almost all merged), over a tool result's limit.

| Tool | Whole | Bounded (field) |
| --- | --- | --- |
| `workspace_status` | open PRs, open tasks, live questions and batches, sending PR actions | each finished kind (`history.<kind>`; page one with `history=<kind>`) |
| `list_prs` | open PRs | merged and closed PRs with `include_closed` (`closed`) |
| `inbox_list` | flagged, snoozed, running, signed off today, your own row | quiet rows (`quiet`) |
| `context_requests` | asks still asking | answered, chat and failed asks (`settled`) |
| `release_notes` | notes since `previous` | older notes (`older`) |

| `report_issue` with `workspace_id` | live PRs, tasks, questions and batches of that workspace (`agentView`, fitted to `REPORT_LOCAL_ROOM`); live agents, the main first, at most `PAGE.toolPage` | each finished kind (`subject.local.history`); closed and archived agents (`agentsFinished`, counts) |

`queue_list` (waiting items whole, at most `QUEUE_RECENT` sent ones with their text dropped), `dispatch_records`
(`RECORDS_MAX`), `workstreams` (paged) and `linear_queue` (`limit`) were bounded already. Guarded by
`tests/bounded-tools.test.ts`.

**No reply carries a stored workspace whole.** `AgentActions.run` passes every action's reply through `boundReply`
(`server/bounded-reply.ts`): a workspace record inside it (a planned action's confirm returns the workspace it
changed: `answer_question`, `dismiss_question`, `run_recovery`, `set_workspace_spec`, `set_task_trigger`) comes as
`workspace_status`'s summary, fitted to the room the rest of the reply leaves (`agentView`'s `budget`). 2026-11-28:
`report_issue` with `workspace_id` returned 168,664 characters live, and on the live-sized seed `answer_question`'s
confirm was ~1 MB. `tests/tool-replies-budget.test.ts` scans every tool: a bridge tool or action whose RPC contract's
output reaches a workspace list is measured on the live-sized seed as the transport sends it (`compact`, dry run and
confirm), and every other tool is measured or says why it carries no workspace, so a new tool fails until it is
classified.

## Assistant tools

Only in the Assistant's session, through `follow.overseer-act` (`server/overseer.ts`, `OVERSEER_TOOLS`):

| Tool | Use |
| --- | --- |
| `workstreams` | Every workspace, grouped as Home groups them. |
| `agent_digest` | One agent's last steps. Reads the transcript on disk when the agent isn't loaded. |
| `route_candidates` | Scores workspaces for an ask. |
| `send_to_agent` | Forwards the developer's words to the agent that owns the work. |
| `start_workspace` | Starts a new workspace as Dispatch's Create PR (an alias of `dispatch`, with the Assistant's new-workspace gate). `provider`, `model`, `thinking`: the new agent (invariant 369). Dry run, then confirm. |
| `rerank` | Re-ranks Home's Priority sort. |

The Assistant also lists its setup actions directly (`SETUP_ACTIONS` in `server/mcp.mjs`: `sources_scan`, `source_test`,
`source_connect`, `source_sign_in`, `set_compass`), with the actions lease; every other action stays behind
`find_action`/`run_action`. Their results draw as setup cards in its chat (`shared/turn.ts`, `client/source-setup.tsx`).

## Wait tools

`wait_prepare_job`, `wait_for_job` and `wait_get_job` are served natively by `server/wait.ts`, never by the bridge.
See [wait.md](wait.md).

## RPCs without an agent tool

These have no tool because only another component calls them:

| RPC | Caller |
| --- | --- |
| `follow.agent-act`, `follow.overseer-act` | The tool dispatchers above. |
| `follow.activate` | The `track` tool runs the same `engine.activate`; integration scripts call the RPC to track one workspace explicitly. |
| `follow.refine-tasks` | Integration scripts: replace a workspace's task list. |
| `follow.source-setup-start` | Set up (Home's invite, Settings → Sources, New's Linear line, onboarding's Sources row, the message's footer): starts the Assistant if needed (the click is the consent), records that setup started and asks it to set up the developer's sources. Agents: `overseer_ask` with that ask. |
| `follow.source-setup-state` | The Assistant panel's setup mode (started in the last 2 h and not finished), each server's tested line and what Apply added; `finish: true` is the Ready card's Build today's message (`PARITY` exemption: the Assistant finishes setup with `set_compass`). |
| `follow.source-connect-plan` | `source_connect`'s dry run: the exact `claude mcp add` command and its scope, nothing run. |
| `follow.daily-message-seen` | The Assistant panel, when it shows today's message with its dot on: the developer's own view state, host-scoped (`PARITY` exemption). |
| `follow.client-drop` | The client (`client/drop-report.ts`), fire and forget: a part of the workspace view a boundary left out (invariant 266), appended to `client-drops.jsonl` (`server/client-drops.ts`). Code-side facts only. |
| `follow.browser-exchange` | The Send to Paseo extension's job exchange ([prs.md](prs.md)). |
| `follow.attention-set` | Other plugins' servers (the kit's `callPlugin`): replaces the caller's set of what it needs the developer for ([needs-you.md](needs-you.md#other-plugins)). Follow-up never names a caller. |
| `follow.dictation-check` | Whether the paseo-dictation plugin's engine answers on this host and is new enough (socket version 2): `ok`, `absent` (not installed, not running, too old) or `unknown` (didn't answer in 2 s). Only `ok` draws a mic in Follow-up's boxes; cached a minute in the worker (`EngineLink.check`, `server/dictation-engine.ts`), asked only where the app can record. Exempt in `PARITY` (invariant 482). |
| `follow.dictation` | One op on that engine, relayed over its unix socket: `start` (the box's own recording id, source `follow-up`), `chunk`, `finish`, `cancel`, `retry`, `inserted`, `get`, `wav`, `warm` (`relayDictation`). The developer's only: dictating needs their microphone; the dictation plugin's own tools cover a saved recording. |
| `follow.approval-act` | The developer's Approve or Decline on an agent's request to install or start outside code (Home-level Needs-you row, `client/alert-rows.tsx`). Never an agent tool: an agent's call is refused (`AgentApprovals.act`). The requests live in memory (`server/approvals.ts`) and reach Needs you with Home's other rows (`follow.priorities`, `follow.home-feed`). The worker's RPC bridge (`server/rpc-bridge.ts`) refuses an agent's call to any `OUTSIDE_CODE` RPC without that approval. |
| `follow.alerts` | `alert_action`'s dry run: every live item another plugin sent, Home-level and per workspace. |
| `follow.workspace-export`, `follow.workspace-import`, `follow.workspace-moved` | Another plugin moving or copying a workspace between hosts (Transfer): the versioned bundle out of the source, into the destination with an agent map, then the source's open tasks marked moved ([workspaces.md](workspaces.md#moving-to-another-host)). |
| `follow.settings-sync`, `follow.settings-sync-apply` | The app, with two hosts or more that have Follow-up: each copy's synced settings with their stamps, then each field's newest value written to the copies that differ, with the hosts and what still differs for `settings_hosts` (invariant 481, `client/settings-sync.ts`, `server/settings-sync.ts`). `PARITY` exemptions: nothing a person presses but the first-meeting choice, which is `use_host_settings`. |
| `follow.usage-seen` | The usage page (Follow-up activity, two hosts or more) hands each copy every other host's own model use for a period, so `usage_stats` and `activity` there sum every host (invariant 508, `shared/usage-fleet.ts`); kept in memory, counted for 30 minutes. `PARITY` exemption: nothing a person presses. |
| `follow.hosts-seen` | The Hosts card (Settings → General, two hosts or more) hands each copy what it saw of every host: version, its updater's state, behind, here, the Assistant's host, the one version they update to; kept in `hosts-seen.json` for `updates_status` and an offline host's "when last seen" (invariant 493, `client/hosts-card.tsx`, `server/hosts-seen.ts`). `PARITY` exemption: nothing a person presses; each host's Update is `install_update` there. |
| `follow.fleet-facts`, `follow.set-fleet` | The app, with two hosts or more that have Follow-up: each copy's facts (its Assistant, sources set up, tracked workspaces, the last choice), then the choice of the Assistant's host told to every copy; a copy told another host has it archives its own Assistant and skips the one-host jobs (invariant 478, `client/assistant-host.ts`, `server/fleet.ts`). `PARITY` exemptions: nothing a person presses. |
| `follow.fleet-rows-out`, `follow.fleet-rows`, `follow.fleet-deliver`, `follow.fleet-outbox-ack` | The app as courier, on change and at most once a minute: each other host's own rows to the Assistant's host (its `workstreams`, `route_candidates` and the ranker read them, each naming its host), and the sends the Assistant queued for another host's agent put on that host's own message queue. |
| `follow.pr-owner`, `follow.pr-workspaces` | Send to Paseo: who owns a PR, and the read-only browser view of it (each row's `group`, one-line `state` and its `tone`; a closed main agent reads "Needs you · Agent closed"; [prs.md](prs.md#send-to-paseo-browser-companion)). |

## Subscriptions (Paseo 0.16)

On a 0.16 host the client subscribes to these instead of polling the matching reads (invariant
`idle-client-makes-at-most-one-rpc-a-minute`). Each sends its current value first, then only changes. The worker serves
each topic once for all subscribers from state it already holds (`server/feeds.ts`): store saves, its own 15 s ticks,
the inbox's hooks, ranker runs, priority writes and the Display setting's own subscription. An unchanged value pushes
nothing. On 0.15 there is no `client.subscribe`, and the client polls the RPCs as before (`client/feeds.ts`).

| Subscription | Replaces | Fed by |
| --- | --- | --- |
| `follow.workspaces-feed` | `follow.list` every 15 s | Store saves and the engine tick (the revision diff, plus the worker's error). With `patch: true` (the client since #503) a change inside a workspace the client holds goes out as `patches` by item id, not the whole entry (invariant 253) |
| `follow.inbox-feed` | `follow.inbox-list` every 15 s, and its nudge on agent activity | Inbox hooks and actions, and the inbox tick (wake-ups, directory titles) |
| `follow.home-feed` | `follow.priorities`, `follow.rank-status`, `follow.usage` every 60 s, `follow.overseer-status` every 15 s, Re-rank's 3 s loop, Catch up's More context asks (`context`, so an answer arriving needs no poll), whether Home shows the PR stats icon (`prStats`), and the raised Linear issues in Needs you with the queue's revision (`queue`; on 0.15 they ride `follow.priorities`) | A More context ask or answer, priority writes, ranker start and finish, a queue sweep's start and end or a raised issue's dismissal, the inbox tick (the Assistant), and Smart Session's accounts directory, watched only while someone subscribes (`USAGE_WATCH_DEBOUNCE_MS`, 5 s: a burst of writes is one read; the key is the meters as shown). The worker's live resources aren't in it: Home reads `follow.usage` once when it opens. With no directory to watch, `usageLive` is false and the client reads usage every 60 s |
| `follow.display-feed` | the Display settings read every 60 s (sidebar, pills, `home_sort`) | The settings' own subscription |
| `follow.pr-stats-feed` | the PR stats page re-reading on a timer | One per repository on screen: a sync run's end or a stats settings write (`PrStats.onChange`). While subscribed the repository syncs every 5 minutes (`PrStats.watching`); the page re-reads `follow.pr-stats` when the status moves ([pr-stats.md](pr-stats.md#reads-and-the-feed)) |
| `follow.settings-feed` | reading every host's settings on a timer to keep them the same | Each copy's synced settings with their stamps (invariant 481), pushed when a stamp moves (a settings RPC, Display's own subscription, the minute's check while two hosts share Follow-up); the app subscribes to every copy while Settings or the merged Home is on screen |

`follow.browser-status` is read once when a PR sheet, the panel or the pill's popover opens; nothing polls it.
`follow.send-to-paseo` is read only while Send to Paseo's card is on screen (setup's step, Settings → Chats & display),
every 5 s until it works, from a 10 s cache in the worker; never on Home or a timer of the worker's own.
`follow.works-well` is read only while Works well with is on screen (setup's last step, Settings → General), every 2 s
only while an install it started runs, from a 10 s cache.

## Client RPCs by surface

| Surface | RPCs |
| --- | --- |
| Home, the workspace view (side panel, tab), pill | `follow.agent-titles` (every agent's `[id, title, workspaceId]` for search, and `active`, each workspace's newest agent activity for Display's Active filter, from the worker's directory; exempt in `PARITY`: agents list agents with Paseo's `list_agents`), `follow.list`, `follow.get`, `follow.activity` (the Activity card's pages, `shared/history.ts`), `follow.log` (the Activity page's What it did rows, from the stored workspaces: the list carries no settled batches; optional `workspaceIds` filters before the line cap), `follow.control`, `follow.send`, `follow.recover`, `follow.refresh`, `follow.answer-question`, `follow.dismiss`, `follow.alert-act`, `follow.workspace-spec`, `follow.set-task-trigger`, `follow.waive-task`, `follow.workspace-about`, `follow.rename-status`, `follow.rename-workspace`, `follow.priorities`, `follow.usage`, `follow.rank-status`, `follow.rank-now` |
| Needs-you inbox and brief card | `follow.inbox-list`, `follow.inbox-act`, `follow.inbox-brief`, `follow.brief-action` |
| PR sheet | `follow.pr-control-status`, `follow.prepare-pr-action`, `follow.confirm-pr-action`, `follow.check-pr-action`, `follow.request-reviewers`, `follow.rerun-checks`, `follow.browser-status` |
| Assistant card | `follow.overseer-status`, `follow.overseer-start`, `follow.overseer-restart`, `follow.overseer-ask` |
| Every field whose words reach an agent (pasted images) | `follow.image-support` (asked once per recipient when the first image is added: "<Provider> can't take images; remove them to send."), and `images` on `follow.dispatch`, `follow.overseer-ask`, `follow.context-ask`, `follow.answer-question` and `follow.brief-action` |
| Images in agent text (every RichText) | `follow.attachment-image` (read-only: `{ src }`, an image Paseo attached to a message: only a file directly in a `paseo-attachments[-x]` folder (or its `user-<uid>/` folder) of the host's temp dir, symlinks resolved, an image by its extension and bytes, at most 5 MB; returns `{ mimeType, data }`, refuses anything else; [client.md](client.md#images-in-agent-text)) |
| Settings | `follow.follow-settings`, `follow.set-follow-settings`, `follow.report-destination`, `follow.set-report-destination`, `follow.project-settings`, `follow.set-project-tracking`, `follow.reviewer-settings`, `follow.save-reviewers`, `follow.reviewer-suggestions`, `follow.agent-settings`, `follow.set-agent-setting`, `follow.set-wait`, `follow.pr-workflow`, `follow.set-pr-workflow`, `follow.trust-bypass` |
| Getting started | `follow.onboarding`, `follow.set-onboarding`, `follow.onboarding-checks`, `follow.send-to-paseo`, `follow.set-up-send-to-paseo` (its On the pull request card, also in Settings → Chats & display), `follow.works-well`, `follow.install-recommended` (Works well with, also in Settings → General) |
| Chat: created agent and workspace cards | `follow.created-items` |
| Reply box `/` list | `follow.agent-commands` (an agent's slash commands and skills, asked of Paseo only while the agent is loaded, else its last list from `commands.json`; `server/agent-commands.ts`) |
| The Pull requests page (invariant 328) | `follow.pr-inbox` (the page's read, every 60 s while on screen), `follow.pr-inbox-badge` (the sidebar row's count, every 10 minutes; exempt in `PARITY`: `pr_inbox` reads the same), `follow.pr-detail` (with `after` or `filesAfter`, the next page of review threads or changed files), `follow.pr-patch` (one file's patch, when it opens), `follow.pr-thread-plan` and `follow.pr-thread` (a reply, resolve or unresolve on one thread), `follow.pr-review` (the unsent review on a PR's description, no GitHub read), `follow.pr-review-plan` and `follow.pr-review-act` (a comment added, edited or removed, the summary, Submit or Discard review), `follow.pr-image` (an image in the PR's description, reviews or threads as a data URL, invariant 443; exempt: `pr_detail` gives the links), `follow.avatars` (each face's forge picture as a data URL, cached in the worker; exempt: agents get the logins, invariant 393), `follow.pr-seen` (the developer's read marks; exempt), `follow.pr-batch`, `follow.set-pr-sections` |
| Issue triage ([prs.md](prs.md#issues), invariant 1012) | `follow.issue-triage` (the Issues tab's read: one GitHub search per repository, kept 60 s, `fresh` reads again; the off view without loading the module while the switch is off), `follow.issue-decide` (a decision or `undo`; `by` records who), `follow.issue-decide-plan` (`decide_issue`'s dry run, reads nothing from GitHub); tools `triage_issues`, `decide_issue` |
| The new view's Agents tree (invariant 221), the agents pill's tree ([client.md](client.md#the-agents-pill)) | `follow.agent-tree` (an agent's live subagents by parentAgentId, from the worker's directory snapshot, each with `permission` and `backgroundWork`; with `lines`, each node's `line` from `server/agent-tree-lines.ts`: sources 1-4 from the store, else the transcript tail on disk, stat-cached; never the daemon). Tool: `agent_tree` |
| Agent peek (panel lines, Home rows), the Chat section | `follow.agent-turn` (an unloaded agent's current turn from its saved transcript, never the daemon; a loaded agent is read through Paseo's own timeline). `turns` (the Chat section's Show earlier messages, at most 8): that many turns back, every row and full-length text |
| Report a bug (Settings → General → Help, ⌘K, `/report-issue`, error toasts, the row menu's Report a bug…) | `follow.report-issue-place`, `follow.report-issue-send`, `follow.report-issue-outcomes` (the outcome toast), `follow.report-issue-link` |
| Release notes and updates | `follow.release-notes`, `follow.whats-new-seen`, `follow.updates`, `follow.set-updates`, `follow.install-update`, `follow.retry-move`, `follow.dismiss-update-notice` |

## Pasted images

Every field whose words reach an agent takes pasted images (invariant 97, `every-agent-field-takes-images`; the client
side is [client.md](client.md#pasted-images)). The RPCs behind them take an optional `images` list
(`imageUploadsSchema`, `shared/images.ts`: `{ name, mimeType, data }` with base64 data; PNG, JPEG, GIF or WebP, up to 6,
5 MB each, 20 MB in all, checked again by the file's first bytes on the server):

| RPC | Where the images go |
| --- | --- |
| `follow.dispatch` | With the new agent's first message (`agents.create({ ..., images })`). Kept as files with the dispatch record until the agent is created or the dispatch fails. |
| `follow.answer-question`, `follow.brief-action`, `follow.context-ask` | On the queued message (`queue.json` keeps refs only, `images/` the files); every resend reads the same files; removed once delivered or cancelled. `answer-question` takes them only with `action: "send"`. |
| `follow.overseer-ask` | Straight to the Assistant with the words (the ask isn't queued); never stored. |
| `follow.image-support` | Input `{ target }`: an agent, a workspace (its main agent), the Assistant, or a provider (Dispatch's pick). Output `{ ok, provider, reason }` from `imageSupport` (`server/image-support.ts`), the one rule. |

Agent tools take `images: [<local file path>]` on `dispatch`, `overseer_ask`, `ask_context`, `brief_action` and
`answer_question`. Each path must be a readable regular file (a symlink isn't followed), an image by its first bytes,
under the caps; the dry run refuses the whole call with the reason otherwise, and its plan names each image by name and
size (`images`, never the bytes). Home's reply boxes and Catch up's note send straight through Paseo's own
`agent.send(text, { images })`, as their words already did.

## Actions that install or start outside code

An agent can ask for every action the developer can click, but one that installs, updates, downloads or starts code
from outside Follow-up runs only after the developer approves it (invariant 310). The list is `OUTSIDE_CODE` in
`shared/approvals.ts`, keyed by RPC: `follow.set-up-send-to-paseo` (install or turn on Send to Paseo),
`follow.install-update`, `follow.retry-move`, and `follow.set-updates` when it turns on mode auto or channel beta.

- The tool's dry run says what would run and from where (`needsApproval`); its confirm files a request
  (`AgentApprovals.request`, `server/approvals.ts`) and runs nothing. The same agent, RPC and input again is the same
  request; at most 10 wait, each for a day; a reload drops them.
- Each request is a Home-level Needs-you row with Approve and Decline (`approvalAlert`, `client/alert-rows.tsx`).
  Approve runs the RPC once through `rpcBridge.callApproved`, as the asking agent; Decline drops it. A failed Approve
  stays on the row with its reason. `follow.approval-act` refuses any caller but the developer, and `alert_action`
  can't press these rows (they have no generic action and aren't in `follow.alerts`).
- `server/rpc-bridge.ts` refuses an agent's direct call to any of these RPCs, so a new path can't skip the request.
- The developer's own buttons call the RPCs directly, as before.
