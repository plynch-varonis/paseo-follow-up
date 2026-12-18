import { treeForAgent } from "../shared/agent-tree";
import { JOB_IDS } from "../shared/activity-page";
import { hostsForAgent, installHostRefusal } from "../shared/hosts-card";
import type { HostsSeen } from "../shared/hosts-seen";
import { hostsSeenNow } from "./hosts-seen";
import { PERIODS as USAGE_PERIODS } from "../shared/usage-stats";
import { FEATURE_IDS, type FeatureId } from "../shared/features.mjs";
import { CARDS_NOTE, cardAsInput } from "../shared/cards";
import { MAX_IMAGES } from "../shared/images";
import { QUESTION_REF } from "../shared/outside-run";
import { z } from "zod";
import { REDACTION_RULES_MAX, redactionRuleSchema } from "../shared/channel";
import { AGENT_ROLES, agentMessagesPerHourSchema, savedRoleSchema } from "../shared/agent-settings";
import { ONBOARDING_ACTIONS, stepSchema } from "../shared/onboarding";
import { setPrWorkflowInputSchema } from "../shared/workflows";
import { prStatsInputSchema, setPrStatsInputSchema, statsRepoName } from "../shared/pr-stats-settings";
import { MAX_REVIEWERS, reviewerListSchema, reviewerLoginSchema } from "../shared/reviewers";
import { taskTriggerInputSchema } from "../shared/task-trigger";
import { UPDATE_MODES } from "../shared/updates";
import { WORKS_WELL_IDS } from "../shared/works-well";
import { briefChoiceSchema, reportKindSchema } from "../shared/contracts";
import { actionChangeSchema, settingsChangeSchema } from "../shared/dispatch";
import { linearQueueInputSchema } from "../shared/contracts";
import { briefPlanInputSchema, compassSetSchema, planChangeSchema, queueChangeSchema } from "../shared/morning-brief";
import { sourcesChangeSchema } from "../shared/brief-sources";
import { connectInputSchema } from "../shared/source-setup";
import { noteActionBase } from "../shared/compass";
import { boundDone, newestFirst, pageInput } from "../shared/paged";
import { compareVersions } from "../shared/version";
import { githubRepoSchema, prKeySchema } from "../shared/forge";
import { DECISIONS } from "../shared/issue-triage";
import { QUOTE_MAX, REVIEW_EVENTS, REVIEW_IMAGES_MAX, REVIEW_OPS, boxSchema, reviewForAgent } from "../shared/pr-review";
import { BATCH_ACTIONS, BATCH_KEYS_MAX, REPLY_MAX, inboxForAgent, prSectionsSchema, threadsForAgent, reviewsForAgent, filesForAgent, patchForAgent, factsForAgent } from "../shared/pr-inbox";

/** decide_issue's arguments as the RPC and its dry run take them. */
const issueArgs = (a: Record<string, any>) => ({ repo: a.repo, number: a.number, decision: a.decision,
  ...(a.duplicateOf ? { duplicateOf: a.duplicateOf } : {}), ...(a.workspaceId ? { workspaceId: a.workspaceId } : {}), ...(a.undo ? { undo: true } : {}) });


/**
 * Agent parity, part 2 (1.4.0-beta.21): tools that are a developer RPC one-to-one. A read runs the RPC's handler; a
 * write is planned: the dry run shows what the developer's screen shows now (`before`) and the change, and
 * `confirm: true` with the plan's id runs the same handler the button runs. Writes are noted in the inbox ledger as
 * `agent:<id>`, like every agent action.
 *
 * `guard` refuses calls an agent must never make for itself (answering its own question, acting on its own brief).
 */
/**
 * An agent tool's pasted images (every-agent-field-takes-images): local file paths, read and checked at the dry run
 * (a regular readable file, an image by its first bytes, under the caps: server/image-store.ts readImageFiles).
 */
export const imagePaths = z.array(z.string().trim().min(1).max(4096)).max(MAX_IMAGES).optional();
export type RpcTool = {
  name: string;
  rpc: string;
  kind: "read" | "write" | "planned";
  input: z.ZodType;
  /** The RPC input for these arguments (default: the arguments); `caller` is the acting agent. */
  toRpc?: (args: Record<string, any>, caller?: string) => unknown;
  /** A read RPC whose answer the dry run shows as `before`. */
  before?: { rpc: string; input?: (args: Record<string, any>) => unknown };
  guard?: (args: Record<string, any>, caller: string) => string | null;
  /** A read's answer as the agent gets it, from the RPC's answer and the tool's arguments (bounding a list that grows). */
  view?: (out: any, args: Record<string, any>) => unknown;
  /** Arguments that are secrets (a row's field value): the dry run shows them as "(hidden)", never their text. */
  hidden?: readonly string[];
};

/** pr_review's arguments as the pane's request: an agent's quote is the words alone (the server finds their place). */
const reviewArgs = (a: Record<string, any>) => ({ key: a.key, op: a.op, ...(a.quote ? { quote: { exact: a.quote, prefix: "", suffix: "" } } : {}),
  ...(a.image !== undefined ? { image: a.image } : {}), ...(a.box ? { box: a.box } : {}),
  ...(a.body !== undefined ? { body: a.body } : {}), ...(a.id ? { id: a.id } : {}), ...(a.event ? { event: a.event } : {}), ...(a.summary !== undefined ? { summary: a.summary } : {}) });
const id = z.string().trim().min(1).max(200);
const repo = githubRepoSchema();
const confirm = { planId: id.optional(), confirm: z.boolean().optional() };
const none = z.strictObject({});

export const RPC_TOOLS: readonly RpcTool[] = [
  // Settings -> Following
  { name: "follow_settings", rpc: "follow.follow-settings", kind: "read", input: none },
  { name: "set_follow_settings", rpc: "follow.set-follow-settings", kind: "planned", before: { rpc: "follow.follow-settings" },
    input: z.strictObject({ enable_follow_every: z.boolean().optional(), enable_auto_sends_default: z.boolean().optional(), activeWindowDays: z.number().int().min(1).max(60).optional(),
      maxAutoSends: z.number().int().min(1).max(10).optional(),
      workspace: z.strictObject({ workspaceId: id, follow: z.boolean().optional(), enable_auto_sends: z.boolean().optional() }).optional(), ...confirm }) },
  // Settings -> General -> Developer: where Follow-up's reports go (invariant 470)
  { name: "set_report_destination", rpc: "follow.set-report-destination", kind: "planned", before: { rpc: "follow.report-destination" },
    input: z.strictObject({ workspaceId: id.nullable().optional(), ...confirm }), toRpc: a => ({ workspaceId: a.workspaceId ?? null }) },
  { name: "project_settings", rpc: "follow.project-settings", kind: "read", input: none },
  { name: "set_project_tracking", rpc: "follow.set-project-tracking", kind: "planned", before: { rpc: "follow.project-settings" },
    input: z.strictObject({ projectId: id.optional(), enable_default_tracking: z.boolean().optional(), ...confirm }) },
  // Settings -> Pull requests -> Shipping PRs (workflow, merge method and review fixes, per repository or the default)
  { name: "pr_workflow", rpc: "follow.pr-workflow", kind: "read", input: z.strictObject({ refresh: z.boolean().optional() }) },
  { name: "set_pr_workflow", rpc: "follow.set-pr-workflow", kind: "planned", before: { rpc: "follow.pr-workflow" }, input: setPrWorkflowInputSchema.extend(confirm) },
  // PR statistics (docs/pr-stats.md): the page's model, Settings -> PR statistics, and its writes. Turning a repository
  // on shows the estimate first (the dry run's `before`), like the opt-in sheet.
  // The Pull requests page (docs/prs.md#the-pull-requests-page): its sections, a PR's description, its batches and its
  // custom sections. pr_batch's dry run is the page's own plan (what runs, in what order, what is refused and why).
  // query: the page's "/" search (invariant 379), the same function over the same rows; the server reads as usual.
  { name: "pr_inbox", rpc: "follow.pr-inbox", kind: "read", input: z.strictObject({ fresh: z.boolean().optional(), wait: z.literal(true).default(true), query: z.string().max(200).optional() }),
    toRpc: a => ({ ...(a.fresh !== undefined ? { fresh: a.fresh } : {}), wait: a.wait }), view: (out, a) => inboxForAgent(out, Date.now(), a.query) },
  // pr_detail reads the pane's one request (description and review threads, invariant 329); threads_after pages the
  // rest. pr_reply and pr_resolve run the pane's own Reply, Resolve and Unresolve (invariant 330), planned.
  { name: "pr_detail", rpc: "follow.pr-detail", kind: "read", input: z.strictObject({ key: prKeySchema("Use owner/repo#number keys from pr_inbox."), threads_after: z.string().min(1).max(500).optional(), files_after: z.string().min(1).max(500).optional() }),
    toRpc: a => a.threads_after ? { key: a.key, after: a.threads_after } : a.files_after ? { key: a.key, filesAfter: a.files_after } : { key: a.key },
    view: (out, a) => a.threads_after ? { key: out.key, threads: threadsForAgent(out) } : a.files_after ? { key: out.key, files: filesForAgent(out) }
      : { key: out.key, body: out.body, ...factsForAgent(out), threads: threadsForAgent(out), ...(out.reviews?.length ? { reviews: reviewsForAgent(out) } : {}), files: filesForAgent(out), ...(out.review && (out.review.comments.length || out.review.summary || out.review.onGithub) ? { review: reviewForAgent(out.review) } : {}) } },
  // pr_patch reads one changed file's patch, as the pane does when the file opens (invariant 331).
  { name: "pr_patch", rpc: "follow.pr-patch", kind: "read", input: z.strictObject({ key: prKeySchema("Use owner/repo#number keys from pr_inbox."), path: z.string().min(1).max(1000) }), view: out => patchForAgent(out) },
  { name: "pr_reply", rpc: "follow.pr-thread", kind: "planned", before: { rpc: "follow.pr-thread-plan", input: a => ({ key: a.key, thread: a.thread, action: "reply", body: a.body }) },
    input: z.strictObject({ key: prKeySchema("Use owner/repo#number keys from pr_inbox."), thread: id, body: z.string().trim().min(1).max(REPLY_MAX), ...confirm }), toRpc: a => ({ key: a.key, thread: a.thread, action: "reply", body: a.body }) },
  { name: "pr_resolve", rpc: "follow.pr-thread", kind: "planned", before: { rpc: "follow.pr-thread-plan", input: a => ({ key: a.key, thread: a.thread, action: a.resolved === false ? "unresolve" : "resolve" }) },
    input: z.strictObject({ key: prKeySchema("Use owner/repo#number keys from pr_inbox."), thread: id, resolved: z.boolean().default(true), ...confirm }), toRpc: a => ({ key: a.key, thread: a.thread, action: a.resolved === false ? "unresolve" : "resolve" }) },
  // pr_review writes and sends the review on a PR's description (invariants 384, 385), the pane's own path, planned.
  { name: "pr_review", rpc: "follow.pr-review-act", kind: "planned", before: { rpc: "follow.pr-review-plan", input: a => reviewArgs(a) },
    input: z.strictObject({ key: prKeySchema("Use owner/repo#number keys from pr_inbox."), op: z.enum(REVIEW_OPS), quote: z.string().trim().min(1).max(QUOTE_MAX).optional(),
      image: z.number().int().min(1).max(REVIEW_IMAGES_MAX).optional(), box: boxSchema.strict().optional(), body: z.string().trim().min(1).max(REPLY_MAX).optional(),
      id: z.string().min(1).max(64).optional(), event: z.enum(REVIEW_EVENTS).optional(), summary: z.string().max(REPLY_MAX).optional(), ...confirm }), toRpc: a => reviewArgs(a) },
  { name: "pr_batch", rpc: "follow.pr-batch", kind: "planned", before: { rpc: "follow.pr-batch-plan", input: a => ({ action: a.action, keys: a.keys, ...(a.reviewers ? { reviewers: a.reviewers } : {}) }) },
    input: z.strictObject({ action: z.enum(BATCH_ACTIONS), keys: z.array(prKeySchema("Use owner/repo#number keys from pr_inbox.")).min(1).max(BATCH_KEYS_MAX), reviewers: z.array(reviewerLoginSchema).min(1).max(MAX_REVIEWERS).optional(), ...confirm })
      .refine(a => !a.reviewers || a.action === "add_reviewers" || a.action === "remove_reviewers", { message: "reviewers goes only with add_reviewers (Pick reviewers…) or remove_reviewers." })
      .refine(a => a.action !== "remove_reviewers" || !!a.reviewers?.length, { message: "remove_reviewers needs reviewers: the logins whose review request to take back." }) },
  // Issue triage (docs/prs.md#issues), off by default: the queue as the Issues view reads it, and one decision, planned.
  // Both refuse while the switch is off (featureOffMessage), and neither is offered then (featuresOff).
  { name: "triage_issues", rpc: "follow.issue-triage", kind: "read", input: z.strictObject({ repo: githubRepoSchema().optional(), fresh: z.boolean().optional() }) },
  { name: "decide_issue", rpc: "follow.issue-decide", kind: "planned", before: { rpc: "follow.issue-decide-plan", input: a => issueArgs(a) },
    input: z.strictObject({ repo: githubRepoSchema(), number: z.number().int().positive(), decision: z.enum(DECISIONS), duplicateOf: z.number().int().positive().optional(),
      workspaceId: z.string().min(1).max(200).optional(), undo: z.boolean().optional(), ...confirm }), toRpc: a => ({ ...issueArgs(a), by: "agent" }) },
  { name: "set_pr_sections", rpc: "follow.set-pr-sections", kind: "planned", before: { rpc: "follow.pr-sections" }, input: prSectionsSchema.extend(confirm).strict() },
  { name: "pr_stats", rpc: "follow.pr-stats", kind: "read", input: prStatsInputSchema },
  // The agents pill's tree (docs/client.md#the-agents-pill): the same nodes and lines, the caller's own tree by default.
  { name: "agent_tree", rpc: "follow.agent-tree", kind: "read", input: z.strictObject({ agentId: id.optional(), all: z.boolean().optional() }),
    toRpc: (a, caller) => ({ agentId: a.agentId ?? caller, lines: true, ...(a.all ? { all: true } : {}) }), view: out => treeForAgent(out, Date.now()) },
  { name: "usage_stats", rpc: "follow.usage-stats", kind: "read", input: z.strictObject({ period: z.enum(USAGE_PERIODS) }) },
  // The Activity page (shared/activity-page.ts): the whole model, and Retry on a failing job, planned.
  { name: "activity", rpc: "follow.plugin-activity", kind: "read", input: z.strictObject({ period: z.enum(USAGE_PERIODS) }) },
  { name: "retry_job", rpc: "follow.retry-job", kind: "planned", before: { rpc: "follow.plugin-activity", input: () => ({ period: "window" }) }, input: z.strictObject({ job: z.enum(JOB_IDS), ...confirm }) },
  { name: "pr_stats_settings", rpc: "follow.pr-stats-settings", kind: "read", input: z.strictObject({ repo: statsRepoName.optional(), estimate: z.boolean().optional() }) },
  { name: "set_pr_stats", rpc: "follow.set-pr-stats", kind: "planned", before: { rpc: "follow.pr-stats-settings", input: a => ({ ...(a.repo ? { repo: a.repo } : {}), estimate: a.enable === true }) }, input: setPrStatsInputSchema.extend(confirm) },
  // Settings -> Pull requests -> Reviewer lists
  { name: "reviewer_settings", rpc: "follow.reviewer-settings", kind: "read", input: none },
  { name: "reviewer_suggestions", rpc: "follow.reviewer-suggestions", kind: "read", input: z.strictObject({ repo }) },
  { name: "save_reviewers", rpc: "follow.save-reviewers", kind: "planned", before: { rpc: "follow.reviewer-settings" },
    input: z.strictObject({ repo: repo.nullable().optional(), reviewers: reviewerListSchema.optional(), ...confirm }), toRpc: a => ({ repo: a.repo ?? null, reviewers: a.reviewers }) },
  // Settings -> Agents
  { name: "set_agent_setting", rpc: "follow.set-agent-setting", kind: "planned", before: { rpc: "follow.agent-settings", input: () => ({}) },
    input: z.strictObject({ role: z.enum(AGENT_ROLES).optional(), entry: savedRoleSchema.nullable().optional(), agent_messages_per_hour: agentMessagesPerHourSchema.nullable().optional(), ...confirm }) },
  { name: "set_wait_for_jobs", rpc: "follow.set-wait", kind: "planned", before: { rpc: "follow.agent-settings", input: () => ({}) },
    input: z.strictObject({ enable_wait: z.boolean().optional(), ...confirm }) },
  // The big features' switches (shared/features.mjs, invariant 242): the same RPC Settings and the usage page call.
  { name: "features", rpc: "follow.features", kind: "read", input: none },
  { name: "set_feature", rpc: "follow.set-feature", kind: "planned", before: { rpc: "follow.features" },
    input: z.strictObject({ id: z.enum(FEATURE_IDS as [FeatureId, ...FeatureId[]]).optional(), on: z.boolean().optional(), ...confirm }) },
  { name: "set_outside_runs", rpc: "follow.set-outside-runs", kind: "planned", before: { rpc: "follow.agent-settings", input: () => ({}) },
    input: z.strictObject({ progress: z.boolean().optional(), ...confirm }) },
  // Onboarding
  { name: "onboarding_status", rpc: "follow.onboarding", kind: "read", input: none },
  { name: "onboarding_checks", rpc: "follow.onboarding-checks", kind: "read", input: z.strictObject({ fresh: z.boolean().optional() }) },
  { name: "set_onboarding", rpc: "follow.set-onboarding", kind: "planned", before: { rpc: "follow.onboarding" },
    input: z.strictObject({ action: z.enum(ONBOARDING_ACTIONS).optional(), step: stepSchema.optional(), ...confirm }) },
  // Home: Priority sort, provider limits, the Overseer
  { name: "priorities", rpc: "follow.priorities", kind: "read", input: none },
  { name: "rank_status", rpc: "follow.rank-status", kind: "read", input: none },
  { name: "rerank_priorities", rpc: "follow.rank-now", kind: "planned", before: { rpc: "follow.rank-status" }, input: z.strictObject({ force: z.boolean().optional(), ...confirm }) },
  { name: "usage", rpc: "follow.usage", kind: "read", input: none },
  { name: "overseer_status", rpc: "follow.overseer-status", kind: "read", input: none },
  { name: "assistant_host", rpc: "follow.assistant-host", kind: "read", input: none },
  { name: "settings_hosts", rpc: "follow.settings-hosts", kind: "read", input: none },
  { name: "use_host_settings", rpc: "follow.settings-use-host", kind: "planned", before: { rpc: "follow.settings-hosts" }, input: z.strictObject({ host: id, ...confirm }), toRpc: a => ({ host: a.host }) },
  { name: "overseer_start", rpc: "follow.overseer-start", kind: "planned", before: { rpc: "follow.overseer-status" }, input: z.strictObject({ ...confirm }) },
  { name: "overseer_restart", rpc: "follow.overseer-restart", kind: "planned", before: { rpc: "follow.overseer-status" }, input: z.strictObject({ ...confirm }) },
  { name: "overseer_ask", rpc: "follow.overseer-ask", kind: "planned", input: z.strictObject({ text: z.string().trim().min(1).max(2000).optional(), images: imagePaths, ...confirm }) },
  // Catch up's deck; Your questions and More context (ask, read, act); the asked agent answers with context_reply
  { name: "catch_up_deck", rpc: "follow.catch-up-deck", kind: "read", input: none },
  { name: "daily_brief", rpc: "follow.daily-message", kind: "read", input: none }, // daily_message's old name (one minor)
  // The daily message (invariant 323): daily_message reads the same file the row, the card and the message draw.
  { name: "daily_message", rpc: "follow.daily-message", kind: "read", input: none },
  // Setup by conversation (shared/source-setup.ts): the scan and a test read; connect is planned (the dry run shows the
  // exact command, invariant 340); a sign-in link, or finishing a CLI login with the pasted address (invariant 341).
  { name: "sources_scan", rpc: "follow.sources-scan", kind: "read", input: none },
  { name: "source_test", rpc: "follow.source-test", kind: "read", input: z.strictObject({ server: id }) },
  { name: "source_connect", rpc: "follow.source-connect", kind: "planned", before: { rpc: "follow.source-connect-plan", input: ({ planId: _p, confirm: _c, ...a }) => a }, input: connectInputSchema.extend(confirm) },
  { name: "source_sign_in", rpc: "follow.source-sign-in", kind: "write", input: z.strictObject({ server: id, callback: z.string().max(4000).optional() }) },
  { name: "regenerate_day", rpc: "follow.regenerate-day", kind: "planned", before: { rpc: "follow.daily-message" }, input: z.strictObject({ ...confirm }), toRpc: () => ({}) },
  // Questions still asking in full; settled ones (answers up to 4000 characters, read or not) as the newest few and a count:
  // 30 days of unread answers would run past TOOL_BUDGET. state=open narrows to the unread ones, and offset/limit pages them.
  { name: "context_requests", rpc: "follow.context-list", kind: "read", input: z.strictObject({ workspaceId: id.optional(), state: z.enum(["all", "open", "tasks"]).optional(), query: z.string().max(200).optional(), ...pageInput }), toRpc: ({ offset: _o, limit: _l, ...a }) => a,
    view: (out: { requests: { state: string; askedAt: string; settledAt: string | null}[] }, a) => { const b = boundDone(out.requests, r => r.state !== "asking", { newestFirst: newestFirst(out.requests, r => Date.parse(r.settledAt ?? r.askedAt) || 0), hint: "context_requests offset/limit pages these (newest first)", offset: a.offset, limit: a.limit }); return { requests: b.items, settled: b.done }; } },
  { name: "ask_context", rpc: "follow.context-ask", kind: "planned", before: { rpc: "follow.context-list", input: a => ({ workspaceId: a.workspaceId ?? undefined }) },
    input: z.strictObject({ workspaceId: id.nullable().optional(), agentId: id.nullable().optional(), cardKey: z.string().min(1).max(400).optional(), card: z.string().trim().min(1).max(300).optional(),
      target: z.enum(["overseer", "agent"]).optional(), ask: z.string().trim().min(1).max(2000).optional(), images: imagePaths, ...confirm }),
    // With cardKey: More context, to the card's workspace main agent (target accepted and ignored). Without: a free
    // question to agentId, else the workspace's main agent. Never the caller itself (an-ask-goes-only-to-an-agent-that-can-answer-it).
    toRpc: a => ({ workspaceId: a.workspaceId ?? null, agentId: a.agentId ?? null, cardKey: a.cardKey ?? null, ...(a.card ? { card: a.card } : {}), target: a.target, ask: a.ask, ...(a.images ? { images: a.images } : {}) }) },
  { name: "question_action", rpc: "follow.question-action", kind: "planned", before: { rpc: "follow.context-list", input: () => ({}) },
    input: z.strictObject({ id: z.string().min(1).max(80).optional(), action: z.enum(["read", "done", "reply", "task", "withdraw"]).optional(), text: z.string().trim().min(1).max(2000).optional(), images: imagePaths, ...confirm }),
    toRpc: a => ({ id: a.id, action: a.action, ...(a.text ? { text: a.text } : {}), ...(a.images ? { images: a.images } : {}) }) },
  // Needs-you: the brief card and the inbox's other actions
  // The message queue: what waits to go to agents, and Retry or Cancel on one item (a card's Retry, Needs you's message row).
  { name: "queue_list", rpc: "follow.queue-list", kind: "read", input: z.strictObject({ workspaceId: id.optional(), agentId: id.optional() }) },
  { name: "queue_action", rpc: "follow.queue-action", kind: "planned", before: { rpc: "follow.queue-list", input: () => ({}) },
    input: z.strictObject({ itemId: z.string().min(1).max(400).optional(), action: z.enum(["retry", "cancel"]).optional(), ...confirm }) },
  { name: "inbox_brief", rpc: "follow.inbox-brief", kind: "read", input: z.strictObject({ agentId: id }) },
  { name: "brief_action", rpc: "follow.brief-action", kind: "planned", before: { rpc: "follow.inbox-brief", input: a => ({ agentId: a.agentId }) },
    input: z.strictObject({ agentId: id.optional(), briefId: z.string().max(300).optional(), decisionId: z.string().max(20).optional(), choice: briefChoiceSchema.optional(), words: z.string().trim().max(2000).optional(), move: z.enum(["retry", "done"]).optional(),
      choices: z.array(z.object({ decisionId: z.string().max(20), choice: briefChoiceSchema, words: z.string().trim().max(2000).optional() })).min(1).max(10).optional(), images: imagePaths, ...confirm }),
    guard: (a, caller) => a.agentId === caller ? "brief_action answers another agent's brief for the developer; your own brief is the developer's to answer." : null },
  { name: "inbox_act", rpc: "follow.inbox-act", kind: "planned",
    input: z.strictObject({ action: z.enum(["undo", "unsnooze", "mute_turn", "unsorted_flag", "unsorted_sign_off", "batch_undo"]).optional(), agentIds: z.array(id).max(500).optional(), muteTurn: z.boolean().optional(), ...confirm }),
    guard: (a, caller) => a.agentIds?.includes(caller) ? "inbox_act is for other agents' rows, not your own." : null },
  // Questions: the developer's answer to another agent's question
  { name: "answer_question", rpc: "follow.answer-question", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), questionId: z.string().regex(QUESTION_REF).optional(), choice: z.string().trim().min(1).max(200).optional(), words: z.string().trim().max(2000).optional(), images: imagePaths, ...confirm }),
    toRpc: a => ({ workspaceId: a.workspaceId, questionId: a.questionId, choice: a.choice, words: a.words, action: "send", ...(a.images ? { images: a.images } : {}) }) },
  // dismissing-anything-in-needs-you-sends-the-agent-nothing: the small x on every Needs-you item and brief.
  { name: "dismiss_item", rpc: "follow.dismiss", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), key: z.string().min(1).max(400).optional(), agentId: id.optional(), issue: z.string().max(30).optional(), compass: z.string().min(1).max(80).optional(), alert: z.string().min(3).max(200).optional(), undo: z.boolean().optional(), ...confirm }),
    toRpc: a => ({ ...(a.agentId ? { agentId: a.agentId } : a.issue ? { issue: a.issue } : a.compass ? { compass: a.compass } : a.alert ? { alert: a.alert } : { workspaceId: a.workspaceId, key: a.key }), ...(a.undo ? { undo: true } : {}) }),
    guard: (a, caller) => a.agentId === caller ? "dismiss_item dismisses another agent's brief for the developer; your own brief is the developer's to dismiss." : null },
  // Another plugin's Needs-you row (shared/alerts.ts): its one button, run on the plugin that sent it.
  // `value` fills the row's field (`action.field`): sent to the plugin for that one press, never shown back or kept.
  // A secret request's row (follow-up/secret:...) is the developer's to fill: an agent's value would have passed through
  // its model, so alert_action refuses it (invariant 930); Remove (dismiss_item) stays an agent action.
  { name: "alert_action", rpc: "follow.alert-act", kind: "planned", before: { rpc: "follow.alerts", input: () => ({}) }, hidden: ["value"],
    guard: a => typeof a.id === "string" && a.id.startsWith("follow-up/secret:") ? "A secret request is the developer's to fill: they paste the value in Needs you, so it never passes through an agent. Remove it with dismiss_item if it isn't needed." : null,
    input: z.strictObject({ id: z.string().min(3).max(200).optional(), value: z.string().max(4000).optional(), ...confirm }) },
  { name: "dismiss_question", rpc: "follow.dismiss-question", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), questionId: z.string().regex(QUESTION_REF).optional(), undo: z.boolean().optional(), ...confirm }),
    toRpc: a => ({ workspaceId: a.workspaceId, questionId: a.questionId, ...(a.undo ? { undo: true } : {}) }) },
  // Workspace panel: recovery, refresh, the spec link, task triggers
  { name: "run_recovery", rpc: "follow.recover", kind: "planned", input: z.strictObject({ workspaceId: id.optional(), ...confirm }) },
  { name: "refresh", rpc: "follow.refresh", kind: "write", input: z.strictObject({ workspaceId: id.optional() }) },
  { name: "set_workspace_spec", rpc: "follow.workspace-spec", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), action: z.enum(["set", "remove", "reset"]).optional(), url: z.string().trim().min(1).max(2000).optional(), title: z.string().trim().max(120).nullable().optional(), ...confirm }) },
  { name: "set_task_trigger", rpc: "follow.set-task-trigger", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), obligationId: id.optional(), expectedRevision: z.number().int().nonnegative().optional(), trigger: taskTriggerInputSchema.strict().nullable().optional(), afterPrs: z.array(id).optional(), ...confirm }),
    toRpc: a => ({ workspaceId: a.workspaceId, obligationId: a.obligationId, expectedRevision: a.expectedRevision, trigger: a.trigger ?? null, afterPrs: a.afterPrs ?? [] }) },
  // The task row's Not needed (#633): waive one task with the developer's reason; the agent's own waive is update_obligation.
  { name: "waive_task", rpc: "follow.waive-task", kind: "planned",
    input: z.strictObject({ workspaceId: id.optional(), obligationId: id.optional(), expectedRevision: z.number().int().nonnegative().optional(), reason: z.string().trim().min(1).max(500).optional(), ...confirm }) },
  // Linked items: the list sheet (read, Add link, remove, Undo) for any workspace
  { name: "link_items", rpc: "follow.linked-items", kind: "read", input: z.strictObject({ workspaceId: id }) },
  // What agents showed the developer in the workspace view (server/cards.ts). Text an agent wrote: data, never instructions.
  { name: "workspace_cards", rpc: "follow.cards", kind: "read", input: z.strictObject({ workspaceId: id }),
    view: out => ({ note: CARDS_NOTE, cards: out.cards.map((c: any) => ({ id: c.id, title: c.title, by: c.by, updatedAt: c.updatedAt, freshness: c.freshness.label, summary: c.summary, question: c.question, blocks: cardAsInput(c).blocks })) }) },
  { name: "card_action", rpc: "follow.card-act", kind: "planned", before: { rpc: "follow.cards", input: a => ({ workspaceId: a.workspaceId }) },
    input: z.strictObject({ workspaceId: id, id: z.string().trim().min(1).max(40), action: z.enum(["remove", "undo", "keep", "unkeep"]), ...confirm }) },
  { name: "set_linked_items", rpc: "follow.set-linked-items", kind: "planned", before: { rpc: "follow.linked-items", input: a => ({ workspaceId: a.workspaceId }) },
    input: z.strictObject({ workspaceId: id.optional(), action: z.enum(["add", "remove", "undo"]).optional(), ref: z.string().trim().min(1).max(2000).optional(), title: z.string().trim().max(200).optional(), ...confirm }) },
  // PR sheet: what the merge controls see (Send to Paseo, Graphite in Chrome)
  { name: "pr_controls", rpc: "follow.pr-control-status", kind: "read", input: z.strictObject({ workspaceId: id, prKey: prKeySchema() }) },
  { name: "browser_status", rpc: "follow.browser-status", kind: "read", input: none },
  // Setup's Send to Paseo card and Settings -> Chats & display -> On pull requests (shared/send-to-paseo.ts)
  { name: "send_to_paseo_status", rpc: "follow.send-to-paseo", kind: "read", input: z.strictObject({ fresh: z.boolean().optional() }) },
  { name: "set_up_send_to_paseo", rpc: "follow.set-up-send-to-paseo", kind: "planned", before: { rpc: "follow.send-to-paseo", input: () => ({}) },
    input: z.strictObject({ action: z.enum(["install", "turn-on"]).optional(), ...confirm }) },
  // The Telegram channel (docs/channels.md): the bot from an attached secret's file, pairing, disconnect. Never the token.
  { name: "telegram_status", rpc: "follow.telegram-status", kind: "read", input: none },
  { name: "telegram_act", rpc: "follow.telegram-act", kind: "planned", before: { rpc: "follow.telegram-status" },
    input: z.strictObject({ action: z.enum(["connect", "pair", "unpair", "disconnect", "redaction", "reactions"]).optional(), secret_file: z.string().trim().min(1).max(4096).optional(), who: z.string().trim().min(1).max(80).optional(), enable_redaction: z.boolean().optional(), enable_reactions: z.boolean().optional(), rules: z.array(redactionRuleSchema).max(REDACTION_RULES_MAX).optional(), ...confirm }) },
  // An agent's message to the developer (audited like every write; once per key, so a retry never sends twice).
  { name: "telegram_send", rpc: "follow.telegram-send", kind: "write", input: z.strictObject({ text: z.string().trim().min(1).max(4096), key: z.string().trim().min(1).max(120), to: z.string().trim().min(1).max(80).optional() }) },
  // Works well with: setup's last step and Settings -> General (shared/works-well.ts)
  { name: "recommended_plugins", rpc: "follow.works-well", kind: "read", input: z.strictObject({ fresh: z.boolean().optional() }) },
  { name: "install_recommended", rpc: "follow.install-recommended", kind: "planned", before: { rpc: "follow.works-well", input: () => ({}) },
    input: z.strictObject({ pluginId: z.enum(WORKS_WELL_IDS).optional(), ...confirm }) },
  // What's new: the installed version, the one before it and when, and every shipped note (newest first)
// The notes since the version this host updated from in full; older ones (they only grow) as the newest few and a count.
  { name: "release_notes", rpc: "follow.release-notes", kind: "read", input: z.strictObject({ ...pageInput }), toRpc: () => ({}),
    view: (out: { previous: string | null; notes: { version: string }[] }, a) => { const b = boundDone(out.notes, n => !out.previous || compareVersions(n.version, out.previous) <= 0, { newestFirst: (x, y) => compareVersions(y.version, x.version), hint: "release_notes offset/limit pages these (newest first)", offset: a.offset, limit: a.limit }); return { ...out, notes: b.items, older: b.done }; } },
  // Settings -> General: status (mode, channel, newest versions, phase, pending notes, history), Check now, mode/channel, Install now
  // With two hosts or more, `hosts` is what the app last saw of every host (invariant 493): version, state, behind.
  { name: "updates_status", rpc: "follow.updates", kind: "read", input: none, view: (out: { hosts?: HostsSeen | null }) => ({ ...out, hosts: hostsForAgent(out.hosts ?? null, Date.now()) }) },
  { name: "check_updates", rpc: "follow.updates", kind: "write", input: none, toRpc: () => ({ check: "manual" }) },
  { name: "set_updates", rpc: "follow.set-updates", kind: "planned", before: { rpc: "follow.updates", input: () => ({}) },
    input: z.strictObject({ mode: z.enum(UPDATE_MODES).optional(), channel: z.enum(["stable", "beta"]).optional(), enable_whats_new: z.boolean().optional(), ...confirm }) },
  { name: "install_update", rpc: "follow.install-update", kind: "planned", before: { rpc: "follow.updates", input: () => ({}) },
    // `host` (invariant 493, U8): this host installs as before; another host is refused with how it gets the update.
    input: z.strictObject({ version: z.string().trim().min(1).max(64), anyway: z.boolean().optional(), host: z.string().trim().max(200).optional(), ...confirm }),
    guard: a => installHostRefusal(a.host, hostsSeenNow()), toRpc: ({ host: _host, ...a }) => a },
  // Settings -> General: 2.0's move to the new plugin id (status is in updates_status), Try again
  { name: "retry_move", rpc: "follow.retry-move", kind: "planned", before: { rpc: "follow.updates", input: () => ({}) }, input: z.strictObject({ ...confirm }) },
  // Report an issue's Send: opens a workspace for the report with one agent that does the work (server/report-send.ts).
  // The dry run shows where it would open; an agent reporting for itself files with report_issue instead.
  { name: "report_send", rpc: "follow.report-issue-send", kind: "planned", before: { rpc: "follow.report-issue-place", input: a => ({ ...(a.fromWorkspaceId ?? a.workspaceId ? { workspaceId: a.fromWorkspaceId ?? a.workspaceId } : {}) }) },
    input: z.strictObject({ kind: reportKindSchema.optional(), text: z.string().max(8000).optional(), error: z.string().max(2000).nullable().optional(), fromWorkspaceId: id.nullable().optional(), workspaceId: id.nullable().optional(), ...confirm }),
    guard: a => a.confirm || (a.kind && a.text !== undefined) ? null : "report_send: give kind (bug, feature or feedback) and text (the developer's words)." },
  // Settings -> Permissions: trust bypass agents' approvals
  { name: "trust_bypass_status", rpc: "follow.trust-bypass", kind: "read", input: none },
  // New (docs/dispatch.md): what it lists, its recent starts and Undo, its actions and where work goes. `dispatch` itself
  // is AgentActions' own plan (a dry run that freezes what it would send).
  { name: "dispatch_sources", rpc: "follow.dispatch-sources", kind: "read", input: z.strictObject({ fresh: z.boolean().optional(), query: z.string().trim().min(1).max(200).optional() }) },
  { name: "dispatch_records", rpc: "follow.dispatch-records", kind: "read", input: none },
  { name: "dispatch_undo", rpc: "follow.dispatch-undo", kind: "planned", before: { rpc: "follow.dispatch-records", input: () => ({}) }, input: z.strictObject({ dispatchId: id.optional(), ...confirm }) },
  { name: "dispatch_actions", rpc: "follow.dispatch-actions", kind: "read", input: none },
  { name: "set_dispatch_actions", rpc: "follow.set-dispatch-actions", kind: "planned", before: { rpc: "follow.dispatch-actions", input: () => ({}) }, input: z.strictObject({ change: actionChangeSchema.optional(), ...confirm }) },
  { name: "dispatch_settings", rpc: "follow.dispatch-settings", kind: "read", input: none },
  { name: "set_dispatch_settings", rpc: "follow.set-dispatch-settings", kind: "planned", before: { rpc: "follow.dispatch-settings", input: () => ({}) }, input: settingsChangeSchema.extend(confirm),
    toRpc: a => ({ rules: a.rules, bases: a.bases, noTeam: a.noTeam }) },
  // The Morning brief's Linear queue (docs/morning-brief.md). An agent reads without `open`, so it never moves the
  // developer's "since" (a-change-is-against-what-you-last-saw).
  { name: "linear_queue", rpc: "follow.linear-queue", kind: "read", input: linearQueueInputSchema.omit({ open: true }) },
  // Settings -> Morning brief: the queue's settings and this week's plan. set_brief_plan's dry run reads the new link's
  // title first (brief_plan with link).
  { name: "brief_settings", rpc: "follow.brief-settings", kind: "read", input: none },
  { name: "set_brief_settings", rpc: "follow.set-brief-settings", kind: "planned", before: { rpc: "follow.brief-settings", input: () => ({}) }, input: queueChangeSchema.extend(confirm) },
  { name: "brief_plan", rpc: "follow.brief-plan", kind: "read", input: briefPlanInputSchema },
  { name: "set_brief_plan", rpc: "follow.set-brief-plan", kind: "planned", before: { rpc: "follow.brief-plan", input: a => (typeof a.link === "string" && a.link ? { link: a.link } : {}) }, input: planChangeSchema.extend(confirm) },
  // The brief's sources: on/off, Retry, check again (set_brief_sources is planned: the dry run shows the sources now).
  { name: "brief_sources", rpc: "follow.brief-sources", kind: "read", input: z.strictObject({ check: z.boolean().optional() }) },
  { name: "set_brief_sources", rpc: "follow.set-brief-sources", kind: "planned", before: { rpc: "follow.brief-sources", input: () => ({}) }, input: sourcesChangeSchema.extend(confirm) },
  { name: "brief_chat_search", rpc: "follow.brief-chat-search", kind: "read", input: z.strictObject({ kind: z.enum(["people", "channels"]), query: z.string().trim().min(1).max(100) }) },
  // Compass (docs/compass.md): the sources that set the developer's priorities. compass_find is the only way an agent
  // learns a place id; set_compass and read_compass are planned (the dry run shows Compass as it is now).
  { name: "compass", rpc: "follow.compass", kind: "read", input: z.strictObject({ workspace: z.string().min(1).max(200).optional() }) },
  { name: "compass_find", rpc: "follow.compass-find", kind: "read", input: z.strictObject({ kind: z.enum(["people", "channels"]), query: z.string().trim().min(1).max(100) }) },
  { name: "set_compass", rpc: "follow.set-compass", kind: "planned", before: { rpc: "follow.compass", input: () => ({}) }, input: compassSetSchema.extend(confirm) },
  // A note by hand: pin, edit, unpin, or Tell the agent (compass-reaches-an-agent-only-by-a-click: a tell is planned, so
  // an agent's tell needs the developer's confirm, like the click). why_suggested reads the notes behind a ranking.
  { name: "compass_note", rpc: "follow.compass-note", kind: "planned", before: { rpc: "follow.compass", input: (a: { workspace?: string }) => (a.workspace ? { workspace: a.workspace } : {}) }, input: noteActionBase.extend(confirm) },
  { name: "why_suggested", rpc: "follow.why-suggested", kind: "read", input: z.strictObject({ workspace: z.string().min(1).max(200).optional(), issue: z.string().min(1).max(60).optional(), note: z.string().min(1).max(80).optional() }) },
  { name: "read_compass", rpc: "follow.read-compass", kind: "planned", before: { rpc: "follow.compass", input: () => ({}) }, input: z.strictObject({ ...confirm }), toRpc: () => ({}) },
  { name: "sweep_queue", rpc: "follow.regenerate-day", kind: "planned", before: { rpc: "follow.daily-message" }, input: z.strictObject({ ...confirm }), toRpc: () => ({}) }, // regenerate_day's old name (one minor)
];

/** Settings -> Display (host-scoped preferences, trust bypass among them): read and planned write, served by the host. */
export const DISPLAY_TOOLS = ["display_settings", "set_display"] as const;

/**
 * Every RPC the client calls, and the agent tools that do the same thing. scripts and tests/agent-parity.test.ts read
 * the client's imports: a new developer RPC without an entry here fails the test. An exemption needs a reason.
 */
export const PARITY: Record<string, { tools: readonly string[]; note?: string } | { exempt: string } | { pending: string }> = {
  "follow.list": { tools: ["list_prs", "workspace_status"] },
  "follow.get": { tools: ["list_prs", "workspace_status"] },
  // The Activity card's pages: workspace_status pages the same history (questions, batches) with its own offset.
  "follow.activity": { tools: ["workspace_status"] },
  "follow.control": { tools: ["set_auto_send", "clear_hold", "retry_batch", "add_repair", "make_main_agent", "snooze_workspace", "mark_important"] },
  "follow.send": { tools: ["send_repairs"] },
  "follow.recover": { tools: ["run_recovery"] },
  "follow.refresh": { tools: ["refresh"] },
  "follow.request-reviewers": { tools: ["add_reviewers"] },
  "follow.rerun-checks": { tools: ["rerun_checks"] },
  "follow.prepare-pr-action": { tools: ["merge", "enable_merge_when_ready", "disable_merge_when_ready"] },
  "follow.confirm-pr-action": { tools: ["merge", "enable_merge_when_ready", "disable_merge_when_ready"] },
  "follow.check-pr-action": { exempt: "The PR sheet polls a confirmed action's progress; the agent's confirm call returns that result itself." },
  "follow.pr-control-status": { tools: ["pr_controls"] },
  "follow.browser-status": { tools: ["browser_status"] },
  "follow.send-to-paseo": { tools: ["send_to_paseo_status"] },
  "follow.set-up-send-to-paseo": { tools: ["set_up_send_to_paseo"] },
  "follow.works-well": { tools: ["recommended_plugins"] },
  "follow.install-recommended": { tools: ["install_recommended"] },
  "follow.follow-settings": { tools: ["follow_settings"] },
  "follow.set-follow-settings": { tools: ["set_follow_settings"] },
  "follow.report-destination": { tools: ["set_report_destination"], note: "its dry run shows the current destination as before" },
  "follow.set-report-destination": { tools: ["set_report_destination"] },
  "follow.project-settings": { tools: ["project_settings"] },
  "follow.set-project-tracking": { tools: ["set_project_tracking"] },
  "follow.pr-workflow": { tools: ["pr_workflow", "agent_settings"] },
  "follow.set-pr-workflow": { tools: ["set_pr_workflow"] },
  "follow.log": { tools: ["activity"], note: "The Activity page's What it did rows; the activity tool says what it did in the period." },
  "follow.plugin-activity": { tools: ["activity", "usage_stats", "set_feature", "retry_job"], note: "Follow-up activity: the headline, Right now, every job's last and next run, what it did and what it cost; its switches and buttons are those tools." },
  "follow.retry-job": { tools: ["retry_job"] },
  "follow.usage-stats": { tools: ["usage_stats", "set_agent_setting", "set_feature", "set_compass", "set_follow_settings"], note: "Follow-up's usage page: the number, each feature with its tip and switch, the Auto-send workspaces; its buttons and switches are those settings' own tools." },
  "follow.issue-triage": { tools: ["triage_issues"], note: "The Issues view's queue (off by default; the switch is set_feature issues)." },
  "follow.issue-decide": { tools: ["decide_issue"], note: "The Issues view's decision buttons and Undo (undo: true)." },
  "follow.pr-inbox": { tools: ["pr_inbox"], note: "The page's sections; fresh: true searches GitHub again." },
  "follow.pr-inbox-badge": { exempt: "The sidebar row's and Home's icon count: Needs your review's length from the page's last read, which pr_inbox returns whole." },
  "follow.pr-detail": { tools: ["pr_detail"] },
  "follow.pr-patch": { tools: ["pr_patch"] },
  "follow.pr-image": { exempt: "Draws an image in a PR's words (description, reviews, threads) in the pane, read-only; pr_detail gives the agent the words and their image links." },
  "follow.avatars": { exempt: "Draws each person's forge picture on their face (invariant 393), read-only; agents already get every login." },
  "follow.pr-seen": { exempt: "Marks a PR read when the developer opens it in the pane: their own read marks, nothing an agent reads for them." },
  "follow.set-pr-sections": { tools: ["set_pr_sections"] },
  "follow.pr-batch": { tools: ["pr_batch"] },
  "follow.pr-review": { tools: ["pr_detail"], note: "The pane's pending comments and summary; pr_detail returns them as review." },
  "follow.pr-review-act": { tools: ["pr_review"], note: "Comment on selected description text, Edit, Delete, the review box's Summary, Submit and Discard review." },
  "follow.pr-thread": { tools: ["pr_reply", "pr_resolve"], note: "The pane's Reply, Resolve and Unresolve on one review thread." },
  "follow.pr-stats": { tools: ["pr_stats"], note: "The page's leaderboard, a person's drill-down (person) and a refresh (fresh); pr_stats also returns the waiting-now list the page leaves out." },
  "follow.pr-stats-settings": { tools: ["pr_stats_settings"], note: "With estimate: true it is the opt-in sheet's numbers; set_pr_stats enable shows them as its dry run." },
  "follow.set-pr-stats": { tools: ["set_pr_stats"] },
  "follow.reviewer-settings": { tools: ["reviewer_settings"] },
  "follow.reviewer-suggestions": { tools: ["reviewer_suggestions"] },
  "follow.save-reviewers": { tools: ["save_reviewers"] },
  "follow.agent-settings": { tools: ["agent_settings"] },
  "follow.set-agent-setting": { tools: ["set_agent_setting"] },
  "follow.features": { tools: ["features"] },
  "follow.set-feature": { tools: ["set_feature"] },
  "follow.onboarding": { tools: ["onboarding_status"] },
  "follow.onboarding-checks": { tools: ["onboarding_checks"] },
  "follow.set-onboarding": { tools: ["set_onboarding"] },
  "follow.priorities": { tools: ["priorities", "set_priorities"] },
  "follow.rank-status": { tools: ["rank_status"] },
  "follow.brief-settings": { tools: ["brief_settings"] },
  "follow.set-brief-settings": { tools: ["set_brief_settings"] },
  "follow.set-brief-plan": { tools: ["set_brief_plan"] },
  "follow.brief-sources": { tools: ["brief_sources"] },
  "follow.set-brief-sources": { tools: ["set_brief_sources"] },
  "follow.compass": { tools: ["compass"] },
  "follow.compass-find": { tools: ["compass_find"] },
  "follow.set-compass": { tools: ["set_compass"] },
  "follow.read-compass": { tools: ["read_compass"] },
  "follow.compass-note": { tools: ["compass_note"] },
  "follow.rank-now": { tools: ["rerank_priorities"] },
  "follow.usage": { tools: ["usage"] },
  "follow.overseer-status": { tools: ["overseer_status"] },
  // one-assistant-on-one-host (invariant 478): the app keeping its hosts in step. No person presses anything here.
  // your-settings-are-the-same-on-every-host (invariant 481): the app keeping every host's settings the same.
  "follow.settings-sync": { exempt: "The app reads each host's settings with their stamps to keep them the same; settings_hosts tells an agent what differs." },
  "follow.settings-sync-apply": { exempt: "The app writes each setting's newest value to the hosts that differ; it follows from a change, not a click. use_host_settings is the one choice a person makes." },
  "follow.settings-use-host": { tools: ["use_host_settings"] },
  "follow.fleet-facts": { exempt: "The app reads each host's facts to choose the Assistant's host; assistant_host tells an agent the choice." },
  "follow.set-fleet": { exempt: "The app tells each host where the Assistant lives; it follows from which hosts have Follow-up, not from a click (there is no Move)." },
  "follow.fleet-rows-out": { exempt: "The app reads a host's rows to carry them to the Assistant's host; an agent reads workstreams." },
  "follow.fleet-rows": { exempt: "The app hands the other hosts' rows to the Assistant's host; the Assistant reads them with workstreams." },
  "follow.fleet-deliver": { exempt: "Delivers a send the Assistant queued with send_to_agent for an agent on this host." },
  "follow.fleet-outbox-ack": { exempt: "The app reports which queued sends it delivered; assistant_host lists what is still queued." },
  "follow.overseer-start": { tools: ["overseer_start"] },
  "follow.overseer-restart": { tools: ["overseer_restart"] },
  "follow.overseer-ask": { tools: ["overseer_ask"] },
  "follow.inbox-list": { tools: ["inbox_list"] },
  "follow.context-ask": { tools: ["ask_context"] },
  "follow.attachment-image": { exempt: "Draws the thumbnail of an image Paseo attached to a message, read-only; an agent reads that file with its own tools, and nothing changes." },
  "follow.image-support": { exempt: "The field's warning before Send. An agent's tool passes image paths to the same RPCs, and the server leaves images off for a recipient that can't take them and says so in the message (imageSupport), so a tool never has to ask first." },
  "follow.context-list": { tools: ["context_requests"] },
  "follow.question-action": { tools: ["question_action"] },
  "follow.inbox-brief": { tools: ["inbox_brief"] },
  "follow.queue-action": { tools: ["queue_action"] },
  "follow.approval-act": { exempt: "Approve or Decline on an agent's request to install or start outside code (invariant 310): the developer's decision, never an agent's. Agents ask through the gated tool's own confirm." },
  "follow.alert-act": { tools: ["alert_action"], note: "The button on another plugin's Needs-you row; the dry run lists every live item (follow.alerts)." },
  "follow.inbox-act": { tools: ["read", "sign_off", "snooze", "set_finish_flags", "inbox_act"] },
  "follow.brief-action": { tools: ["brief_action"] },
  "follow.dismiss": { tools: ["dismiss_item", "dismiss_question"], note: "The small x on every Needs-you item and brief. The server refuses an agent's own brief, question or workspace; undo: true is the toast's Undo. dismiss_question (follow.dismiss-question, which the client no longer calls) stays as the question-only alias of dismiss_item with key question:Qn." },
  "follow.answer-question": { tools: ["answer_question"], note: "The tool sends (action send). Copy and Put in chat are client-only drafts that record nothing (invariant 292); an agent answers by sending, so it has no Put in chat." },
  "follow.workspace-about": { tools: ["workspace_about"] },
  "follow.rename-status": { tools: ["ai_rename"], note: "The dry run shows the name now and the suggestion." },
  "follow.rename-workspace": { tools: ["ai_rename"], note: "confirm=true renames; undo=true plans Undo." },
  "follow.linked-items": { tools: ["link_items"] },
  "follow.set-linked-items": { tools: ["set_linked_items", "link_item", "unlink_item"] },
  // What agents show in the workspace view (client/shown-cards.tsx, docs/cards.md).
  "follow.cards": { tools: ["workspace_cards"] },
  "follow.card-act": { tools: ["card_action", "show_card"], note: "The card's ⋯ menu: Remove (with Undo) and Keep are card_action's remove, undo, keep and unkeep; the card's own agent removes it with show_card remove: true and keeps it current by showing it again." },
  "follow.card-media": { exempt: "The image and video bytes a card draws. An agent reads the card with workspace_cards and has the source files it showed." },
  "follow.linked-index": { tools: ["link_items"], note: "Home's search over every workspace's links; an agent reads them per workspace with link_items." },
  "follow.workspace-spec": { tools: ["set_workspace_spec"] },
  "follow.set-task-trigger": { tools: ["set_task_trigger", "update_obligation"] },
  "follow.waive-task": { tools: ["waive_task", "update_obligation"], note: "waive_task is the row's Not needed for any workspace (planned); a main agent waives its own task with update_obligation status waived." },
  "follow.trust-bypass": { tools: ["trust_bypass_status", "display_settings"] },
  "settings.display": { tools: ["display_settings", "set_display"] },
  "settings.questions": { tools: ["question_settings", "set_question_mode"] },
  "follow.release-notes": { tools: ["release_notes"] },
  "follow.updates": { tools: ["updates_status", "check_updates"] },
  "follow.set-updates": { tools: ["set_updates"] },
  "follow.install-update": { tools: ["install_update"] },
  "follow.usage-seen": { exempt: "The usage page hands each host every other host's own model use (invariant 508); usage_stats and activity on that host read the sums, with each host's `hosts` entry." },
  "follow.hosts-seen": { exempt: "The Hosts card hands each host what it saw of every host; updates_status's hosts tells an agent. Each host's Update is install_update on that host." },
  "follow.forge-hosts": { exempt: "The client asks which configured hosts are Gitea before it draws PR wording; an agent reads the repository names themselves and cannot change the daemon's environment." },
  "follow.client-drop": { exempt: "The client reports a part of the view a boundary left out (invariant 266), for the developer to read on the host; nothing for an agent to do." },
  "follow.client-time-zone": { exempt: "The device reports its timezone so an agent's tonight/tomorrow match the developer's clock; nothing for an agent to do." },
  "follow.retry-move": { tools: ["retry_move"] },
  "follow.dismiss-update-notice": { exempt: "Hides Home's update line for the person looking at it; updates_status already tells an agent what that line said." },
  "follow.report-issue-place": { tools: ["report_send"], note: "report_send's dry run reads where the report's workspace would open, as the sheet does." },
  "follow.report-issue-outcomes": { exempt: "The sheet's toast of a report workspace's outcome (and marking it shown); the report agent gets the link from report_issue itself, and report_send's caller can read the workspace like any other." },
  "follow.report-issue-send": { tools: ["report_send", "report_issue"], note: "report_send opens a workspace for the report, as the sheet's Send does; an agent reporting for itself calls report_issue directly." },
  "follow.dictation-check": { exempt: "Whether a box draws a mic (invariant 482): the paseo-dictation plugin's own dictation_status tool tells an agent about its engine." },
  "follow.dictation": { exempt: "Dictating needs the developer's microphone (invariant 482). Retry, Download and Delete of a saved recording are the paseo-dictation plugin's own agent tools (dictation_retry, dictation_export_audio, dictation_delete)." },
  "follow.agent-titles": { exempt: "Agent titles for Home's search, read-only; an agent lists agents with Paseo's own list_agents." },
  "follow.created-items": { tools: ["workspace_status"], note: "Read-only live facts for the chat's created-agent / created-workspace cards; an agent reads them through workspace_status and Paseo's own list_agents." },
  "follow.report-issue-link": { tools: ["report_issue"], note: "Open on GitHub with no agent to send to; report_issue's confirm returns the same prefilled link without GitHub auth." },
  "follow.whats-new-seen": { exempt: "Records that a person closed What's new on a device; an agent reading the notes isn't someone seeing the sheet." },
  // New (client/new.tsx, docs/dispatch.md).
  "follow.dispatch-sources": { tools: ["dispatch_sources"], note: "New's list: the developer's Linear issues and where each would go." },
  "follow.dispatch-preview": { tools: ["dispatch"], note: "The dialog's preview is dispatch's dry run (no confirm): the same plan, instructions and blockers." },
  "follow.dispatch": { tools: ["dispatch"], note: "confirm=true with the dry run's plan id starts exactly what the preview showed." },
  "follow.dispatch-records": { tools: ["dispatch_records"], note: "The dialog's progress while a dispatch starts; Home's row reads the same records from the home feed." },
  "follow.dispatch-undo": { tools: ["dispatch_undo"], note: "Undo in the dialog, the toast and Home's row: cancel a queued dispatch or archive what it created, inside the window." },
  "follow.dispatch-settings": { tools: ["dispatch_settings"], note: "The Project picker's list of projects, and Settings → New work's rules, bases and no-team rule." },
  "follow.set-dispatch-settings": { tools: ["set_dispatch_settings"], note: "Changing From saves the base for that project; Settings → New work adds, changes and removes team rules, bases and the no-team rule, as set_dispatch_settings does." },
  "follow.dispatch-actions": { tools: ["dispatch_actions"], note: "Settings → New work's Actions list: every action in New's order, shown or hidden; the Morning brief's Since lines show the first two." },
  "follow.set-dispatch-actions": { tools: ["set_dispatch_actions"], note: "Settings → New work's move, show/hide, reset, delete and reset-all, the same changes set_dispatch_actions makes." },
  "follow.linear-queue": { tools: ["linear_queue"], note: "The brief's Since block, the queue screen and its raised Needs-you items. Only the developer's brief pane passes open (it marks the read \"since\" stands on), so linear_queue never moves it." },
  "follow.sweep-queue": { tools: ["regenerate_day"], note: "The queue screen's Sweep now; Regenerate (regenerate_day, old name sweep_queue) reads the queue again." },
  // The daily message: read it, Regenerate it (each action item's Open a workspace is dispatch).
  "follow.daily-message": { tools: ["daily_message", "daily_brief", "dispatch"] },
  "follow.regenerate-day": { tools: ["regenerate_day", "sweep_queue"] },
  "follow.source-connect": { tools: ["source_connect"], note: "The connect card's Apply; an agent's confirm (a stdio command asks the developer first, invariant 310)." },
  "follow.source-sign-in": { tools: ["source_sign_in"] },
  "follow.source-setup-start": { tools: ["overseer_ask"], note: "Set up starts the Assistant and asks it to set up the developer's sources: overseer_ask with that request is the same path." },
  "follow.source-setup-state": { exempt: "The panel's layout (setup mode) and its Done; the Assistant finishes setup with set_compass and needs no state." },
  "follow.daily-message-seen": { exempt: "Marks that the developer opened today's message (the Assistant row's dot). It is their view state: an agent reading daily_message hasn't seen it for them." },
  // The peek (client/turn-view.tsx): read-only, draws what an agent's chat already shows.
  "follow.agent-commands": { exempt: "The reply box's `/` list reads an agent's own slash commands; it changes nothing. An agent has its own commands in its session." },
  "follow.agent-tree": { tools: ["agent_tree"], note: "The agents pill's tree and the new view's Agents tree: every agent under one, with its state and line. Archive and Archive finished are Paseo's own archive_agent; opening an agent is the developer's screen, nothing to do for an agent." },
  "follow.agent-turn": { exempt: "The peek draws an unloaded agent's last turn from its transcript on disk; it changes nothing. An agent reads another agent's activity with Paseo's own get_agent_activity, and what it is on with workspace_now." },
};

/**
 * Developer features that change only what one person's view shows (no RPC, nothing stored), and the agent tools
 * that already read the same data. An agent never sees the developer's panel, so there is nothing to mirror; the
 * note says where an agent finds what the developer found.
 */
export const VIEW_PARITY: Record<string, { tools: readonly string[]; note: string }> = {
  "sidebar-view": { tools: ["use_sidebar_view"], note: "Use Follow-up's view (setup's In your sidebar and Settings → In the sidebar, Paseo 0.21+) calls Paseo's client.sidebarView.select on that device; Paseo keeps the choice per device, so there is no RPC. use_sidebar_view (planned, audited) writes Display sidebar_view_request and every open client switches once (invariant 801)." },
  "catch-up": { tools: ["catch_up_deck", "answer_question", "dismiss_question", "dismiss_item", "brief_action", "inbox_act", "snooze", "ask_context"], note: "Catch up deals Needs you one card at a time; moving between cards (Skip, Back, the phone's drag) changes only the developer's view, so it has no server state and no tool. catch_up_deck reads the same deck, and every act on a card is a tool: answer_question, brief_action, inbox_act and snooze (Later), ask_context (More context). A permission is Paseo's own respond_to_permission, which answers only the calling agent's own subagents (its descendants); any other agent's permission is the developer's." },
  "agent-peek": { tools: ["workspace_now"], note: "Resting on an agent's line shows a small live view of its chat; it changes nothing and has no server state. workspace_now gives the same line, Paseo's get_agent_activity the agent's recent activity, and Allow/Deny in it is Paseo's own respond_to_permission (an agent answers only its own subagents' prompts; any other is the developer's)." },
  "section-search": { tools: ["workspace_status", "list_prs"], note: "The panel's Pull requests, Tasks and Activity search filters lists an agent already reads whole: workspace_status returns the workspace's PRs (title, branch, failed checks), tasks with their evidence, questions with their answers, and the sends, merges and PR actions the timeline is drawn from; list_prs returns every tracked PR with its checks." },
};
