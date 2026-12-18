import { activityPageSchema, JOB_IDS } from "./activity-page";
import { PERIODS as USAGE_PERIODS, usageStatsSchema } from "./usage-stats";
import { githubUsageSchema } from "./github-usage";
import { approvalActInput, approvalActOutput } from "./approvals";
import { FEATURE_CATEGORIES, FEATURE_IDS, type FeatureCategory, type FeatureId } from "./features.mjs";
import { workspaceBundleSchema } from "./workspace-transfer";
import { lazySchema } from "./lazy-schema";
import { FLEET_HOSTS_MAX, fleetFactsSchema, fleetRecordSchema, OUTBOX_MAX, outboxItemSchema } from "./assistant-host";
import { SYNC_DIFFER_MAX, SYNC_HOSTS_MAX, syncViewSchema, syncWriteSchema } from "./settings-sync";
import { queueViewSchema } from "./queue";
import { QUESTION_REF } from "./outside-run";
import type { Turn } from "./turn";
import { briefPlanInputSchema, compassSetSchema, planChangeSchema, queueChangeSchema } from "./morning-brief";
import { connectInputSchema } from "./source-setup";
import { sourcesChangeSchema } from "./brief-sources";
import { noteActionSchema } from "./compass";
import { projectSchema } from "./settings";
import { renameResultSchema, renameStatusSchema } from "./rename";
import { MAX_REVIEWERS, REPO, reviewerConfigSchema, reviewerEntrySchema, reviewerListSchema, reviewerLoginSchema } from "./reviewers";
import { lastAskedSchema } from "./reviewer-preset";
import { prioritySchema } from "./priorities";
import { sendingSchema } from "./sending";
import { usageSchema } from "./usage";
import { aboutViewSchema } from "./about";
import { LINKED_KINDS, linkedItemSchema } from "./linked";
import { AGENT_ROLES, agentMessagesPerHourSchema, agentSettingsViewSchema, savedRoleSchema } from "./agent-settings";
import { prStatsInputSchema, prStatsOutputSchema, setPrStatsInputSchema, statsRepoName, statsSettingsViewSchema, statsStatusSchema } from "./pr-stats-settings";
import { defineRpc, type PluginSubscriptionContract } from "@getpaseo/plugin";
import { reviewActSchema, reviewPlanSchema, reviewResultSchema, reviewViewSchema } from "./pr-review";
import { BATCH_ACTIONS, BATCH_KEYS_MAX, REPLY_MAX, THREAD_ACTIONS, prDetailSchema, prPatchSchema, prInboxViewSchema, prSectionsSchema, reviewThreadSchema, threadPlanSchema } from "./pr-inbox";
import { CONTEXT_ANSWER_MAX, CONTEXT_TARGETS, contextRequestSchema } from "./catch-up";
import { HISTORY_FILTERS, QUESTION_ACTIONS } from "./your-questions";
import { ONBOARDING_ACTIONS, stepSchema, checksSchema, onboardingViewSchema } from "./onboarding";
import { sendToPaseoViewSchema } from "./send-to-paseo";
import { REDACTION_RULES_MAX, redactionRuleSchema, telegramStatusSchema } from "./channel";
import { WORKS_WELL_IDS, worksWellViewSchema } from "./works-well";
import { z } from "zod";
import { HISTORY_KINDS, pageInput } from "./paged";
import { batchGlanceSchema, prGlanceSchema, questionGlanceSchema, taskGlanceSchema, prActionGlanceSchema } from "./history";
import { actionChangeSchema, dispatchActionSchema, dispatchInputSchema, dispatchRecordSchema, settingsChangeSchema } from "./dispatch";
import { agentTreeNodeSchema, inboxRowSchema, subagentCountsSchema } from "./inbox";
import { briefSchema } from "./brief";
import { batchSchema, idSchema, prSchema, textSchema, workspaceSchema } from "./model";
import { entryPatchSchema, listEntrySchema, readStampsSchema } from "./list";
import { communicationSchema } from "./communication";
import { taskTriggerInputSchema } from "./task-trigger";
import { QUESTION_MODES, questionSchema } from "./questions";
import { cardIdSchema, cardSchema } from "./cards";
import { milestoneInputSchema, NOW_SOURCES } from "./now";
import { HOME_GROUPS } from "./home";
import { reviewModeSchema } from "./pr-workflow";
import { prWorkflowViewSchema, setPrWorkflowInputSchema } from "./workflows";
import { setUpdatesInputSchema, updatesViewSchema } from "./updates";
import { hostsSeenSchema } from "./hosts-seen";
import { usageHostsSchema, usageSeenSchema } from "./usage-fleet";
import { releaseNotesViewSchema } from "./changelog";
import { SCALE } from "./scale";
import { IMAGE_TYPES, imageSupportSchema, imageTargetSchema, imageUploadsSchema } from "./images";
import { actionPlanSchema, actionResultSchema, browserCommandSchema, browserExchangeSchema, browserPrSchema, browserStatusSchema, prActionKind } from "./pr-actions";
import { agentCommandSchema, COMMAND_SOURCES } from "./agent-commands";
import { FIELD_VALUE_MAX, alertSchema, attentionSetInput, attentionSetOutput } from "./alerts";
import { prKeySchema, repoSchema } from "./forge";
import { AVATARS_PER_READ, avatarKeySchema } from "./avatars";
import { decisionRecordSchema, decisionSchema, triageViewSchema } from "./issue-triage";
/** Each workspace's first live Compass note as one line (shared/compass.ts noteLines). */
const compassLinesSchema = lazySchema(() => z.record(z.string(), z.string().max(200)));

const agentCommunicationSchema = lazySchema(() => z.strictObject({
  threadUrl: communicationSchema.shape.threadUrl, recipient: communicationSchema.shape.recipient,
  purpose: communicationSchema.shape.purpose.unwrap().optional(), authorization: communicationSchema.shape.authorization.unwrap().optional(), replyUrl: communicationSchema.shape.replyUrl.unwrap().optional(),
}));

/**
 * Tracked workspaces. 1.3.0-beta.4: pass the `revision` you hold as `since` to get only what changed (`full` false,
 * plus `removed` ids). Without it, or when it's too old, the answer is the full list.
 */
export const listRpc = defineRpc({ name: "follow.list", input: lazySchema(() => z.object({ since: z.number().optional(), patch: z.boolean().optional() })), output: lazySchema(() => z.object({ workspaces: z.array(listEntrySchema), patches: z.array(entryPatchSchema).optional(), error: z.string().nullable(), revision: z.number().optional(), since: z.number().optional(), full: z.boolean().optional(), removed: z.array(z.string()).optional(), reads: readStampsSchema.optional(),
  /** The list schemas' fingerprint (shared/list-trust.ts, invariant 908): a client built with the same one skips the full parse. */
  fingerprint: z.string().optional() })) });
export const getRpc = defineRpc({ name: "follow.get", input: lazySchema(() => z.object({ workspaceId: idSchema })), output: lazySchema(() => z.object({ workspace: workspaceSchema.nullable(), revision: z.number().optional(), error: z.string().nullable() })) });
const hitSchema = lazySchema(() => z.object({ ranges: z.array(z.array(z.tuple([z.number(), z.number()]))), via: z.object({ label: z.string(), text: z.string(), ranges: z.array(z.tuple([z.number(), z.number()])) }).nullable() }).nullable());
const activityRowSchema = lazySchema(() => z.object({ key: z.string(), at: z.string(), icon: z.string(), tone: z.enum(["merged", "success", "warning", "danger", "muted"]), text: z.string(), detail: z.string().nullable(), took: z.string().nullable(), number: z.string().optional() }));
/**
 * One page of a workspace's Activity card (shared/history.ts activityPage): the timeline or the questions tab, searched
 * across every row on the worker (`query`), then [offset, offset + limit). follow.get carries only the newest settled
 * history (boundHistory), so the card reads its rows here. A question row is the stored question, for the question dialog.
 */
/** The most lines one follow.log answer carries (a busy host's month); the Activity page pages what it gets. */
export const LOG_LINES_MAX = 2000;
/** Home's filter ids one follow.log call carries (every host's shown workspaces); past it the client filters what comes back. */
export const LOG_WORKSPACE_IDS_MAX = 5000;
/**
 * What Follow-up did on its own since `since` (shared/home.ts followUpLog), over this host's stored workspaces: the
 * Activity page's "What it did" rows. The list carries no settled batches (a-list-carries-live-work), so the page reads
 * them here; newest first, at most LOG_LINES_MAX (`more` when it cut).
 */
export const logRpc = defineRpc({ name: "follow.log", input: lazySchema(() => z.object({ since: z.number(),
  /** Only these workspaces (Home's filters), applied before LOG_LINES_MAX cuts; absent: every tracked workspace. */
  workspaceIds: z.array(z.string()).max(LOG_WORKSPACE_IDS_MAX).optional() })),
  output: lazySchema(() => z.object({ lines: z.array(activityRowSchema.extend({ workspaceId: z.string(), workspaceTitle: z.string(), agentId: z.string() })), more: z.boolean(), error: z.string().nullable() })) });
export const activityRpc = defineRpc({ name: "follow.activity", input: lazySchema(() => z.object({ workspaceId: idSchema, tab: z.enum(["timeline", "questions"]), query: z.string().max(200).optional(), ...pageInput })),
  output: lazySchema(() => z.object({ tab: z.enum(["timeline", "questions"]).optional(), timeline: z.array(z.object({ row: activityRowSchema, hit: hitSchema })), questions: z.array(z.object({ question: questionSchema, hit: hitSchema })), offset: z.number(), total: z.number(), counts: z.object({ timeline: z.number(), questions: z.number() }), all: z.number(), error: z.string().nullable() })) });
/** `prWorkflow` (1.4.0-beta.14): how this workspace ships PRs (graphite | github) and its review-fix command (null: built-in steps). */
export const agentStatusRpc = defineRpc({ name: "follow.agent-status", input: lazySchema(() => z.strictObject({ agentId: idSchema, detail: z.enum(["summary", "full"]).optional(), history: z.enum(HISTORY_KINDS).optional(), live: z.enum(HISTORY_KINDS).optional(), ...pageInput }).refine(input => !(input.history && input.live), { message: "Choose history or live, not both.", path: ["live"] })), output: lazySchema(() => workspaceSchema.extend({
    /** Live items whole while they fit, otherwise glances with live evidence page pointers; finished ones at a glance (`glance: true`), whole on a history page of their kind (shared/history.ts). */
    prActions: z.array(z.union([workspaceSchema.shape.prActions.unwrap().element, prActionGlanceSchema])),
    obligations: z.array(z.union([workspaceSchema.shape.obligations.element, taskGlanceSchema])),
    prs: z.array(z.union([prSchema, prGlanceSchema])), questions: z.array(z.union([questionSchema, questionGlanceSchema])), batches: z.array(z.union([batchSchema, batchGlanceSchema])),
    /** The live PRs' keys, and how many the inventory ever considered. */
    inventory: workspaceSchema.shape.inventory.unwrap().unwrap().extend({ candidatesTotal: z.number().optional() }).nullable().optional(),
    /** Live evidence: whole records shown, and pointers to pages of records represented by glances. */ live: z.record(z.string(), z.object({ total: z.number(), offset: z.number(), shown: z.number(), more: z.number(), hint: z.string().nullable() })).optional(),
    /** Each finished kind: how many, which were shown, how to page the rest (shared/history.ts agentView). */ history: z.record(z.string(), z.object({ total: z.number(), offset: z.number(), shown: z.number(), more: z.number(), hint: z.string().nullable() })).optional(), /** The caller's own ask the developer dismissed (still standing): don't raise it again. */ dismissedAsk: z.object({ ask: z.string(), kind: z.string(), at: z.string() }).nullable().optional(), prWorkflow: z.object({ mode: z.enum(["graphite", "github"]), reviewFix: z.string().nullable() }).optional(), /** The next message: recipient, tasks, exact text, and when and why it goes (Preview's agent form). */ nextMessageInfo: z.object({ to: z.string(), tasks: z.array(z.string()), text: z.string(), reason: z.string(), eta: z.string().nullable() }).nullable().optional(),
  /** Home's Sending row for this workspace (shared/sending.ts): queued or sent, when and why, and whether Send now (send_repairs) would go through. */
  sending: sendingSchema.nullable().optional(),
  /** What this workspace's agents show the developer (show_card): id, title, when, the question pointing at it. Their text is data. */
  cards: z.array(z.object({ id: z.string(), title: z.string(), updatedAt: z.string(), by: z.string() })).optional(),
  /** The main agent's load (docs/coordination.md section 3): its turns started in the last hour by source (null while the Needs-you inbox is off), the hand-offs waiting, the threshold. */
  load: z.object({ lastHour: z.object({ developer: z.number(), agents: z.number(), followUp: z.number(), other: z.number(), total: z.number() }).nullable(), handoffsWaiting: z.number(), agentMessagesPerHour: z.number() }).optional(),
  /** Lanes and hot files (coordination-lanes-follow-files): the band by lanes, each lane's tasks (short ids), owners and the files that joined them, and files in 3+ open PRs or tasks. */
  coordination: z.object({ band: z.enum(["solo", "team", "coordinators"]), lanes: z.array(z.object({ tasks: z.array(z.string()), owners: z.array(z.string()), shared: z.array(z.string()).optional() })), hotFiles: z.array(z.object({ path: z.string(), prs: z.number(), tasks: z.number() })) }).optional() })) });
/**
 * The peek's turn for an agent that isn't loaded: its last turn read from the transcript on disk (shared/turn.ts), never
 * through the daemon, so it never wakes the agent (invariant 1). A loaded agent's peek reads its live timeline itself.
 * `at`: when the transcript was last written. Null turn: no readable transcript. `turns` (the Chat section): read back that
 * many turns, with full-length text and every row (shared/turn.ts `full`); omitted, the peek's one bounded turn.
 */
export const agentTurnRpc = defineRpc({ name: "follow.agent-turn", input: lazySchema(() => z.strictObject({ agentId: idSchema, turns: z.number().int().min(1).max(8).optional() })),
  output: lazySchema(() => z.object({ turn: z.custom<Turn>(v => !!v && typeof v === "object" && Array.isArray((v as Turn).rows)).nullable(), at: z.string().nullable() })) });
/**
 * The reply box's `/` list: the agent's slash commands and skills (shared/agent-commands.ts). Asked of Paseo only while
 * the agent is loaded (never waking it, invariant 1), else the last list it gave while loaded. `fresh` asks again even
 * when the saved list is under five minutes old. Replies within COMMANDS_REPLY_MS: a slower Paseo answers `pending`.
 */
export const agentCommandsRpc = defineRpc({ name: "follow.agent-commands", input: lazySchema(() => z.strictObject({ agentId: idSchema, fresh: z.boolean().optional() })),
  output: lazySchema(() => z.object({ commands: z.array(agentCommandSchema), at: z.string().nullable(), source: z.enum(COMMAND_SOURCES),
    /** Paseo hasn't answered yet: read again shortly for its answer. */
    pending: z.boolean().optional() })) });
export const syncWorkspaceRpc = defineRpc({ name: "follow.sync", input: lazySchema(() => z.strictObject({ agentId: idSchema, summary: z.string().trim().min(1).max(1000),
  /** What the caller is working on toward the goal (shared/now.ts). Omitted keeps the last one; null clears it. */
  milestone: milestoneInputSchema.optional() })), output: lazySchema(() => z.object({ workspaceId: idSchema, synced: z.literal(true), /** The caller's due tasks, said here so its turn ends with no Stop block (invariant 246). */ due: z.string().optional(),
  /** The load advice (docs/coordination.md section 3): at most once an hour, Coordination tips on. */ coordination: z.string().optional() })) });
const nowLineSchema = lazySchema(() => z.object({
  agentId: idSchema, role: z.enum(["main", "contributor"]),
  work: z.object({ text: z.string(), source: z.enum(NOW_SOURCES), done: z.array(z.string()), next: z.array(z.string()), position: z.object({ at: z.number().int(), of: z.number().int() }).nullable() }).nullable(),
  state: z.object({ kind: z.string(), text: z.string(), since: z.string().nullable() }),
  waitingOn: z.string().nullable(), needs: z.string().nullable(), load: z.string().optional(),
}));
/** workspace_now: every agent's line in the caller's workspace, as the panel and Home draw it (shared/now.ts). */
export const workspaceNowRpc = defineRpc({ name: "follow.workspace-now", input: lazySchema(() => z.strictObject({ agentId: idSchema })), output: lazySchema(() => z.object({ workspaceId: idSchema, agents: z.array(nowLineSchema) })) });
export const enrollRpc = defineRpc({ name: "follow.enroll", input: lazySchema(() => z.strictObject({ workspaceId: idSchema.optional(), agentId: idSchema, goal: textSchema })), output: workspaceSchema });
/** `url` (a GitHub, Graphite or GitLab merge request link) stands in for repo and number. The reply names the PR it registered (`registered`). */
export const registerPrRpc = defineRpc({ name: "follow.register-pr", input: lazySchema(() => z.strictObject({ agentId: idSchema, repo: repoSchema.optional(), number: z.number().int().positive().optional(), url: z.string().trim().max(2000).optional(), stack: textSchema, parentNumber: z.number().int().positive().nullable().optional(), disposition: z.string().max(2000).optional(), state: z.enum(["open", "merged", "closed"]).optional(), agentMerges: z.boolean().optional() })), output: lazySchema(() => workspaceSchema.extend({ registered: z.string().optional() })) });
export const obligationRpc = defineRpc({ name: "follow.obligation", input: lazySchema(() => z.strictObject({ agentId: idSchema, workingAgentId: idSchema.optional(), id: idSchema.optional(), /** Required for a new task; by id the stored one is kept. */ title: textSchema.optional(), status: z.enum(["pending", "waiting", "working", "blocked", "done", "waived"]), afterPrs: z.array(idSchema).optional(), dependencyStage: z.enum(["merged", "deployed"]).optional(), evidence: z.string().max(4000).optional(), ask: z.string().trim().min(1).max(1000).optional(), question: z.string().regex(/^Q\d+$/).optional(), need: z.enum(["decision", "action"]).optional(), enable_follow_up: z.boolean().optional(), communication: agentCommunicationSchema.optional(), trigger: taskTriggerInputSchema.strict().nullable().optional(), recheck: z.string().trim().min(1).max(40).optional(), new: z.boolean().optional(), /** Files or globs the task edits ([] clears; left out keeps). */ touches: z.array(z.string().trim().min(1).max(300)).max(50).optional() })), output: lazySchema(() => workspaceSchema.extend({ updatedObligationId: idSchema, note: z.string().optional() })) });
export const declareDoneRpc = defineRpc({ name: "follow.done", input: lazySchema(() => z.strictObject({ agentId: idSchema, summary: textSchema })), output: lazySchema(() => z.object({ workspace: workspaceSchema, blockers: z.array(z.string()), unconfirmed: z.array(z.string()).default([]), alreadyDone: z.boolean().default(false), next: z.string().default("") })) });
export const acknowledgeRpc = defineRpc({ name: "follow.acknowledge", input: lazySchema(() => z.strictObject({ agentId: idSchema, batchId: idSchema, /** in_progress: the agent or its own subagent is already on it (Batch.inProgress). */ outcome: z.enum(["completed", "blocked", "in_progress"]), result: textSchema, /** With blocked: only a person can move what is still open (Batch.humanOnly). */ humanOnly: z.boolean().optional(), /** The part only a person can move, with any outcome (Batch.waitingOn). */ waitingOn: z.string().max(500).optional() })), output: workspaceSchema });
export const controlRpc = defineRpc({ name: "follow.control", input: lazySchema(() => z.object({ workspaceId: idSchema, /** Add to repairs (invariant 222): a failing optional check joins the PR's checks repair. */ repairCheck: z.strictObject({ prKey: idSchema, check: z.string().trim().min(1).max(200) }).optional(), enable_auto_sends: z.boolean().optional(), clearHold: z.boolean().optional(), retryBatchId: idSchema.optional(), /** Retry one capped task (Q49): its key. */ retryTask: z.string().max(400).optional(), /** Auto per task: a task key and whether Follow-up sends it. */ taskAuto: z.object({ key: z.string().max(400), auto: z.boolean() }).optional(), /** The developer's "Make main agent": one of the workspace's other root agents. */ mainAgentId: idSchema.optional(),
  /** Later on a workspace-only Needs-you row; null is Bring back now. */ snooze: z.object({ until: z.string().trim().min(1).max(200) }).nullable().optional(),
  /** Mark important / Not important (invariant 319): its Needs-you rows lead Needs you, after blocking asks. */ important: z.boolean().optional() })), output: workspaceSchema });
export const refreshRpc = defineRpc({ name: "follow.refresh", input: lazySchema(() => z.object({ workspaceId: idSchema.optional() })), output: lazySchema(() => z.object({ ok: z.boolean() })) });

export const activateRpc = defineRpc({ name: "follow.activate", input: lazySchema(() => z.object({ workspaceId: idSchema })), output: workspaceSchema });
export const sendRpc = defineRpc({ name: "follow.send", input: lazySchema(() => z.object({ workspaceId: idSchema, batchId: idSchema })), output: workspaceSchema });
export const recoverRpc = defineRpc({ name: "follow.recover", input: lazySchema(() => z.object({ workspaceId: idSchema })), output: workspaceSchema });

export const excludeStackRpc = defineRpc({ name: "follow.exclude-stack", input: lazySchema(() => z.strictObject({ agentId: idSchema, stack: textSchema, reason: textSchema, obligationIds: z.array(idSchema).default([]) })), output: workspaceSchema });

export const browserExchangeRpc = defineRpc({ name: "follow.browser-exchange", input: browserExchangeSchema, output: lazySchema(() => z.object({ jobs: z.array(browserCommandSchema), accepted: z.array(idSchema), repositories: z.array(browserPrSchema.shape.repo).max(100).optional() })) });
export const browserStatusRpc = defineRpc({ name: "follow.browser-status", input: lazySchema(() => z.object({})), output: browserStatusSchema });
export const prControlStatusRpc = defineRpc({ name: "follow.pr-control-status", input: lazySchema(() => z.object({ workspaceId: idSchema, prKey: idSchema })), output: lazySchema(() => z.object({ browser: browserStatusSchema, pr: browserPrSchema.nullable(), error: z.string().nullable() })) });
export const preparePrActionRpc = defineRpc({ name: "follow.prepare-pr-action", input: lazySchema(() => z.object({ workspaceId: idSchema, prKey: idSchema, kind: prActionKind })), output: actionPlanSchema });
export const confirmPrActionRpc = defineRpc({ name: "follow.confirm-pr-action", input: lazySchema(() => z.object({ planId: idSchema, scope: z.enum(["target", "downstack"]) })), output: actionResultSchema });
export const checkPrActionRpc = defineRpc({ name: "follow.check-pr-action", input: lazySchema(() => z.object({ workspaceId: idSchema, actionId: idSchema })), output: actionResultSchema });
/** `reviewers` picks who to ask for this PR only (the picker); `remember` also saves them as the repository's list. */
/**
 * Rerun failed checks (invariant 476): a tracked PR's failed checks run again on GitHub, the same `PrActions.rerunChecks`
 * the Pull requests page's `rerun_checks` reaches. The PR sheet, Needs you's card and the `rerun_checks` tool call it.
 */
export const rerunChecksRpc = defineRpc({ name: "follow.rerun-checks", input: lazySchema(() => z.object({ workspaceId: idSchema, prKey: idSchema })), output: actionResultSchema });
export const requestReviewersRpc = defineRpc({ name: "follow.request-reviewers", input: lazySchema(() => z.object({ workspaceId: idSchema, prKey: idSchema, reviewers: z.array(reviewerEntrySchema).min(1).max(MAX_REVIEWERS).optional(), remember: z.boolean().optional() })), output: actionResultSchema });
/**
 * `noReview`: the repositories set to No review on the repository (pr-workflow.json). `review`: everything that decides
 * a repository's review mode (the default's Review, the developer's GitHub logins, each repository's pick), so the
 * client's Needs you agrees with the server's (`reviewOf`, shared/pr-workflow.ts).
 */
const reviewerSettingsSchema = lazySchema(() => z.object({ config: reviewerConfigSchema,
  /** Who was last asked per repository (invariant 395): Add reviewers' third source after the saved lists. */
  lastAsked: lastAskedSchema.optional(), repos: z.array(z.string()), noReview: z.array(z.string()).default([]),
  review: z.object({ own: reviewModeSchema, other: reviewModeSchema, logins: z.array(z.string()), repos: z.record(z.string(), reviewModeSchema),
    /** Each repository's picked workflow id (Undo puts this back). */
    assigned: z.record(z.string(), z.string()).default({}) }).optional() }));
/** Settings -> Pull requests -> Reviewer lists: the saved lists and the repositories Follow-up has seen PRs in. */
export const reviewerSettingsRpc = defineRpc({ name: "follow.reviewer-settings", input: lazySchema(() => z.object({})), output: reviewerSettingsSchema });
/** `repo: null` is the default for all repos. An empty list clears it. */
export const saveReviewersRpc = defineRpc({ name: "follow.save-reviewers", input: lazySchema(() => z.object({ repo: z.string().regex(REPO).nullable(), reviewers: reviewerListSchema })), output: reviewerSettingsSchema });
/** The hosts that are a Gitea, so the client words and links their PRs as Gitea's (`setGiteaHosts`). */
export const forgeHostsRpc = defineRpc({ name: "follow.forge-hosts", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({ gitea: z.array(z.string()) })) });
/** Autocomplete from the repository's collaborators and teams. Read on demand and cached; never polled. */
export const reviewerSuggestionsRpc = defineRpc({ name: "follow.reviewer-suggestions", input: lazySchema(() => z.object({ repo: z.string().regex(REPO) })), output: lazySchema(() => z.object({ suggestions: z.array(z.object({ login: z.string(), name: z.string().nullable(), kind: z.enum(["user", "team"]) })), error: z.string().nullable() })) });

export const projectSettingsRpc = defineRpc({ name: "follow.project-settings", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({ projects: z.array(projectSchema) })) });
export const setProjectTrackingRpc = defineRpc({ name: "follow.set-project-tracking", input: lazySchema(() => z.object({ projectId: idSchema, enable_default_tracking: z.boolean() })), output: lazySchema(() => z.object({ projects: z.array(projectSchema) })) });
/** Following (1.3.0-beta.2): the two global switches and the per-workspace exceptions, for Settings only. */
const followSettingsSchema = lazySchema(() => z.object({
  enable_follow_every: z.boolean(), enable_auto_sends_default: z.boolean(),
  /** Days without a user message before a followed workspace goes dormant and its repairs wait for Send (Settings -> Following -> Advanced). */
  activeWindowDays: z.number().int().optional(),
  /** Invariant 133: the most Auto-send turns running at once, machine-wide (Settings -> Following -> Advanced). */
  maxAutoSends: z.number().int().optional(),
  workspaces: z.array(z.object({ id: idSchema, title: z.string(), enable_tracking: z.boolean(), enable_auto_sends: z.boolean(), optedOut: z.boolean(), dormant: z.boolean().optional(), parked: z.boolean().optional() })),
}));
export const followSettingsRpc = defineRpc({ name: "follow.follow-settings", input: lazySchema(() => z.object({})), output: followSettingsSchema });
export const setFollowSettingsRpc = defineRpc({ name: "follow.set-follow-settings", input: lazySchema(() => z.object({
  enable_follow_every: z.boolean().optional(), enable_auto_sends_default: z.boolean().optional(),
  activeWindowDays: z.number().int().min(1).max(60).optional(),
  maxAutoSends: z.number().int().min(1).max(10).optional(),
  workspace: z.object({ workspaceId: idSchema, follow: z.boolean().optional(), enable_auto_sends: z.boolean().optional() }).optional(),
})), output: followSettingsSchema });
/** External priorities for Home's Priority sort (written by the set_priorities agent tool). */
/**
 * "Nobody's on it" (invariant 86, nobody-s-on-it-is-needs-you): the Needs-you rows for issues that matter and have no
 * workspace, a raised Linear issue and an urgent Compass ask alike, one row per issue (shared/nobody.ts), computed by
 * the worker from the queue and compass.json it holds. Plus the zone their dates read in, the revision (a sweep, a read
 * or a Remove moves it, so an open brief pane re-reads), and Compass's "1 from Dana" for Home's brief row. Rides the
 * home feed, and on 0.15 the priorities poll: never a read of its own.
 */
export const queueNeedsSchema = lazySchema(() => z.object({
  needs: z.array(z.object({ key: z.string(), title: z.string(), url: z.string().nullable(), due: z.string().nullable(), raisedTo: z.number().nullable(), at: z.string(),
    reasons: z.array(z.object({ from: z.enum(["queue", "compass"]), line: z.string(), source: z.string(), note: z.string().nullable() })).min(1) })),
  timeZone: z.string(),
  revision: z.string(),
  /** "1 from Dana": what Compass heard since the brief's point, for Home's brief row; null: nothing new. */
  heard: z.string().nullable().optional(),
}));
export const prioritiesRpc = defineRpc({ name: "follow.priorities", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({ items: z.array(prioritySchema), queue: queueNeedsSchema.optional(),
  /** Other plugins' Home-level rows, for a 0.15 client (no home feed); absent from an older worker. */
  alerts: z.array(alertSchema).optional(), compass: compassLinesSchema.optional() })) });
/** Provider session limits from the Smart Session plugin, for Home's meters. Hidden when it isn't installed. */
/** Summary: collapsed reads the cache; open may start an overview; refresh always does. */
export const workspaceAboutRpc = defineRpc({ name: "follow.workspace-about", input: lazySchema(() => z.object({ workspaceId: idSchema, open: z.boolean().optional(), refresh: z.boolean().optional() })), output: aboutViewSchema });
// Rename title with AI (shared/rename.ts): the dialog's state and one suggestion, and the rename or its Undo.
export const renameStatusRpc = defineRpc({ name: "follow.rename-status", input: lazySchema(() => z.object({ workspaceId: idSchema, suggest: z.boolean().optional() })), output: renameStatusSchema });
export const renameWorkspaceRpc = defineRpc({ name: "follow.rename-workspace", input: lazySchema(() => z.object({ workspaceId: idSchema, title: z.string().max(300).optional(), undo: z.boolean().optional() })), output: renameResultSchema });
/** Follow-up's own model use for a period (shared/usage-stats.ts, docs/usage.md); agents read it as `usage_stats`. */
/** Follow-up activity, the whole page (shared/activity-page.ts, docs/usage.md#activity); agents read it as `activity`. */
/**
 * `scope: "host"`: this host's own use only (what the app reads from each host). `hosts`: every host as the app read
 * them, this one marked `here`, summed into the page (the-usage-page-sums-every-host, invariant 508). Neither: this
 * host's use plus what the app last handed it of the others (an agent's read).
 */
export const pluginActivityRpc = defineRpc({ name: "follow.plugin-activity", input: lazySchema(() => z.object({ period: z.enum(USAGE_PERIODS), scope: z.enum(["host", "every"]).optional(), hosts: usageHostsSchema.optional() })), output: activityPageSchema });
/** Runs one background job's pass now (the page's Retry on a failing job); agents do the same with `activity` `retry`. */
export const retryJobRpc = defineRpc({ name: "follow.retry-job", input: lazySchema(() => z.object({ job: z.enum(JOB_IDS) })), output: lazySchema(() => z.object({ ok: z.boolean(), message: z.string() })) });
export const usageStatsRpc = defineRpc({ name: "follow.usage-stats", input: lazySchema(() => z.object({ period: z.enum(USAGE_PERIODS), scope: z.enum(["host", "every"]).optional() })), output: usageStatsSchema });
/** The usage page hands each host every other host's own use (invariant 508), so an agent's read there sums them too. */
export const usageSeenRpc = defineRpc({ name: "follow.usage-seen", input: usageSeenSchema, output: lazySchema(() => z.object({ ok: z.boolean() })) });
/** Follow-up's GitHub requests (shared/github-usage.ts, invariant 439, docs/usage.md#github); agents read it as the `activity` tool's cost.github. */
export const githubUsageRpc = defineRpc({ name: "follow.github-usage", input: lazySchema(() => z.object({})), output: githubUsageSchema });
export const usageRpc = defineRpc({ name: "follow.usage", input: lazySchema(() => z.object({})), output: usageSchema });
// Trust bypass agents: how many permission prompts were approved today, and the newest few (tool and a short summary).
export const trustBypassRpc = defineRpc({ name: "follow.trust-bypass", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({ today: z.number().int().nonnegative(), recent: z.array(z.object({ at: z.string(), agentId: z.string(), tool: z.string(), summary: z.string(), mode: z.string() })).max(20) })) });
export const refineTasksRpc = defineRpc({ name: "follow.refine-tasks", input: lazySchema(() => z.object({ workspaceId: idSchema, tasks: z.array(z.object({ id: idSchema, title: textSchema, afterPrs: z.array(idSchema), dependencyStage: z.enum(["merged", "deployed"]), enable_follow_up: z.boolean(), communication: communicationSchema.optional(), trigger: taskTriggerInputSchema.nullable().optional() })).max(SCALE.perWorkspace) })), output: workspaceSchema });
export const taskTriggerRpc = defineRpc({ name: "follow.set-task-trigger", input: lazySchema(() => z.object({ workspaceId: idSchema, obligationId: idSchema, expectedRevision: z.number().int().nonnegative(), trigger: taskTriggerInputSchema.strict().nullable(), afterPrs: z.array(idSchema) })), output: workspaceSchema });
/** The developer's Not needed on one task (#633): waives it with their reason, leaves the other tasks, sends no agent anything. */
export const waiveTaskRpc = defineRpc({ name: "follow.waive-task", input: lazySchema(() => z.object({ workspaceId: idSchema, obligationId: idSchema, expectedRevision: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(500) })), output: workspaceSchema });

// Narrow integration: no inventory, messages, paths, or credentials cross this RPC.
export const prOwnerRpc = defineRpc({ name: "follow.pr-owner", input: lazySchema(() => z.strictObject({ repo: repoSchema, number: z.number().int().positive() })), output: lazySchema(() => z.object({ owner: z.object({ workspaceId: idSchema, agentId: idSchema }).nullable() })) });
// Read-only browser view of who owns a PR: titles, ids, agent status and Follow-up's one line. Nothing else.
// `tracked: false` means the repository is outside the scope Follow-up advertises to the browser, so nothing is returned.
export const prWorkspacesRpc = defineRpc({ name: "follow.pr-workspaces", input: lazySchema(() => z.strictObject({ repo: repoSchema, number: z.number().int().positive() })), output: lazySchema(() => z.object({ tracked: z.boolean(), more: z.number().int().nonnegative(), workspaces: z.array(z.object({ workspaceId: idSchema, agentId: idSchema, title: z.string().max(200), agentStatus: z.string().max(40), group: z.enum(HOME_GROUPS), state: z.string().max(200), tone: z.enum(["attention", "danger", "success", "accent", "muted"]) })).max(3) })) });

// Questions. Agents ask, record an answer given in chat, or withdraw; the developer answers from the UI.
const optionInput = lazySchema(() => z.strictObject({ letter: z.string().regex(/^[A-Z]$/), label: z.string().trim().min(1).max(200), consequence: z.string().trim().max(600).optional() }));
const linkInput = lazySchema(() => z.strictObject({ url: z.string().url().optional(), path: z.string().trim().min(1).max(1000).optional(), card: z.string().trim().min(1).max(40).optional(), label: z.string().trim().max(200).optional() }));
export const askQuestionRpc = defineRpc({ name: "follow.ask-question", input: lazySchema(() => z.strictObject({
  agentId: idSchema, title: z.string().trim().min(1).max(120), question: z.string().trim().min(1).max(2000),
  options: z.array(optionInput).max(26).optional(), recommend: z.string().trim().max(200).optional(), big: z.string().trim().max(300).optional(),
  background: z.string().trim().max(4000).optional(), links: z.array(linkInput).max(10).optional(),
  pr: z.string().trim().max(200).optional(), task: idSchema.optional(), supersedes: z.string().regex(/^Q\d+$/).optional(),
})), output: lazySchema(() => z.object({ workspaceId: idSchema, question: questionSchema, mode: z.enum(QUESTION_MODES), instruction: z.string(),
  outcome: z.enum(["asked", "duplicate", "superseded", "dismissed"]).default("asked"), of: z.string().nullable().default(null) })) });
/** `id: "card"` (invariant 280): the developer's chat message answered the agent's own open card; it reads "You replied". */
export const recordAnswerRpc = defineRpc({ name: "follow.record-answer", input: lazySchema(() => z.strictObject({ agentId: idSchema, id: z.string().regex(/^(Q\d+|card)$/), choice: z.string().trim().min(1).max(200), words: z.string().trim().max(2000).optional() })), output: lazySchema(() => z.object({ workspaceId: idSchema.nullable(), question: questionSchema.optional(), brief: briefSchema.optional() })) });
export const withdrawQuestionRpc = defineRpc({ name: "follow.withdraw-question", input: lazySchema(() => z.strictObject({ agentId: idSchema, id: z.string().regex(/^Q\d+$/), reason: z.string().trim().min(1).max(500) })), output: lazySchema(() => z.object({ workspaceId: idSchema, question: questionSchema })) });
/** Dismiss a question that no longer matters, or undo that (dismissing-a-question-sends-the-agent-nothing). Sends nothing. */
export const dismissQuestionRpc = defineRpc({ name: "follow.dismiss-question", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, questionId: z.string().regex(QUESTION_REF), undo: z.boolean().optional() })), output: lazySchema(() => z.object({ workspace: workspaceSchema, question: questionSchema })) });
/**
 * Dismiss anything in Needs you, or undo that (dismissing-anything-in-needs-you-sends-the-agent-nothing): a workspace's
 * item by its key (NeedItem.key; "question:Qn" closes the question as dismissed), or an agent's turn-end brief by its
 * agentId. Sends nothing to any agent. `name` is what the toast calls it ("Q3", or the row's title).
 */
export const dismissRpc = defineRpc({ name: "follow.dismiss", input: lazySchema(() => z.strictObject({ workspaceId: idSchema.optional(), key: z.string().min(1).max(400).optional(), agentId: idSchema.optional(),
  /** A "Nobody's on it" row (it has no workspace), by its issue key: the queue's raise and Compass's asks on it alike. */
  issue: z.string().regex(/^[A-Za-z][A-Za-z0-9]*-\d+$/).max(30).optional(),
  /** One Compass suggestion, by its note id (New's Remove, or a row Compass alone put in Needs you). */
  compass: z.string().min(1).max(80).optional(),
  /** A Home-level row another plugin sent (no workspace Follow-up tracks), as `<source>/<key>` (shared/alerts.ts). */
  alert: z.string().min(3).max(200).optional(), undo: z.boolean().optional() })
  .refine(i => [!!i.agentId, !!(i.workspaceId && i.key), !!i.issue, !!i.compass, !!i.alert].filter(Boolean).length === 1, "Give workspaceId and key for a Needs-you item, agentId for an agent's brief, issue for a Nobody's-on-it row, compass for a Compass suggestion, or alert for another plugin's Home-level row.")),
  /** `owner`: an outside run's item was hidden in Follow-up only and its owner still shows it open ("Progress"). `note`: what
   * removing another plugin's row did beyond hiding it (the plugin was told, or it still has it). */
  output: lazySchema(() => z.object({ name: z.string(), owner: z.string().optional(), note: z.string().optional() })) });
/** `questionId`: Follow-up's "Q1", or an outside run's ask, "Progress Q1" (server/outside-answers.ts). */
export const answerQuestionRpc = defineRpc({ name: "follow.answer-question", input: lazySchema(() => z.object({ workspaceId: idSchema, questionId: z.string().regex(QUESTION_REF), choice: z.string().trim().min(1).max(200), words: z.string().trim().max(2000).optional(), action: z.enum(["send", "resend"]),
  /** Pasted images (shared/images.ts): they ride the answer's message, on Send only. */
  images: imageUploadsSchema.optional() })), output: lazySchema(() => z.object({ workspace: workspaceSchema, question: questionSchema })) });
// Cards an agent shows the developer (shared/cards.ts, docs/cards.md). show is the agent's; the rest the view's, with agent parity.
const cardOut = lazySchema(() => cardSchema.extend({ freshness: z.object({ kind: z.enum(["live", "updated", "stale", "old"]), label: z.string() }), summary: z.string(), contents: z.string(), question: z.string().nullable() }));
export const showRpc = defineRpc({ name: "follow.show", input: lazySchema(() => z.object({ agentId: idSchema }).passthrough()), output: lazySchema(() => z.object({ workspaceId: idSchema.nullable(), id: z.string(), shown: z.boolean(), removed: z.boolean().optional(), blocks: z.number(), bytes: z.number(), notes: z.array(z.string()),
  /** The id alone: the card as show_card takes it (shared/cards.ts cardAsInput). */
  card: z.object({ id: z.string(), title: z.string(), blocks: z.array(z.record(z.string(), z.unknown())) }).optional() })) });
export const cardsRpc = defineRpc({ name: "follow.cards", input: lazySchema(() => z.strictObject({ workspaceId: idSchema })), output: lazySchema(() => z.object({ cards: z.array(cardOut), removed: z.array(z.object({ id: z.string(), title: z.string(), removedAt: z.string() })) })) });
export const cardMediaRpc = defineRpc({ name: "follow.card-media", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, hash: z.string().regex(/^[a-f0-9]{64}$/) })), output: lazySchema(() => z.object({ mime: z.string(), data: z.string(), bytes: z.number() })) });
export const cardActRpc = defineRpc({ name: "follow.card-act", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, id: z.string().min(1).max(40), action: z.enum(["remove", "undo", "keep", "unkeep"]) })), output: lazySchema(() => z.object({ ok: z.boolean(), message: z.string() })) });
export const workspaceSpecRpc = defineRpc({ name: "follow.workspace-spec", input: lazySchema(() => z.discriminatedUnion("action", [
  z.object({ workspaceId: idSchema, action: z.literal("set"), url: z.string().trim().min(1).max(2000), title: z.string().trim().max(120).nullable().optional() }),
  z.object({ workspaceId: idSchema, action: z.literal("remove") }),
  z.object({ workspaceId: idSchema, action: z.literal("reset") }),
])), output: workspaceSchema });

// Linked items (shared/linked.ts). The agent's own: link_item / unlink_item, for its workspace (main or contributor).
const linkRef = lazySchema(() => z.string().trim().min(1).max(2000));
const linkReceipt = lazySchema(() => z.object({ workspaceId: idSchema, ok: z.boolean(), key: z.string().nullable(), pending: z.boolean(), message: z.string() }));
export const linkItemRpc = defineRpc({ name: "follow.link-item", input: lazySchema(() => z.strictObject({ agentId: idSchema, ref: linkRef, why: z.string().trim().max(140).optional(), title: z.string().trim().max(200).optional() })), output: linkReceipt });
export const unlinkItemRpc = defineRpc({ name: "follow.unlink-item", input: lazySchema(() => z.strictObject({ agentId: idSchema, ref: linkRef, reason: z.string().trim().min(1).max(200) })), output: linkReceipt });
const linkedViewSchema = lazySchema(() => z.object({
  workspaceId: idSchema, items: z.array(linkedItemSchema.extend({ spec: z.boolean() })),
  excluded: z.array(z.object({ key: z.string(), at: z.string(), by: z.string(), reason: z.string().nullable() })),
  counts: z.record(z.string(), z.number()), pending: z.number(),
}));
// The developer's list: read any workspace's items, add one by hand, remove one, or undo a removal.
export const linkedItemsRpc = defineRpc({ name: "follow.linked-items", input: lazySchema(() => z.strictObject({ workspaceId: idSchema })), output: linkedViewSchema });
export const setLinkedItemsRpc = defineRpc({ name: "follow.set-linked-items", input: lazySchema(() => z.discriminatedUnion("action", [
  z.strictObject({ workspaceId: idSchema, action: z.literal("add"), ref: linkRef, title: z.string().trim().max(200).optional() }),
  z.strictObject({ workspaceId: idSchema, action: z.literal("remove"), ref: linkRef }),
  z.strictObject({ workspaceId: idSchema, action: z.literal("undo"), ref: linkRef }),
])), output: lazySchema(() => linkedViewSchema.extend({ message: z.string().nullable() })) });
/**
 * Home's search over linked keys and titles, every workspace at once. Home fetches it only while its search field has
 * text (and keeps it a minute), so the list's poll never reads linked.json.
 */
export const linkedIndexRpc = defineRpc({ name: "follow.linked-index", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({
  workspaces: z.record(z.string(), z.array(z.object({ key: z.string(), kind: z.enum(LINKED_KINDS), title: z.string().nullable() }))),
})) });

// Needs-you inbox. Names stay under follow. like the rest of the plugin.
/**
 * `etag` (1.4.0): the client sends the tag of the answer it holds; when nothing changed the reply is
 * `{ unchanged: true }` with empty rows instead of the whole list again. Older clients omit it and get full answers.
 */
/** A root agent's subagents as a tree (invariant 221), from the worker's directory snapshot: never a daemon read or a wake. */
export const agentTreeRpc = defineRpc({ name: "follow.agent-tree", input: lazySchema(() => z.strictObject({ agentId: idSchema, /** Closed subagents too ("Show all N"). */ all: z.boolean().optional(), /** Each node's `line` too (the agents pill's tree; server/agent-tree-lines.ts). */ lines: z.boolean().optional() })), output: lazySchema(() => z.object({ nodes: z.array(agentTreeNodeSchema), more: z.number().int().nonnegative() })) });
export const inboxListRpc = defineRpc({ name: "follow.inbox-list", input: lazySchema(() => z.object({ etag: z.string().max(64).optional() })), output: lazySchema(() => z.object({ etag: z.string().optional(), unchanged: z.boolean().optional(), enabled: z.boolean(), rows: z.array(inboxRowSchema), unsorted: z.array(inboxRowSchema).nullable(), firstRun: z.boolean(), batchUndo: z.object({ at: z.string(), count: z.number().int() }).nullable(), signOffs: z.number().int(), error: z.string().nullable(),
  /** Adoption share of needs_you over the last 7 days of flagged turns (R2). Optional for older daemons. */
  briefStats: z.object({ days: z.number().int(), total: z.number().int(), tool: z.number().int(), structured: z.number().int(), extraction: z.number().int(), fallback: z.number().int() }).optional(),
  /** The Overseer's own row (1.4.0-beta.0), kept out of rows and every Needs-you count. */
  overseer: inboxRowSchema.nullable().optional(),
  /** PRs in No review repositories that hand their merge back (shared/pr-workflow.ts handsMergeBack). Usually empty. */
  handedBack: z.array(z.string()).optional(),
  /** Every agent's subagent counts (invariant 316): apart from the rows, so an idle main agent keeps its "N subagents". */
  subagents: subagentCountsSchema.optional() })) });
export const inboxActRpc = defineRpc({ name: "follow.inbox-act", input: lazySchema(() => z.strictObject({
  action: z.enum(["sign_off", "undo", "snooze", "unsnooze", "mute_turn", "set_finish_flags", "unsorted_flag", "unsorted_sign_off", "batch_undo"]),
  agentIds: z.array(idSchema).max(500).optional(), seqs: z.record(z.string(), z.number().int()).optional(),
  until: z.string().max(200).optional(), value: z.boolean().optional(), muteTurn: z.boolean().optional(),
})), output: lazySchema(() => z.object({ results: z.array(z.object({ agentId: z.string(), ok: z.boolean(), cameBack: z.boolean() })) })) });

// The brief ("what you need to do"). needs_you comes from the agent's bridge; brief-action from the card.
const needsYouOption = lazySchema(() => z.strictObject({ label: z.string(), consequence: z.string().optional() }));
export const needsYouRpc = defineRpc({ name: "follow.needs-you", input: lazySchema(() => z.strictObject({
  agentId: idSchema, ask: z.string(), kind: z.enum(["decision", "action", "review", "done"]),
  decisions: z.array(z.strictObject({ question: z.string(), options: z.array(needsYouOption).optional(), recommend: z.number().int().optional() })).optional(),
  questions: z.array(z.string()).optional(),
  context: z.string().optional(),
  links: z.array(z.strictObject({ label: z.string(), url: z.string().optional(), path: z.string().optional(), pr: z.string().optional() })).optional(),
})), output: lazySchema(() => z.object({ ok: z.literal(true), briefId: z.string(), /** The caller's due tasks (invariant 246). */ due: z.string().optional(), /** Decisions the developer had dismissed: left off the card, and why. */ note: z.string().optional() })) });
/** Home's detail pane: the full stored brief for one agent (the list carries only its one-liner). */
// The message queue (server/message-queue.ts): what waits to go to agents, and Retry or Cancel on one item.
export const queueListRpc = defineRpc({ name: "follow.queue-list", input: lazySchema(() => z.strictObject({ workspaceId: idSchema.optional(), agentId: idSchema.optional() })), output: lazySchema(() => z.object({ items: z.array(queueViewSchema), recent: z.array(queueViewSchema) })) });
export const queueActionRpc = defineRpc({ name: "follow.queue-action", input: lazySchema(() => z.strictObject({ itemId: z.string().min(1).max(400), action: z.enum(["retry", "cancel"]) })), output: lazySchema(() => z.object({ item: queueViewSchema })) });
export const inboxBriefRpc = defineRpc({ name: "follow.inbox-brief", input: lazySchema(() => z.strictObject({ agentId: idSchema })), output: lazySchema(() => z.object({ brief: briefSchema.nullable() })) });
/** An option letter, or "other" (Something else, which needs words). */
export const briefChoiceSchema = lazySchema(() => z.string().regex(/^(?:[A-Z]|other)$/));
export const briefActionRpc = defineRpc({ name: "follow.brief-action", input: lazySchema(() => z.strictObject({
  agentId: idSchema, briefId: z.string().max(300), decisionId: z.string().max(20).optional(), choice: briefChoiceSchema.optional(), words: z.string().trim().max(2000).optional(), move: z.enum(["retry", "done"]).optional(),
  /** Invariant 280: the card's Reply, the developer's words about this card; the card reads "You replied". */
  reply: z.string().trim().min(1).max(4000).optional(),
  /** 1.4.0: every pick of a multi-decision card, sent together. "other" is Something else, with the words. */
  choices: z.array(z.object({ decisionId: z.string().max(20), choice: briefChoiceSchema, words: z.string().trim().max(2000).optional() })).min(1).max(10).optional(),
  /** One per Send, reused on Retry: the same answer is recorded and sent once (server/inbox.ts briefAction). */
  answerId: z.string().regex(/^[\w-]{8,80}$/).optional(),
  /** Pasted images (shared/images.ts): they ride the answer's message. */
  images: imageUploadsSchema.optional(),
})), output: lazySchema(() => z.object({ brief: briefSchema })) });

// Agent parity: one RPC carries every agent tool; the server runs the same path as the developer's button.
export const agentActRpc = defineRpc({ name: "follow.agent-act", input: lazySchema(() => z.strictObject({ agentId: idSchema, tool: z.string().max(60), args: z.record(z.string(), z.unknown()).default({}) })), output: lazySchema(() => z.unknown()) });

// The Overseer (1.4.0-beta.0).
export const overseerStatusSchema = lazySchema(() => z.object({ enabled: z.boolean(), agentId: z.string().nullable(), workspaceId: z.string().nullable(), startedAt: z.string().nullable(), generation: z.number().int(), error: z.string().nullable(),
  /** What it runs on ("Claude · Opus 5.5") and, when Settings -> Agents changed since, what a restart would use. */
  model: z.string().nullable().default(null), restartWith: z.string().nullable().default(null), configured: z.string().nullable().default(null) }));
export const overseerStatusRpc = defineRpc({ name: "follow.overseer-status", input: lazySchema(() => z.object({})), output: overseerStatusSchema });
export const overseerStartRpc = defineRpc({ name: "follow.overseer-start", input: lazySchema(() => z.object({})), output: overseerStatusSchema });
export const overseerAskRpc = defineRpc({ name: "follow.overseer-ask", input: lazySchema(() => z.strictObject({ text: z.string().trim().min(1).max(2000), images: imageUploadsSchema.optional() })), output: overseerStatusSchema });
// one-assistant-on-one-host (invariant 478, shared/assistant-host.ts): the app reads every copy's facts, chooses the
// Assistant's host, tells every copy, and carries the other hosts' rows (and the Assistant's queued sends) between them.
export const fleetFactsRpc = defineRpc({ name: "follow.fleet-facts", input: lazySchema(() => z.object({})), output: fleetFactsSchema });
export const setFleetRpc = defineRpc({ name: "follow.set-fleet", input: fleetRecordSchema, output: lazySchema(() => z.object({ runsHere: z.boolean(), retired: z.boolean() })) });
const courierRowSchema = lazySchema(() => z.object({ workspaceId: z.string().min(1).max(200) }).passthrough());
// `outbox`: this host's own queued dispatches for other hosts (invariant 505); the app delivers and acks them here.
export const fleetRowsOutRpc = defineRpc({ name: "follow.fleet-rows-out", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({ rows: z.array(courierRowSchema).max(SCALE.workspaces), outbox: z.array(outboxItemSchema).max(OUTBOX_MAX).optional() })) });
export const fleetRowsRpc = defineRpc({ name: "follow.fleet-rows", input: lazySchema(() => z.object({ hosts: z.array(z.object({ hostId: z.string().min(1).max(200), label: z.string().max(200), at: z.number(), rows: z.array(courierRowSchema).max(SCALE.workspaces) })).max(FLEET_HOSTS_MAX) })),
  output: lazySchema(() => z.object({ outbox: z.array(outboxItemSchema) })) });
/** The owning host's side of a queued send: put on its own message queue (invariant 36), like the Assistant's forwards. */
export const fleetDeliverRpc = defineRpc({ name: "follow.fleet-deliver", input: lazySchema(() => z.object({ id: z.string().min(1).max(100), agentId: idSchema, text: z.string().min(1).max(20_000), by: z.enum(["developer"]).optional() })), output: lazySchema(() => z.object({ queued: z.boolean() })) });
export const fleetOutboxAckRpc = defineRpc({ name: "follow.fleet-outbox-ack", input: lazySchema(() => z.object({ delivered: z.array(z.string()).max(OUTBOX_MAX), failed: z.array(z.object({ id: z.string(), error: z.string().max(500) })).max(OUTBOX_MAX).optional() })), output: lazySchema(() => z.object({ ok: z.boolean() })) });
export const assistantHostViewSchema = lazySchema(() => z.object({
  /** False with one host (or an app that never told this copy): everything runs here, as before. */
  multiHost: z.boolean(),
  host: z.object({ id: z.string(), label: z.string() }).nullable(),
  /** Whether this copy is the Assistant's host. */
  here: z.boolean(),
  hosts: z.array(z.object({ id: z.string(), label: z.string() })),
  /** The one-time line after two Assistants met, while it is fresh. */
  retired: z.string().nullable(),
  /** Other hosts' rows the Assistant reads, and when each was last handed over. */
  rows: z.array(z.object({ host: z.string(), count: z.number().int(), at: z.string() })),
  /** Sends queued for other hosts, delivered the next time the app sees them. */
  queued: z.array(z.object({ host: z.string(), agentId: z.string(), at: z.string() })),
  /** Queued sends older than a day that were dropped; the Assistant asks again. */
  expired: z.array(z.object({ host: z.string(), agentId: z.string(), text: z.string(), at: z.string() })),
  /** What runs there, in one line ("The Assistant, today's message, ... run on dev-box."), or null with one host. */
  line: z.string().nullable(),
}));
export const assistantHostRpc = defineRpc({ name: "follow.assistant-host", input: lazySchema(() => z.object({})), output: assistantHostViewSchema });
// your-settings-are-the-same-on-every-host (invariant 481, shared/settings-sync.ts): the app reads each copy's synced
// fields with their stamps, writes each field's newest value to the copies that differ, and hands each copy what it saw
// (the hosts, what still differs) for settings_hosts. use_host_settings is the first-meeting card's choice.
const syncSummaryInput = lazySchema(() => z.object({
  at: z.number(),
  hosts: z.array(z.object({ id: z.string().max(200), label: z.string().max(200), online: z.boolean(), synced: z.boolean(), here: z.boolean() })).max(SYNC_HOSTS_MAX),
  differ: z.array(z.object({ key: z.string().max(300), setting: z.string().max(300), values: z.array(z.object({ host: z.string().max(200), hostId: z.string().max(200), value: z.string().max(200) })).max(SYNC_HOSTS_MAX) })).max(SYNC_DIFFER_MAX),
}));
export const settingsSyncRpc = defineRpc({ name: "follow.settings-sync", input: lazySchema(() => z.object({})), output: syncViewSchema });
export const settingsSyncApplyRpc = defineRpc({ name: "follow.settings-sync-apply", input: lazySchema(() => z.object({ fields: z.record(z.string().max(300), syncWriteSchema), summary: syncSummaryInput.optional(), doneChoice: z.number().optional() })), output: lazySchema(() => z.object({ written: z.array(z.string()) })) });
export const settingsHostsViewSchema = lazySchema(() => z.object({
  /** False with one host (or before the app has seen two): settings are this host's alone. */
  multiHost: z.boolean(),
  hosts: z.array(z.object({ label: z.string(), here: z.boolean(), online: z.boolean(), synced: z.boolean() })),
  /** Settings set differently on two hosts from before they kept them the same: they wait for use_host_settings or the card. */
  differ: z.array(z.object({ setting: z.string(), values: z.array(z.object({ host: z.string(), value: z.string() })) })),
  /** A choice waiting for the app to carry it out (the next time it sees every host). */
  pending: z.object({ host: z.string(), at: z.string() }).nullable(),
  /** As of when the app last saw every host. */
  asOf: z.string().nullable(),
  line: z.string(),
}));
export const settingsHostsRpc = defineRpc({ name: "follow.settings-hosts", input: lazySchema(() => z.object({})), output: settingsHostsViewSchema });
export const settingsUseHostRpc = defineRpc({ name: "follow.settings-use-host", input: lazySchema(() => z.strictObject({ host: z.string().trim().min(1).max(200) })), output: settingsHostsViewSchema });

/** Whether a field's recipient takes pasted images (server/image-support.ts), asked once per target when the first image is added. */
/**
 * An image Paseo attached to a message, for its thumbnail in agent text (client/text-image.tsx): only a Paseo attachment
 * path (shared/images.ts attachmentImagePath), read on the host and checked by its bytes (server/image-store.ts
 * readAttachmentImage); every other source is refused.
 */
export const attachmentImageRpc = defineRpc({ name: "follow.attachment-image", input: lazySchema(() => z.strictObject({ src: z.string().min(1).max(4096) })), output: lazySchema(() => z.object({ mimeType: z.enum(IMAGE_TYPES), data: z.string() })) });
export const imageSupportRpc = defineRpc({ name: "follow.image-support", input: lazySchema(() => z.strictObject({ target: imageTargetSchema })), output: imageSupportSchema });
// Your questions and Catch up's More context (docs/needs-you.md#your-questions): ask an agent, list the questions, act
// on one, and the asked agent's reply. The ask answers once it is recorded; the send goes through the message queue.
// With a cardKey it is More context about that card (its workspace's main agent answers); without one it is a free
// question: to `agentId` when given (the agent whose chat ran /ask; a tracked workspace's main agent or contributor),
// else to the workspace's main agent.
export const contextAskRpc = defineRpc({ name: "follow.context-ask", input: lazySchema(() => z.strictObject({
  workspaceId: z.string().min(1).max(200).nullable().optional(), agentId: z.string().min(1).max(200).nullable().optional(), cardKey: z.string().min(1).max(400).nullable().optional(),
  card: z.string().trim().max(300).optional(),
  /** Where the developer asked: Catch up's More context, Your questions' field, or /ask in a chat. Agents' asks are `tool`. */
  via: z.enum(["more", "field", "slash"]).optional(),
  /** Ignored: every ask goes to the card's workspace's main agent. Still accepted, so older callers don't break. */
  target: z.enum(CONTEXT_TARGETS).optional(), ask: z.string().trim().min(1).max(2000), images: imageUploadsSchema.optional() })),
  output: lazySchema(() => z.object({ request: contextRequestSchema, fresh: z.boolean(), note: z.string().optional() })) });
export const contextListRpc = defineRpc({ name: "follow.context-list", input: lazySchema(() => z.strictObject({ workspaceId: z.string().max(200).optional(),
  /** open: asking or an unread answer; tasks: made a task. */
  state: z.enum(HISTORY_FILTERS).optional(), query: z.string().max(200).optional() })), output: lazySchema(() => z.object({ requests: z.array(contextRequestSchema) })) });
/**
 * What to do with a question (Your questions): Done (read; stays in history), Reply (a follow-up question in the same
 * thread, to the same agent), Make a task (an obligation owned by the agent that answered, the Q&A as its note),
 * Withdraw (while asking; a queued message is dropped). An agent's act is recorded as `agent:<id>` and never reads the
 * answer for the developer. `seen` is the client's alone: a chat question's answer landed while its chat was on screen.
 */
export const questionActionRpc = defineRpc({ name: "follow.question-action", input: lazySchema(() => z.strictObject({ id: z.string().min(1).max(80), action: z.enum([...QUESTION_ACTIONS, "seen"]),
  text: z.string().trim().min(1).max(2000).optional(), images: imageUploadsSchema.optional() })),
  output: lazySchema(() => z.object({ request: contextRequestSchema, reply: contextRequestSchema.optional(), taskId: z.string().optional() })) });
/** Catch up's deck as the developer's Home would deal it (agent parity: an agent sees what the developer goes through). */
export const catchUpDeckRpc = defineRpc({ name: "follow.catch-up-deck", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({
  /** Display's filters (shared/filters.ts): the deck deals only what they keep; outsideFilter counts the Needs-you lines waiting elsewhere. */
  filter: z.object({ hosts: z.array(z.string()), projects: z.array(z.string()), labels: z.array(z.string()), name: z.string() }).nullable().optional(),
  outsideFilter: z.number().int().nonnegative().optional(),
  cards: z.array(z.object({ key: z.string(), kind: z.string(), workspaceId: z.string().nullable(), agentId: z.string().nullable(), title: z.string(), line: z.string(),
    questionId: z.string().nullable(), item: z.string().nullable(), context: contextRequestSchema.pick({ id: true, state: true, target: true }).nullable() })) })) });
/**
 * Wait for checks (docs/wait-for-checks.md): the caller's PRs whose checks it waits on. `prs`: URLs, owner/repo#N or
 * numbers; none means every open PR of the caller's workspace. `cancel` stops waiting. One message comes after the turn.
 */
export const waitForChecksRpc = defineRpc({ name: "follow.wait-for-checks", input: lazySchema(() => z.strictObject({ agentId: z.string().min(1).max(200), prs: z.array(z.string().trim().min(1).max(2000)).max(SCALE.perWorkspace).optional(), minutes: z.number().int().min(1).max(720).optional(), cancel: z.boolean().optional() })),
  output: lazySchema(() => z.object({ text: z.string(), waiting: z.array(z.string()), done: z.array(z.object({ pr: z.string(), result: z.string(), text: z.string() })), notFollowed: z.array(z.string()) })) });
/** note_question: the developer's question typed in this agent's chat, recorded by that agent (docs/needs-you.md#your-questions). */
export const noteQuestionRpc = defineRpc({ name: "follow.note-question", input: lazySchema(() => z.strictObject({ agentId: z.string().min(1).max(200), question: z.string().trim().min(1).max(2000),
  /** The answer, given with the question: recorded at once, so a chat question takes one call (no context_reply). */
  answer: z.string().trim().min(1).max(CONTEXT_ANSWER_MAX).optional() })), output: lazySchema(() => z.object({ requestId: z.string(), already: z.boolean(), answered: z.boolean().optional(), next: z.string().optional() })) });
export const contextReplyRpc = defineRpc({ name: "follow.context-reply", input: lazySchema(() => z.strictObject({ agentId: z.string().min(1).max(200), requestId: z.string().min(1).max(80), text: z.string().trim().min(1).max(CONTEXT_ANSWER_MAX) })), output: lazySchema(() => z.object({ ok: z.boolean() })) });
export const rankStatusSchema = lazySchema(() => z.object({ enabled: z.boolean(), running: z.boolean(), lastRunAt: z.string().nullable(), healthLine: z.string(), error: z.string().nullable(), costUsd: z.number().nullable(), notStarted: z.number().int(),
  last: z.object({ ok: z.boolean(), skipped: z.string().nullable(), top: z.string().nullable(), provider: z.string().nullable(), inputTokens: z.number().nullable(), outputTokens: z.number().nullable() }).nullable() }));
export const rankStatusRpc = defineRpc({ name: "follow.rank-status", input: lazySchema(() => z.object({})), output: rankStatusSchema });
/** Starts a ranking and returns at once (a slow model outlasts the plugin RPC timeout); poll follow.rank-status. */
export const rankNowRpc = defineRpc({ name: "follow.rank-now", input: lazySchema(() => z.strictObject({ force: z.boolean().optional() })), output: lazySchema(() => z.object({ started: z.boolean(), running: z.boolean() })) });
export const overseerActRpc = defineRpc({ name: "follow.overseer-act", input: lazySchema(() => z.strictObject({ agentId: idSchema, tool: z.string().max(60), args: z.record(z.string(), z.unknown()).default({}) })), output: lazySchema(() => z.unknown()) });
export const overseerRestartRpc = defineRpc({ name: "follow.overseer-restart", input: lazySchema(() => z.object({})), output: overseerStatusSchema });
/** Settings -> Agents. `catalog` asks for Paseo's provider list (cached ten minutes; `fresh` re-reads it). */
export const agentSettingsRpc = defineRpc({ name: "follow.agent-settings", input: lazySchema(() => z.object({ catalog: z.boolean().optional(), fresh: z.boolean().optional() })), output: agentSettingsViewSchema });
/** A role's saved entry, or the load threshold (`agent_messages_per_hour`, null for the default), or both. */
export const setAgentSettingRpc = defineRpc({ name: "follow.set-agent-setting", input: lazySchema(() => z.strictObject({ role: z.enum(AGENT_ROLES).optional(), entry: savedRoleSchema.nullable().optional(), agent_messages_per_hour: agentMessagesPerHourSchema.nullable().optional() })
  .refine(i => i.role ? i.entry !== undefined : i.entry === undefined && i.agent_messages_per_hour !== undefined, { message: "Give role with entry, or agent_messages_per_hour." })), output: agentSettingsViewSchema });
/** Settings -> Agents -> Wait for background jobs (1.4.0-beta.24). Applies to sessions opened afterwards. */
export const setWaitRpc = defineRpc({ name: "follow.set-wait", input: lazySchema(() => z.strictObject({ enable_wait: z.boolean() })), output: agentSettingsViewSchema });
/** Settings -> Agents -> "Show Progress runs" (agents.json `enable_outside_runs`, docs/outside-runs.md). */
export const setOutsideRunsRpc = defineRpc({ name: "follow.set-outside-runs", input: lazySchema(() => z.strictObject({ progress: z.boolean() })), output: agentSettingsViewSchema });
/**
 * The big features' one switch each (shared/features.mjs, invariant 242): Settings, the usage page and the agent action
 * `set_feature` read and write them here, and nowhere else. The switch lives in the field it always had.
 */
export const featureStateSchema = lazySchema(() => z.object({ id: z.enum(FEATURE_IDS as [FeatureId, ...FeatureId[]]), label: z.string(), category: z.enum(FEATURE_CATEGORIES as [FeatureCategory, ...FeatureCategory[]]), on: z.boolean(), does: z.string(), off: z.string() }));
export const featuresViewSchema = lazySchema(() => z.object({ features: z.array(featureStateSchema) }));
export const featuresRpc = defineRpc({ name: "follow.features", input: lazySchema(() => z.object({})), output: featuresViewSchema });
export const setFeatureRpc = defineRpc({ name: "follow.set-feature", input: lazySchema(() => z.strictObject({ id: z.enum(FEATURE_IDS as [FeatureId, ...FeatureId[]]), on: z.boolean() })), output: featuresViewSchema });

// Getting started (1.4.0-beta.10): the setup flow's progress and its readiness checks. Choices write through the
// Settings screen's own RPCs and settings documents; these only hold where the flow is.
export const onboardingRpc = defineRpc({ name: "follow.onboarding", input: lazySchema(() => z.object({})), output: onboardingViewSchema });
export const setOnboardingRpc = defineRpc({ name: "follow.set-onboarding", input: lazySchema(() => z.strictObject({ action: z.enum(ONBOARDING_ACTIONS), step: stepSchema.optional() })), output: onboardingViewSchema });
/** Run on demand while the flow is open, cached a minute; `fresh` is Check again. Never polled. */
export const onboardingChecksRpc = defineRpc({ name: "follow.onboarding-checks", input: lazySchema(() => z.object({ fresh: z.boolean().optional() })), output: checksSchema });
/**
 * Send to Paseo on the pull request (shared/send-to-paseo.ts): whether its plugin is installed, running and paired with
 * Chrome. Read while setup's card or the Settings section is on screen, cached 10 s; `fresh` is Check again.
 */
export const sendToPaseoRpc = defineRpc({ name: "follow.send-to-paseo", input: lazySchema(() => z.object({ fresh: z.boolean().optional() })), output: sendToPaseoViewSchema });
/** Install: Paseo installs the plugin from npm; turn-on: an installed plugin that is turned off in Paseo. */
/** The Telegram channel (docs/channels.md#settings-and-tools): connect a bot from an attached secret, pair, disconnect. */
export const telegramStatusRpc = defineRpc({ name: "follow.telegram-status", input: lazySchema(() => z.object({})), output: telegramStatusSchema });
/** connect (`secret_file`: the file Attach Secrets wrote), pair (a one-time code), unpair (`who`, or everyone), disconnect, redaction (`enable_redaction`, `rules`). */
export const telegramActRpc = defineRpc({ name: "follow.telegram-act", input: lazySchema(() => z.strictObject({ action: z.enum(["connect", "pair", "unpair", "disconnect", "redaction", "reactions"]), secret_file: z.string().trim().min(1).max(4096).optional(), who: z.string().trim().min(1).max(80).optional(), enable_redaction: z.boolean().optional(), enable_reactions: z.boolean().optional(), rules: z.array(redactionRuleSchema).max(REDACTION_RULES_MAX).optional() })), output: telegramStatusSchema });
/**
 * An agent's message to the developer on Telegram (telegram_send, docs/channels.md#outbound): HTML, once per `key`,
 * to `to` (a paired person's name) or whoever wrote last. A reply to it comes back to the sender.
 */
export const telegramSendRpc = defineRpc({ name: "follow.telegram-send", input: lazySchema(() => z.strictObject({ text: z.string().trim().min(1).max(4096), key: z.string().trim().min(1).max(120), to: z.string().trim().min(1).max(80).optional() })),
  output: lazySchema(() => z.object({ sent: z.boolean(), messageId: z.number().int().nullable(), duplicate: z.literal(true).optional(), filtered: z.literal(true).optional(), plain: z.literal(true).optional() })) });
export const setUpSendToPaseoRpc = defineRpc({ name: "follow.set-up-send-to-paseo", input: lazySchema(() => z.strictObject({ action: z.enum(["install", "turn-on"]) })), output: sendToPaseoViewSchema });
/**
 * Works well with (shared/works-well.ts): which recommended plugins this Paseo has. Read while setup's last step or
 * Settings -> General shows it, cached 10 s; `fresh` is Check again. Install: Paseo installs one from npm.
 */
export const worksWellRpc = defineRpc({ name: "follow.works-well", input: lazySchema(() => z.object({ fresh: z.boolean().optional() })), output: worksWellViewSchema });
export const installRecommendedRpc = defineRpc({ name: "follow.install-recommended", input: lazySchema(() => z.strictObject({ pluginId: z.enum(WORKS_WELL_IDS) })), output: worksWellViewSchema });
/**
 * Settings -> Pull requests -> Shipping PRs, and onboarding's "How do you ship PRs?": the global default, each repository's
 * setting and what auto detected (filesystem checks only, cached; `refresh` re-checks). Never polled.
 */
// The Pull requests page (docs/prs.md#the-pull-requests-page): its search, the badge's cached read, the pane's
// description and images, read marks, sections, and batches (agent tools pr_inbox, pr_detail, set_pr_sections, pr_batch).
const prKeyInput = prKeySchema("Use owner/repo#number keys from pr_inbox.").max(300);
const batchKindSchema = lazySchema(() => z.enum(BATCH_ACTIONS));
const refusalSchema = lazySchema(() => z.object({ key: z.string(), why: z.string() }));
export const prInboxRpc = defineRpc({ name: "follow.pr-inbox", input: lazySchema(() => z.object({ fresh: z.boolean().optional(), wait: z.boolean().optional() })), output: prInboxViewSchema });
export const prInboxBadgeRpc = defineRpc({ name: "follow.pr-inbox-badge", input: lazySchema(() => z.object({})), output: prInboxViewSchema });
// The pane's read (invariant 329): the description and the first page of review threads; `after` reads only the next
// page of threads (body and images empty). A reply, resolve or unresolve acts on one thread a read returned (invariant
// 330); the plan is the dry run of pr_reply and pr_resolve, and the developer's click runs at once.
// `head`: the head the caller knows (invariant 377); a kept read for another head is read again.
export const prDetailRpc = defineRpc({ name: "follow.pr-detail", input: lazySchema(() => z.object({ key: prKeyInput, after: z.string().min(1).max(500).optional(), filesAfter: z.string().min(1).max(500).optional(), head: z.string().min(1).max(200).optional() })), output: lazySchema(() => prDetailSchema.extend({ review: reviewViewSchema.optional() })) });
// One changed file's patch, read when the pane opens the file (invariant 331); `filesAfter` above pages the file list.
export const prPatchRpc = defineRpc({ name: "follow.pr-patch", input: lazySchema(() => z.object({ key: prKeyInput, path: z.string().min(1).max(1000) })), output: prPatchSchema });
const threadInput = { key: prKeyInput, thread: lazySchema(() => z.string().trim().min(1).max(200)), action: lazySchema(() => z.enum(THREAD_ACTIONS)), body: lazySchema(() => z.string().max(REPLY_MAX).optional()) };
export const prThreadPlanRpc = defineRpc({ name: "follow.pr-thread-plan", input: lazySchema(() => z.object(threadInput)), output: threadPlanSchema });
export const prThreadRpc = defineRpc({ name: "follow.pr-thread", input: lazySchema(() => z.object(threadInput)), output: lazySchema(() => z.object({ thread: reviewThreadSchema })) });
// A review written on the description (invariants 384, 385): the PR's unsent comments and summary (`follow.pr-review`,
// no GitHub read), one change to them (`follow.pr-review-act`: add, edit, remove, summary, discard, submit) and its dry
// run (`follow.pr-review-plan`, pr_review's before: the exact body GitHub gets and any refusal).
export const prReviewRpc = defineRpc({ name: "follow.pr-review", input: lazySchema(() => z.object({ key: prKeyInput })), output: reviewViewSchema });
export const prReviewPlanRpc = defineRpc({ name: "follow.pr-review-plan", input: reviewActSchema, output: reviewPlanSchema });
export const prReviewActRpc = defineRpc({ name: "follow.pr-review-act", input: reviewActSchema, output: reviewResultSchema });
/** Faces (invariant 393): each person's forge picture as a data: URL, or null to keep the initials. */
export const avatarsRpc = defineRpc({ name: "follow.avatars", input: lazySchema(() => z.object({ keys: z.array(avatarKeySchema).max(AVATARS_PER_READ) })), output: lazySchema(() => z.object({ avatars: z.record(z.string(), z.string().nullable()) })) });
export const prImageRpc = defineRpc({ name: "follow.pr-image", input: lazySchema(() => z.object({ url: z.string().url().max(4000) })), output: lazySchema(() => z.object({ dataUrl: z.string() })) });
export const prSeenRpc = defineRpc({ name: "follow.pr-seen", input: lazySchema(() => z.object({ key: prKeyInput, updatedAt: z.number() })), output: lazySchema(() => z.object({ ok: z.boolean() })) });
export const prSectionsRpc = defineRpc({ name: "follow.pr-sections", input: lazySchema(() => z.object({})), output: prSectionsSchema });
export const setPrSectionsRpc = defineRpc({ name: "follow.set-pr-sections", input: prSectionsSchema, output: prSectionsSchema });
/** Pick reviewers... (invariant 371): add_reviewers asks these logins (or org/team) instead of the saved list. */
const batchReviewers = lazySchema(() => z.array(reviewerLoginSchema).min(1).max(MAX_REVIEWERS).optional());
export const prBatchPlanRpc = defineRpc({ name: "follow.pr-batch-plan", input: lazySchema(() => z.object({ action: batchKindSchema, keys: z.array(prKeyInput).min(1).max(BATCH_KEYS_MAX), reviewers: batchReviewers })), output: lazySchema(() => z.object({ action: batchKindSchema, runs: z.array(z.object({ key: z.string(), head: z.string(), reviewers: z.array(z.string()).optional() })), refused: z.array(refusalSchema), first: z.array(z.string()) })) });
/** ack: reply once queued; the rows and the Undo then follow follow.pr-inbox's outcomes for `batch` (a-page-batch-replies-once-queued). card: the Assistant card pressed (docs/assistant-cards.md). */
export const prBatchRpc = defineRpc({ name: "follow.pr-batch", input: lazySchema(() => z.object({ action: batchKindSchema, keys: z.array(prKeyInput).min(1).max(BATCH_KEYS_MAX), reviewers: batchReviewers, ack: z.boolean().optional(), card: cardIdSchema.optional() })), output: lazySchema(() => z.object({ results: z.array(z.object({ key: z.string(), state: z.string(), result: z.string(), reviewers: z.array(z.string()).optional() })), refused: z.array(refusalSchema), batch: z.string().optional(), boot: z.string().optional() })) });

// PR statistics (docs/pr-stats.md): the model the page and pr_stats read, Settings -> PR statistics, and its writes.
export const prStatsRpc = defineRpc({ name: "follow.pr-stats", input: prStatsInputSchema, output: prStatsOutputSchema });
export const prStatsSettingsRpc = defineRpc({ name: "follow.pr-stats-settings", input: lazySchema(() => z.object({ repo: statsRepoName.optional(), estimate: z.boolean().optional() })), output: statsSettingsViewSchema });
export const setPrStatsRpc = defineRpc({ name: "follow.set-pr-stats", input: setPrStatsInputSchema, output: statsSettingsViewSchema });
export const prWorkflowRpc = defineRpc({ name: "follow.pr-workflow", input: lazySchema(() => z.object({ refresh: z.boolean().optional() })), output: prWorkflowViewSchema });
/** `{ repo, setting }` sets one repository (`setting: null` inherits the default); `default` sets the default. */
export const setPrWorkflowRpc = defineRpc({ name: "follow.set-pr-workflow", input: setPrWorkflowInputSchema, output: prWorkflowViewSchema });
/** What's new and the release notes: this host's version record and every shipped note. Never polled. */
export const releaseNotesRpc = defineRpc({ name: "follow.release-notes", input: lazySchema(() => z.object({})), output: releaseNotesViewSchema });
/** What's new was closed for `version`: the host-wide record, for apps without local storage. Only moves forward. */
export const whatsNewSeenRpc = defineRpc({ name: "follow.whats-new-seen", input: lazySchema(() => z.strictObject({ version: z.string().max(64) })), output: releaseNotesViewSchema });
/**
 * Settings -> General (and onboarding's Updates step). `check` asks the registry now: "settings" when the screen opens
 * (skipped when a check ran in the last minute, or Mode is Off), "manual" for Check now. Without it, no request.
 */
export const updatesRpc = defineRpc({ name: "follow.updates", input: lazySchema(() => z.strictObject({ check: z.enum(["settings", "manual"]).optional() })), output: updatesViewSchema });
export const setUpdatesRpc = defineRpc({ name: "follow.set-updates", input: setUpdatesInputSchema, output: updatesViewSchema });
/** Install now. Without `anyway` it still waits for a quiet moment; `anyway` installs even with agents mid-turn. */
export const installUpdateRpc = defineRpc({ name: "follow.install-update", input: lazySchema(() => z.strictObject({ version: z.string().max(64), anyway: z.boolean().optional() })), output: updatesViewSchema });
/** The Hosts card hands each host what it saw of every host (invariant 493): updates_status's `hosts`, "when last seen". */
export const hostsSeenRpc = defineRpc({ name: "follow.hosts-seen", input: hostsSeenSchema, output: lazySchema(() => z.object({ ok: z.boolean() })) });
/** Hides a Home update notice on every device (until the next version, for "available"). */
/** The developer's IANA timezone, from their Follow-up client: an agent tool's "tonight"/"tomorrow" resolve in it. */
/**
 * A part of the workspace view a boundary left out (one-row-never-blanks-the-view, invariant 266), reported from the
 * client so a phone's failure is readable on the host (server/client-drops.ts). Code-side facts only: never a title,
 * an id or any other text the developer or an agent wrote.
 */
export const clientDropSchema = lazySchema(() => z.strictObject({
  part: z.enum(["row", "section", "reader", "card", "value"]),
  section: z.string().regex(/^[a-z-]{1,40}$/).nullable(),
  message: z.string().max(300),
  stack: z.array(z.string().max(200)).max(5),
  platform: z.string().regex(/^[a-z]{1,20}$/),
}));
export const clientDropRpc = defineRpc({ name: "follow.client-drop", input: clientDropSchema, output: lazySchema(() => z.object({ ok: z.boolean() })) });
export const clientTimeZoneRpc = defineRpc({ name: "follow.client-time-zone", input: lazySchema(() => z.strictObject({ timeZone: z.string().min(1).max(64) })), output: lazySchema(() => z.object({ ok: z.boolean() })) });
/** 2.0's move to the new plugin id: ask again after it rolled back or failed (same quiet rule as an update). */
export const retryMoveRpc = defineRpc({ name: "follow.retry-move", input: lazySchema(() => z.strictObject({})), output: updatesViewSchema });
export const dismissUpdateNoticeRpc = defineRpc({ name: "follow.dismiss-update-notice", input: lazySchema(() => z.strictObject({ id: z.string().max(120) })), output: updatesViewSchema });

/**
 * Report an issue (server/report-issue/, the sheet in client/report-issue.tsx). The sheet opens a workspace for the report
 * whose agent files the issue with follow_report_issue after its own dry run and the developer's yes.
 */
export const reportKindSchema = lazySchema(() => z.enum(["bug", "feature", "feedback"]));
/**
 * Where Report an issue's Send would open the report's workspace: the project of `workspaceId` (where the sheet was
 * opened; Home's pick otherwise), and that workspace as the report's subject. `project` null: no place (no project,
 * or the host can't share a root), so the sheet offers Open on GitHub.
 */
export const reportPlaceRpc = defineRpc({ name: "follow.report-issue-place", input: lazySchema(() => z.object({ workspaceId: z.string().max(200).optional() })),
  output: lazySchema(() => z.object({ fromWorkspaceId: z.string().nullable(), project: z.object({ projectId: idSchema, title: z.string() }).nullable(), subject: z.object({ id: idSchema, title: z.string() }).nullable() })) });
/** Send: opens a workspace for the report in `fromWorkspaceId`'s project with one agent that does the work; `workspaceId` is what it's about. */
export const reportSendRpc = defineRpc({ name: "follow.report-issue-send", input: lazySchema(() => z.object({ kind: reportKindSchema, text: z.string().max(8000), error: z.string().max(2000).nullable().optional(), fromWorkspaceId: z.string().max(200).nullable().optional(), /** The workspace the report is about (its subject, structure only). */ workspaceId: z.string().max(200).nullable().optional() })),
  output: lazySchema(() => z.object({ reportId: z.string(), agentId: idSchema, workspaceId: idSchema, title: z.string() })) });
/** Reports that ended and haven't been shown (the toast with the issue's link), and how many are still open; `seen` marks shown ones. */
const reportOutcomeSchema = lazySchema(() => z.object({ id: z.string(), kind: reportKindSchema, title: z.string(), state: z.enum(["filed", "link", "delivered", "cancelled", "failed"]), url: z.string().nullable(), issueTitle: z.string().nullable(), reason: z.string().nullable(),
  /** A delivered report: the workspace on this host it went to (invariant 470). */
  where: z.string().nullable().optional() }));
/**
 * Settings -> General -> Developer (invariant 470): where Follow-up's reports go, GitHub issues (null) or a followed
 * workspace on this host. `available` false: the chosen workspace is no longer followed or was archived, so reports go
 * to GitHub until another is picked.
 */
const reportDestinationSchema = lazySchema(() => z.object({ workspaceId: idSchema.nullable(), title: z.string().nullable(), available: z.boolean(), workspaces: z.array(z.object({ id: idSchema, title: z.string() })) }));
export const reportDestinationRpc = defineRpc({ name: "follow.report-destination", input: lazySchema(() => z.object({})), output: reportDestinationSchema });
export const setReportDestinationRpc = defineRpc({ name: "follow.set-report-destination", input: lazySchema(() => z.object({ workspaceId: idSchema.nullable() })), output: reportDestinationSchema });
export const reportOutcomesRpc = defineRpc({ name: "follow.report-issue-outcomes", input: lazySchema(() => z.object({ seen: z.array(z.string().max(100)).max(50).optional() })),
  output: lazySchema(() => z.object({ outcomes: z.array(reportOutcomeSchema), open: z.number() })) });
/** Open on GitHub (no agent to send to): a prefilled new-issue link carrying the redacted versions block. */
export const reportLinkRpc = defineRpc({ name: "follow.report-issue-link", input: lazySchema(() => z.object({ kind: reportKindSchema, text: z.string().max(8000) })), output: lazySchema(() => z.object({ url: z.string() })) });

/**
 * The chat's created-agent / created-workspace cards (shared/created.ts): live facts for the ids they show, from the
 * engine's directory snapshot (the same cached rows the engine and task lines read; no daemon list call, nothing woken)
 * and Follow-up's store.
 */
const followLineSchema = lazySchema(() => z.object({ question: z.object({ id: z.string(), title: z.string() }).nullable(),
  chips: z.array(z.object({ text: z.string(), tone: z.enum(["success", "danger", "warning", "merged", "muted"]) })), line: z.string().nullable() }));
// New (shared/dispatch.ts, server/dispatch.ts): start work from a Linear issue, a GitHub issue or PR, a link or the
// developer's words. The dispatch records and replies; the workspace and agent start after the reply.
const dispatchIdInput = lazySchema(() => z.strictObject({ dispatchId: idSchema }));
export const dispatchSourcesRpc = defineRpc({ name: "follow.dispatch-sources", input: lazySchema(() => z.strictObject({ fresh: z.boolean().optional(), query: z.string().trim().min(1).max(200).optional() })), output: lazySchema(() => z.unknown()) });
export const dispatchPreviewRpc = defineRpc({ name: "follow.dispatch-preview", input: dispatchInputSchema, output: lazySchema(() => z.unknown()) });
export const dispatchRpc = defineRpc({ name: "follow.dispatch", input: lazySchema(() => dispatchInputSchema.extend({ expectHash: z.string().max(40).optional() })), output: lazySchema(() => z.unknown()) });
export const dispatchRecordsRpc = defineRpc({ name: "follow.dispatch-records", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({ records: z.array(dispatchRecordSchema) })) });
export const dispatchUndoRpc = defineRpc({ name: "follow.dispatch-undo", input: dispatchIdInput, output: dispatchRecordSchema });
export const dispatchActionsRpc = defineRpc({ name: "follow.dispatch-actions", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({ actions: z.array(dispatchActionSchema), edited: z.boolean() })) });
export const setDispatchActionsRpc = defineRpc({ name: "follow.set-dispatch-actions", input: lazySchema(() => z.strictObject({ change: actionChangeSchema })), output: lazySchema(() => z.object({ actions: z.array(dispatchActionSchema) })) });
export const dispatchSettingsRpc = defineRpc({ name: "follow.dispatch-settings", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.unknown()) });
export const setDispatchSettingsRpc = defineRpc({ name: "follow.set-dispatch-settings", input: settingsChangeSchema, output: lazySchema(() => z.unknown()) });
// The Morning brief's Linear queue (shared/linear-queue.ts, server/linear-queue.ts, docs/morning-brief.md). `open` is the
// developer opening the brief: it marks the read "since" stands on and sweeps when the snapshot is older than 6 h.
// Agents read without `open` (linear_queue), so an agent never moves the developer's "since".
export const linearQueueInputSchema = lazySchema(() => z.strictObject({
  filter: z.enum(["all", "no-workspace", "changed"]).optional(),
  since: z.string().datetime({ offset: true }).nullable().optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  open: z.boolean().optional(),
}));
export const linearQueueRpc = defineRpc({ name: "follow.linear-queue", input: linearQueueInputSchema, output: lazySchema(() => z.unknown()) });
// `wait: false` (the queue screen's Sweep now): reply at once with `{ running: true }` and poll the view; agents wait.
/** The Overseer row's day signal: today's message title, its dot until opened, its build state; `key` moves when it changes. */
export const daySignalSchema = lazySchema(() => z.object({ line: z.string(), dot: z.boolean(), running: z.boolean(), key: z.string(), day: z.string().optional() }));
// The daily message (shared/daily-message.ts, server/daily-message.ts): today's message and the row's signal, opened
// (host-scoped), Regenerate (answers at once: started, running or recent).
export const dailyMessageRpc = defineRpc({ name: "follow.daily-message", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({
  message: z.unknown().nullable(), signal: z.object({ line: z.string(), dot: z.boolean() }).nullable(), seenAt: z.string().nullable(), timeZone: z.string(),
  running: z.boolean(), lastRegenAt: z.string().nullable() })) });
export const dailyMessageSeenRpc = defineRpc({ name: "follow.daily-message-seen", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({ seenAt: z.string() })) });
export const regenerateDayRpc = defineRpc({ name: "follow.regenerate-day", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.object({ state: z.enum(["started", "running", "recent"]), at: z.string().nullable() })) });
export const sweepQueueRpc = defineRpc({ name: "follow.sweep-queue", input: lazySchema(() => z.strictObject({ wait: z.boolean().optional() })), output: lazySchema(() => z.unknown()) });
// Settings -> Morning brief (shared/morning-brief.ts, server/morning-brief.ts): the queue's settings, the plan link and
// its finder, and the pickers' chat search.
export const briefSettingsRpc = defineRpc({ name: "follow.brief-settings", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.unknown()) });
export const setBriefSettingsRpc = defineRpc({ name: "follow.set-brief-settings", input: queueChangeSchema, output: lazySchema(() => z.unknown()) });
export const briefPlanRpc = defineRpc({ name: "follow.brief-plan", input: briefPlanInputSchema, output: lazySchema(() => z.unknown()) });
export const setBriefPlanRpc = defineRpc({ name: "follow.set-brief-plan", input: planChangeSchema, output: lazySchema(() => z.unknown()) });
// The brief's sources (shared/brief-sources.ts, server/brief-sources.ts): `check` asks mcpproxy what it has now (Settings
// sends it on open).
export const briefSourcesRpc = defineRpc({ name: "follow.brief-sources", input: lazySchema(() => z.strictObject({ check: z.boolean().optional() })), output: lazySchema(() => z.unknown()) });
export const setBriefSourcesRpc = defineRpc({ name: "follow.set-brief-sources", input: sourcesChangeSchema, output: lazySchema(() => z.unknown()) });
// Setup by conversation (shared/source-setup.ts, server/source-setup.ts): the Overseer's setup tools and its cards.
/** What connecting gives you and what the agent CLIs list, with health: no turn, no read. */
export const sourcesScanRpc = defineRpc({ name: "follow.sources-scan", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.unknown()) });
/** One read of one server, shown as a count (its listing turn first if none looked at it). */
export const sourceTestRpc = defineRpc({ name: "follow.source-test", input: lazySchema(() => z.strictObject({ server: z.string().trim().min(1).max(200) })), output: lazySchema(() => z.unknown()) });
/** The connect dry run: the exact `claude mcp add` command and its scope. Runs nothing. */
export const sourceConnectPlanRpc = defineRpc({ name: "follow.source-connect-plan", input: connectInputSchema, output: lazySchema(() => z.unknown()) });
/** Connect (invariant 340): the developer's Apply, or an agent's confirmed source_connect. */
export const sourceConnectRpc = defineRpc({ name: "follow.source-connect", input: connectInputSchema, output: lazySchema(() => z.unknown()) });
/** A sign-in link; with `callback`, finish a CLI login with the pasted address (invariant 341). */
export const sourceSignInRpc = defineRpc({ name: "follow.source-sign-in", input: lazySchema(() => z.strictObject({ server: z.string().trim().min(1).max(200), callback: z.string().max(4000).optional() })), output: lazySchema(() => z.unknown()) });
/** Set up: start the Overseer if needed (this click is the consent) and ask it to set up the developer's sources. */
export const sourceSetupStartRpc = defineRpc({ name: "follow.source-setup-start", input: lazySchema(() => z.strictObject({ ask: z.string().trim().max(300).optional() }).default({})), output: lazySchema(() => z.object({ agentId: z.string().nullable() })) });
/** Whether setup is running (the panel's layout) and when it last finished. */
export const sourceSetupStateRpc = defineRpc({ name: "follow.source-setup-state", input: lazySchema(() => z.strictObject({ finish: z.boolean().optional() }).default({})), output: lazySchema(() => z.object({ startedAt: z.string().nullable(), finishedAt: z.string().nullable(), active: z.boolean(), tested: z.record(z.string(), z.string()), applied: z.record(z.string(), z.string()) })) });
export const briefChatSearchRpc = defineRpc({ name: "follow.brief-chat-search", input: lazySchema(() => z.strictObject({ kind: z.enum(["people", "channels", "docs", "file", "trackers", "calendars"]), query: z.string().trim().min(1).max(1_000) })), output: lazySchema(() => z.unknown()) });
// Compass (shared/compass.ts, server/compass.ts, docs/compass.md): the sources that set the developer's priorities.
export const compassRpc = defineRpc({ name: "follow.compass", input: lazySchema(() => z.strictObject({ workspace: z.string().min(1).max(200).optional() })), output: lazySchema(() => z.unknown()) });
export const compassFindRpc = defineRpc({ name: "follow.compass-find", input: lazySchema(() => z.strictObject({ kind: z.enum(["people", "channels", "docs", "file", "trackers", "calendars"]), query: z.string().trim().min(1).max(1_000) })), output: lazySchema(() => z.unknown()) });
export const setCompassRpc = defineRpc({ name: "follow.set-compass", input: compassSetSchema, output: lazySchema(() => z.unknown()) });
export const readCompassRpc = defineRpc({ name: "follow.read-compass", input: lazySchema(() => z.strictObject({})), output: lazySchema(() => z.unknown()) });
/** Why it matters' menu and compass_note: pin, edit, unpin a note, or tell its workspace's main agent. */
export const compassNoteRpc = defineRpc({ name: "follow.compass-note", input: noteActionSchema, output: lazySchema(() => z.unknown()) });
/** why_suggested: the notes behind a workspace, an issue or a note, and how each was matched. */
export const whySuggestedRpc = defineRpc({ name: "follow.why-suggested", input: lazySchema(() => z.strictObject({ workspace: z.string().min(1).max(200).optional(), issue: z.string().min(1).max(60).optional(), note: z.string().min(1).max(80).optional() })), output: lazySchema(() => z.unknown()) });
export const createdItemsRpc = defineRpc({ name: "follow.created-items",
  input: lazySchema(() => z.strictObject({ agentIds: z.array(idSchema).max(40), workspaceIds: z.array(idSchema).max(40) })),
  output: lazySchema(() => z.object({
    agents: z.record(z.string(), z.object({ title: z.string().nullable(), state: z.enum(["working", "idle", "closed", "archived"]), workspaceId: z.string().nullable(), main: z.boolean() })),
    workspaces: z.record(z.string(), z.object({ name: z.string().nullable(), follow: followLineSchema.nullable() })),
  })) });

/**
 * Every agent's title and workspace, for Home's search (a-change-sends-only-what-changed, invariant 253): one
 * `[id, title, workspaceId]` row per agent from the worker's directory, instead of the client listing every page of
 * Paseo's agent snapshots at connect. Paseo's agent subscription keeps the titles current after it.
 */
export const agentTitlesRpc = defineRpc({ name: "follow.agent-titles", input: lazySchema(() => z.object({})),
  output: lazySchema(() => z.object({ agents: z.array(z.tuple([z.string(), z.string().nullable(), z.string().nullable()])),
    /** False before the worker's first directory read (it answers from that cache, never waiting on Paseo): ask again soon. */
    ready: z.boolean(),
    /** Each workspace's newest agent activity (Paseo's `lastActivityAt`), for Display's Active filter (invariant 294). Absent from older workers. */
    active: z.record(z.string(), z.string()).optional() })) });

/**
 * Other plugins' asks (shared/alerts.ts, invariant 262). `follow.attention-set` is called by other plugins' servers
 * (the kit's callPlugin): it replaces the caller's set. The contract is fixed; adopters code against it.
 */
export const attentionSetRpc = defineRpc({ name: "follow.attention-set", input: attentionSetInput, output: attentionSetOutput });
/** Every live item, Home-level and per workspace: what an agent reads before `alert_action`. */
export const alertsRpc = defineRpc({ name: "follow.alerts", input: lazySchema(() => z.object({})), output: lazySchema(() => z.object({
  home: z.array(alertSchema), workspaces: z.array(z.object({ workspaceId: idSchema, title: z.string().nullable(), alerts: z.array(alertSchema) })) })) });
/** The row's one button: runs the item's action on the plugin that sent it. `id` is `<source>/<key>`. */
/** `value`: what the row's field holds (`action.field`), sent to the plugin for this one press and never kept. `url`: a link button's https link. */
export const alertActRpc = defineRpc({ name: "follow.alert-act", input: lazySchema(() => z.strictObject({ id: z.string().min(3).max(200), value: z.string().max(FIELD_VALUE_MAX).optional() })), output: lazySchema(() => z.object({ ok: z.boolean(), gone: z.boolean().optional(), text: z.string(), url: z.string().optional() })) });
// Approve or Decline on an agent's request to install or start outside code (shared/approvals.ts, invariant 310). The
// developer's only: an agent's call is refused, so no agent tool runs it.
export const approvalActRpc = defineRpc({ name: "follow.approval-act", input: approvalActInput, output: approvalActOutput });

/**
 * Subscriptions (Paseo 0.16, `client.subscribe`): the polled reads above as pushes from the worker's own state
 * (server/feeds.ts). Plain objects rather than `defineSubscription`, which a 0.15 host's SDK doesn't have; on 0.15 the
 * client keeps polling the RPCs (`client/feeds.ts`). Each pushes its current value first, then only real changes.
 */
const subscription = <I extends z.ZodType, E extends z.ZodType>(name: string, input: I, event: E): PluginSubscriptionContract<I, E> => ({ name, input, event });
export const workspacesFeed = subscription("follow.workspaces-feed", lazySchema(() => z.object({ since: z.number().optional(), patch: z.boolean().optional() })),
  lazySchema(() => z.object({ revision: z.number(), since: z.number().optional(), full: z.boolean(), workspaces: z.array(listEntrySchema), patches: z.array(entryPatchSchema).optional(), removed: z.array(z.string()), reads: readStampsSchema.optional(), error: z.string().nullable(), fingerprint: z.string().optional() })));
export const inboxFeed = subscription("follow.inbox-feed", lazySchema(() => z.object({})), inboxListRpc.output);
/** Home's extras: priorities, the ranker, the Overseer and the usage meters (without the worker's live resources). */
export const homeFeed = subscription("follow.home-feed", lazySchema(() => z.object({})), lazySchema(() => z.object({
  priorities: prioritiesRpc.output.shape.items, rank: rankStatusSchema, overseer: overseerStatusSchema,
  usage: usageSchema.nullable(),
  /** False when Smart Session's data directory can't be watched: the client reads usage once a minute instead. */
  usageLive: z.boolean(),
  /** Catch up's More context asks (pushed when one is asked or answered); absent from an older worker. */
  context: z.array(contextRequestSchema).optional(),
  /** New's recent dispatches (Home's row: in progress, failed, Undo); absent from an older worker. */
  dispatches: z.array(dispatchRecordSchema).optional(),
  /** Whether any repository has PR statistics (on or paused): Home's PR stats icon shows only then. Absent from an older worker. */
  prStats: z.boolean().optional(),
  /** The raised Linear issues in Needs you (Q8) and the queue's revision; pushed when a sweep or a dismissal changes them. */
  queue: queueNeedsSchema.optional(),
  /** Other plugins' Home-level rows (no workspace Follow-up tracks; shared/alerts.ts); absent from an older worker. */
  alerts: z.array(alertSchema).optional(),
  /** Each workspace's first live Compass note as one line (Home rows, Catch up); absent from an older worker. */
  compass: compassLinesSchema.optional(),
  /** Today's message on the Overseer row (invariant 323): its title, the unread dot (host-scoped) and whether a build runs. */
  day: daySignalSchema.nullable().optional(),
  /** The installed version, so a reconnected or reloaded app refetches what it read for the old one (invariant 198). */
  version: z.string().max(64).optional(),
})));
export const displayFeed = subscription("follow.display-feed", lazySchema(() => z.object({})), lazySchema(() => z.object({ status: z.string(), revision: z.string().optional(), values: z.unknown().optional() })));
/**
 * The PR stats page's feed for one repository: its sync status, pushed when a run ends or a setting changes. While it
 * is open the repository syncs every 5 minutes instead of hourly (`PrStats.watching`); the page re-reads its model
 * when the status moves. Only the page subscribes, and only while it is on screen.
 */
export const prStatsFeed = subscription("follow.pr-stats-feed", lazySchema(() => z.object({ repo: statsRepoName })), lazySchema(() => z.object({
  repo: z.string(), state: z.enum(["on", "paused", "off"]), lastSyncAt: z.number().nullable(), records: z.number().int(), coveredTo: z.number().nullable(),
  waiting: statsStatusSchema.shape.waiting, error: statsStatusSchema.shape.error,
})));
/** Each copy's synced settings with their stamps (invariant 481), pushed when one moves: the app catches up without polling. */
export const settingsFeed = subscription("follow.settings-feed", lazySchema(() => z.object({})), syncViewSchema);
export const FEEDS = [workspacesFeed, inboxFeed, homeFeed, displayFeed, prStatsFeed, settingsFeed] as const;
/**
 * Moving a workspace's Follow-up state to another host (shared/workspace-transfer.ts). Another plugin that moves or
 * copies workspaces (Transfer) calls these on each host's worker: export on the source, import on the destination after
 * the workspace and its agents arrived, then, for a move, moved on the source. Not for agents or the client.
 */
export const workspaceExportRpc = defineRpc({ name: "follow.workspace-export", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, mode: z.enum(["move", "copy"]) })),
  output: lazySchema(() => z.object({ bundle: workspaceBundleSchema, counts: z.object({ tasks: z.number(), timed: z.number(), prs: z.number(), links: z.number() }) })) });
export const workspaceImportRpc = defineRpc({ name: "follow.workspace-import", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, bundle: z.unknown(), agentMap: z.record(idSchema, idSchema) })),
  output: lazySchema(() => z.object({ tasks: z.number(), prs: z.number(), links: z.number(), tracked: z.boolean() })) });
export const workspaceMovedRpc = defineRpc({ name: "follow.workspace-moved", input: lazySchema(() => z.strictObject({ workspaceId: idSchema, host: z.string().trim().min(1).max(120) })),
  output: lazySchema(() => z.object({ tasks: z.number() })) });

/**
 * Dictation in Follow-up's boxes through the paseo-dictation plugin's local engine (invariant 482, server/dictation-engine.ts).
 * `follow.dictation-check` says whether the engine answers (the kit's ok / absent / unknown): only "ok" shows a mic.
 * `follow.dictation` relays one socket op. The developer's only: dictating needs their microphone, and the dictation
 * plugin's own agent tools already cover Retry, Download and Delete of a saved recording.
 */
const dictationId = lazySchema(() => z.string().regex(/^[A-Za-z0-9_-]{6,64}$/));
export const dictationCheckRpc = defineRpc({ name: "follow.dictation-check", input: lazySchema(() => z.object({})),
  output: lazySchema(() => z.object({ state: z.enum(["ok", "absent", "unknown"]), version: z.number().nullable() })) });
const dictationRecordingSchema = lazySchema(() => z.object({ id: z.string(), state: z.enum(["recording", "transcribing", "done", "failed", "cancelled"]), text: z.string(), pending: z.number(), error: z.string().optional() }));
export const dictationRpc = defineRpc({ name: "follow.dictation",
  input: lazySchema(() => z.discriminatedUnion("op", [
    z.object({ op: z.literal("start"), id: dictationId }),
    z.object({ op: z.literal("chunk"), id: dictationId, seq: z.number().int().min(0).max(9999), pcm: z.string().max(2_000_000) }),
    z.object({ op: z.literal("finish"), id: dictationId, total: z.number().int().min(0).max(10000) }),
    z.object({ op: z.enum(["cancel", "retry", "inserted", "get", "wav"]), id: dictationId }),
    z.object({ op: z.literal("warm") }),
  ])),
  output: lazySchema(() => z.object({
    recording: dictationRecordingSchema.nullable().optional(),
    seq: z.number().optional(),
    /** `wav`: the whole recording as a base64 .wav, and a file name for it. */
    wav: z.string().optional(), name: z.string().optional(),
    /** `warm`: why the model couldn't load, or null. */
    problem: z.string().nullable().optional(),
  })) });

// Issue triage (the Pull requests page's Issues view, docs/prs.md#issues).
export const issueTriageRpc = defineRpc({ name: "follow.issue-triage", input: lazySchema(() => z.object({ repo: z.string().max(200).nullable().optional(), fresh: z.boolean().optional() })), output: triageViewSchema });
export const issueDecideRpc = defineRpc({ name: "follow.issue-decide", input: lazySchema(() => z.object({
  repo: z.string().min(3).max(200), number: z.number().int().positive(), decision: decisionSchema,
  duplicateOf: z.number().int().positive().optional(), workspaceId: z.string().max(200).optional(), undo: z.boolean().optional(),
  by: z.enum(["developer", "agent"]).optional(),
})), output: decisionRecordSchema });
/** decide_issue's dry run: what the decision does on GitHub, or why it is refused. */
export const issueDecidePlanRpc = defineRpc({ name: "follow.issue-decide-plan", input: lazySchema(() => z.object({
  repo: z.string().min(3).max(200), number: z.number().int().positive(), decision: decisionSchema,
  duplicateOf: z.number().int().positive().optional(), workspaceId: z.string().max(200).optional(), undo: z.boolean().optional(),
})), output: lazySchema(() => z.object({ repo: z.string(), number: z.number(), title: z.string(), decision: decisionSchema, does: z.string().nullable(), refused: z.string().nullable() })) });
