import { machineCostOf, ownWindow, usageStats, type MeterWindow, type UsagePeriod, type UsageStats } from "./shared/usage-stats";
import { FOLDED_CONTEXT_NOTE } from "./shared/one-ask";
import { NO_QUEUE, requeue, resolveQueue, type RepoQueue } from "./shared/merge-queue";
import { mergeUsageStats, seenParts, type UsageHostInput, type UsageSeen } from "./shared/usage-fleet";
import { githubUsage, ingestCommands, withGithub } from "./server/github-usage";
import { jobRuns } from "./server/job-runs";
import { activityTone, followUpActivity, type JobId } from "./shared/activity-page";
import { autoTurnsPerHour } from "./shared/send-decision";
import { meters as usageMeters } from "./shared/usage";
import { writeFileAtomic } from "./server/atomic-write";
import { pathToFileURL } from "node:url";
import { newestActivity } from "./shared/home-arrange";
import { plainError } from "./shared/errors";
import { TranscriptTitleLookup, TranscriptTitleStore, trackedTitleTranscripts } from "./server/transcript-titles";
import { fillLinkedTitles, fillWorkspaceTitles, localTitles, workspaceNeedsTitles, type TitleIndex } from "./shared/local-titles";
import { settleWithin, stopWorker } from "./server/teardown";
import { Alerts } from "./server/alerts";
import { AgentApprovals } from "./server/approvals";
import { rpcBridge as makeRpcBridge } from "./server/rpc-bridge";
import { realpathNearest } from "./server/write-through";
import { pluginCaller } from "./server/call-plugin/index";
import { EngineLink, engineSocketPath, relayDictation } from "./server/dictation-engine";
import { ALERT_TTL, parseAlertId } from "./shared/alerts";
import { WriteHealth } from "./server/write-behind";
import { actorBy, actorOf, type Actor } from "./shared/actor";
import { TICK_MS } from "./shared/poll";
import { PluginMove } from "./server/plugin-move";
import { recordDrop } from "./server/client-drops";
import { TelegramChannel } from "./server/telegram";
import type { ChannelTarget } from "./shared/channel";
import { searchRows } from "./shared/search";
import { moveData, dataDirs, writeLegacyHeartbeat, type DataMove } from "./server/data-move";
import { isRecovery, withRuntimePrelude, invokeSelf, PLUGIN_ID } from "./shared/legacy";
import { displayPreferences, followUpRowMigration, rankerEnabled, trustBypassEnabled } from "./shared/display";
import { DEFAULT_QUESTION_MODE, QUESTION_DEDUPE_MIGRATION, anyAnsweredInChat, dropUnsentAnswers, collapseDuplicateQuestions, questionPreferences, type QuestionMode } from "./shared/questions";
import { askQuestion, coverNote, needsYouQuestions, recordAnswer, settleTaskAsks, syncTaskQuestions, turnQuestionsRecord, withdrawQuestion } from "./server/questions";
import { dismissItem, dismissedNeeds, undoDismissItem } from "./server/dismiss";
import { developerSetSpec } from "./server/spec";
import { Cards, CardsStore } from "./server/cards";
import { ASSISTANT_CARDS, assistantBlockRefusal, cardContents, cardSummary, freshness, type AgentNow } from "./shared/cards";
import type { PluginServerContext, PluginHandlerContext, PluginHookContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import type { PluginRpcContract, PluginSubscriptionContract } from "@getpaseo/plugin";
import { ValueFeed, WorkspacesFeed } from "./server/feeds";
import { subscription, type Cleanup } from "./server/subscription";
import { ContextRequests, contextRecipient, questionRecipient } from "./server/context-requests";
import { agentQuestionPrompt, noteQuestionNext, questionHistory, questionsByWorkspace, questionTask } from "./shared/your-questions";
import { agentContextPrompt, contextFor, deckCards, needsSource, type ContextVia } from "./shared/catch-up";
import { buildHome, followUpLog, lastWorkdayEnd, raisedLeads } from "./shared/home";
import { arrangeHome, needsNow, parseHomeView } from "./shared/home-arrange";
import { filterOf } from "./shared/filters";
import { workspaceNow } from "./shared/now";
import { needsYou } from "./shared/attention";
import type { SortMode } from "./shared/sort";
import type { ZodType, output as zOutput } from "zod";
import { mkdir, writeFile } from "node:fs/promises";
import { DISMISSED_ASK_NOTE, isTimeZone, sameAsk } from "./shared/inbox";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { activityPage, agentView, boundHistory } from "./shared/history";
import * as rpc from "./shared/contracts";
import { LogRing } from "./server/report-issue/diagnostics";
import { followUpReporter } from "./server/report-issue-adapter";
import { reportDestinationView, reportTarget } from "./server/report-local";
import { githubApi } from "./server/github-api";
import { githubSetup } from "./server/github-setup";
import { GithubOffError, githubOffText } from "./shared/github-setup";
import { browserRepositories, browserWorkspaces, prClaims, prOwner } from "./server/pr-owner";
import { bundleCounts, exportBundle, importLinks, importWorkspace, markMoved, parseBundle } from "./shared/workspace-transfer";
import { type State, type Workspace } from "./shared/model";
import { bandNote, hotNote, hotWhere, lanesOf } from "./shared/coordination";
import { createdItems } from "./server/created-items";
import { registerPr } from "./server/register-pr";
import { TurnLoad } from "./server/turn-load";
import { handoffsWaiting } from "./shared/coordination";
import { loadLine } from "./shared/agent-text.mjs";
import { isWorkspaceRoot } from "./server/workspace-agent";
import { BackgroundAgents, backgroundAgentsFile } from "./server/background-agents";
import { mayEnroll, recordedRecoveryAgent } from "./server/tasks";
import { Store } from "./server/store";
import { PriorityStore } from "./server/priorities";
import { freshPriorities } from "./shared/priorities";
import { UsageReader } from "./server/usage";
import { quotaHintOf } from "./shared/quota-stop";
import { Engine, agentWorkspace, findWorkspace } from "./server/engine";
import { turnStarted, turnEnded, agentTrackedWorkspace, settleFromChat } from "./server/turn-events";
import { TurnTimeline } from "./server/turn-timeline";
import { nextMessageInfo } from "./shared/task-rows";
import { sendingOf } from "./shared/sending";
import { Github } from "./server/github";
import { PrStats } from "./server/pr-stats";
import { withGiteaStats } from "./server/gitea-stats";
import { FleetStore } from "./server/fleet";
import { HostsSeenStore } from "./server/hosts-seen";
import { SettingsSync, agentsAdapter, dispatchAdapter, documentAdapter, followAdapter, mapStoreAdapter, updatesAdapter } from "./server/settings-sync";
import { SCALE } from "./shared/scale";
import { ASSISTANT_FLEET_CONTRACT, assistantHereLine } from "./shared/assistant-host";
import { pendingRepair, repairOf } from "./server/pr-send-fix";
import { sendItems } from "./shared/send-words";
import { ReviewerConfigStore, ReviewerSuggestions, lastAskedFromHistory } from "./server/reviewer-config";
import { lastAsked, mergeAsked, repoKey } from "./shared/reviewers";
import { Graphite } from "./server/graphite";
import { BrowserBridge } from "./server/browser-bridge";
import { PrActions } from "./server/pr-actions";
import { AgentActions, AGENT_TOOLS, controlAndSend, type AgentTool } from "./server/agent-actions";
import { SendToPaseoSetup, installSource, serverIdFrom, CACHE_MS as SEND_CACHE_MS } from "./server/send-to-paseo";
import { WorksWell, CACHE_MS as WORKS_CACHE_MS } from "./server/works-well";
import { PluginList, type DaemonPluginRow } from "./server/plugin-list";
import type { PluginRow } from "./shared/send-to-paseo";
import { PaseoGateway, paseoHome, clientEntry, daemonOptions, daemonPasswords, closeConnections, sessionGuardOwnsInterruption, compactionJustDelivered } from "./server/daemon";
import { mcpSource } from "./server/mcp-source";
import * as agentText from "./shared/agent-text.mjs";
import { excludeStack } from "./server/exclusions";
import { applyDiscovery, mainWorkDue, markMainWork } from "./server/discovery";
import { lifecycleOnly, recoveryBatch } from "./shared/follow-up";
import { Deployments } from "./server/deployments";
import { AgentHooks } from "./server/agent-hooks";
import { CodexHooks } from "./server/codex-hooks";
import { withSessionMcp } from "./server/session-mcp";
import { attachableTools, nativeTools, nativeToolsAvailable, PREFIX, type Invoke, type Live } from "./server/native-tools";
import { openFlags, sessionToolsPath, sessionToolsRecord, sweepSessionFiles } from "./server/session-tools";
import { restartNoticeFor, sessionToolsFor, type SessionToolsRecord } from "./shared/turn-checks.mjs";
import { compact, teach } from "./server/mcp.mjs";
import { listsTasks } from "./shared/task-dup";
import { Wait, waitStatus, type WaitPaseoConfig } from "./server/wait";
import { removeGlobalRegistrations } from "./server/mcp-registrations";
import { TrustBypass } from "./server/trust-bypass";
import { scopes } from "./server/scopes";
import { TASK_LINK_KEY, briefTask, firstPrompt, linkPossible, linkTask, linkedUpdate, openLink, type TaskRef } from "./shared/task-links";
import { resolveTask } from "./shared/task-dup";
import { TaskLinker } from "./server/task-links";
import { TurnEnd, isTurnEndItem, turnEndDelivery, turnEndItemId } from "./server/turn-end";
import { RepliedOpen, stillOpenAfterReply } from "./server/replied-open";
import { ourSendCanceled } from "./shared/status";
import { updateObligation, waiveTask } from "./server/obligations";
import { Inbox, INBOX_WRITE_MS, type GuardPause } from "./server/inbox";
import { BriefTimeline } from "./server/brief-timeline";
import { DailyMessages, DailyMessageStore, DayTimeline, type MessageGround } from "./server/daily-message";
import { ASK_CANDIDATES_MAX, DAY_CARD_KIND, DAY_CARD_VERSION, askReplySchema, chatLabel, daySignal, liveDay, sourceErrorLine, withNeeds } from "./shared/daily-message";
import { sinceBlock } from "./shared/brief-since";
import { zoned } from "./shared/linear-queue";
import { daemonDirectory, guardPath } from "./server/inbox-directory";
import { fileSources } from "./server/inbox-classifier";
import { daemonReopenGap, onBeforeSend, onDaemonReconnect, REOPEN_GAP_MS } from "./server/daemon";
import { MessageQueue, undeliveredEntry } from "./server/message-queue";
import { queueView } from "./shared/queue";
import { copyFile, readFile, rename, stat } from "node:fs/promises";
import { HistoryCache } from "./server/history-cache";
import { Governor } from "./server/governor";
import { ListCache } from "./server/list-cache";
import { scopeWriter, workflowSummary } from "./server/scopes";
import { turnPrint } from "./server/outside-runs/turn-print";
import { maintainTasks, type NudgeReceipt } from "./shared/task-due";
import { PrWorkflowStore } from "./server/pr-workflow";
import { anyNoReview, commandName, handsMergeBack, reviewRules } from "./shared/pr-workflow";
import { applyChange, configReviewRules, emptyPrWorkflowConfig, mergeMethodFor, noReviewRepos } from "./shared/workflows";
import { gitProjectRepo } from "./server/daemon";
import { cacheAge } from "./shared/cache-age";
import { gitlabHosts, glabSetupStatus } from "./server/gitlab-hosts";
import { batchArchive, pruneUnsent } from "./server/batch-archive";
import { statusCheck } from "./server/status-check";
import { NO_USAGE, usageKey, type Usage } from "./shared/usage";
import { isLoaded, activeWindowMs, DEFAULT_ACTIVE_WINDOW_DAYS, markInUse, ownTurn, OWN_USE_CALLS, sentTurn, USE_MARK_MS } from "./server/agent-load";
import { DEFAULT_MAX_AUTO_SENDS } from "./shared/send-decision";
import { ACTIVE_SCOPE_MIGRATION, PRUNE_MIGRATION, turnAutoSendOn, autoSendsByDefault, FOLLOW_EVERY_MIGRATION, followsByDefault, followsEvery, migrateFollowEvery, optedOut } from "./shared/settings";
import { Overseer, OVERSEER_TOOLS, type OverseerPaseo, type OverseerTool, providerModel } from "./server/overseer";
import { OVERSEER_LABEL, isOverseerAgent } from "./shared/overseer";
import { withDaemon } from "./server/daemon";
import { AgentCommands, CommandsStore } from "./server/agent-commands";
import { RenameService, RenameStore, renameDaemon } from "./server/rename";
import { DispatchService, DispatchStore, type ActionChange, type DispatchPaseo, type DispatchProject } from "./server/dispatch";
import { LinearIssues } from "./server/linear-issues";
import { LinearQueue, LinearQueueStore } from "./server/linear-queue";
import { learnedTeams } from "./shared/dispatch";
import { issueWorkspaces, sourceHolder } from "./shared/issue-workspace";
import { currentSummary, usageAllows } from "./shared/about";
import { RpcTiming } from "./server/rpc-timing";
import { hostAtLeast, hostFeature, ROW_BADGES_SINCE, type ServerInfo } from "./server/host-features";
import { WorkspaceStatePublisher } from "./server/workspace-state";
import { workspaceStates as statesOf, WORKSPACE_STATE_KEY } from "./shared/workspace-state";
import { CHANGED_INSTRUCTIONS_HEADER, CODEX_PROMPT_MIN, atLeast, changedInstructions, codexVersion, promptRecordPath, withSystemPrompt, type BridgeTexts, type PromptDeps, type PromptRecord } from "./server/session-prompt";
import { baseProvider, blockedTools, isAcp, openCapabilities, providerKinds, providerNotes, setProviderKinds } from "./shared/provider-support";
import { SessionCapabilities, withoutCapabilities } from "./server/session-capabilities";
import { noteOpen } from "./server/tools-off-open";
import { ToolsOffCards } from "./server/tools-off-cards";
import { TOOLS_OFF_KIND, TOOLS_OFF_VERSION } from "./shared/tools-off";
import { ReportWorkspaces, reportPlace } from "./server/report-send";
type ServerInfoClient = { getLastServerInfoMessage?: () => ServerInfo };
import { inboxAnswer } from "./server/etag";
import { CheckWatches } from "./server/check-watches";
import { ScheduledTasks } from "./server/scheduled-tasks";
import { githubOffChecksAnswer, waitForChecksAnswer } from "./server/wait-for-checks";
import { jobAgentRunner, type JobPaseo } from "./server/job-agent";
import { AiJobs } from "./server/ai-jobs";
import { USAGE_FILE, readUsage } from "./server/usage-record";
import { HOUR_MS } from "./shared/usage-record";
import { runningCost, turnCause, turnRow } from "./server/turn-usage";
import { liveRankSources, Ranker, RANKER_ROLE_DEFAULT, SourceOffError } from "./server/ranker";
import { MorningBrief, MorningBriefStore, mcpproxyChat } from "./server/morning-brief";
import { matchPlan } from "./shared/morning-brief";
import { askSource } from "./server/ask";
import { BriefSources } from "./server/brief-sources";
import { Compass, CompassStore } from "./server/compass";
import { FeatureSwitches } from "./server/features";
import { GITHUB_SOURCE, type SourcesChange } from "./shared/brief-sources";
import { briefReads } from "./shared/source-display";
import { featureOffMessage } from "./shared/features.mjs";
import { heardWords, nobodyNeeds } from "./shared/nobody";
import { COMPASS } from "./shared/compass";
import { liveRun, NoSourceError, sourceDirectory } from "./server/source-tools";
import { AgentReader, SourceToolsStore } from "./server/source-hosts";
import { HttpMcpHost } from "./server/http-mcp";
import { anySourceOn, SourceSetup, SourceSetupStore } from "./server/source-setup";
import { countedAlerts, INVITE_KEY } from "./shared/source-setup";
import { SecretRequests, withSecretWrites } from "./server/secret-requests";
import { SECRET_SOURCE, secretLifetimeOf, secretRequestIdOf } from "./shared/secret-requests";
import { SecretGuard, createSecretStore } from "./server/secret-core/index";
import { AboutService, AboutStore, liveSources, rootHistory, type AboutContext } from "./server/about";
import { LinkedService, LinkedStore, liveLinkedSources, type LinkResult } from "./server/linked";
import { workspaceRefs } from "./shared/linked-extract";
import { knownTeams } from "./shared/linked";
import { readTranscript, transcriptTurn } from "./server/transcript";
import { lineReader } from "./server/agent-tree-lines";
import { OutsideRuns } from "./server/outside-runs";
import { AgentSettingsStore, enabledHarnesses, ProviderCatalog, type CatalogSource } from "./server/agent-settings";
import { labelsFor, providerName, resolveRole, roleSummary, type AgentSettingsView } from "./shared/agent-settings";
import type { LoadSignals } from "./shared/agent-load";
import { OnboardingStore, ReadinessChecks, nativeAgentCount } from "./server/onboarding";
import { type GhResult } from "./shared/onboarding";
import { execFile, spawn } from "node:child_process";
import { compactHeap, watchMemory, writeHeartbeat } from "./server/memory";
import { UpdatesStore } from "./server/updates";
import { Updater } from "./server/updater";
import { RegistryChecker, registryUrl, type RegistrySnapshot } from "./server/update-registry";
import { checkProvenance, tarballChangelog } from "./server/update-provenance";
import { watchdogSource } from "./server/update-watchdog-source";
import { busyAgents, type Busy } from "./shared/update-policy";
import { VersionsStore, demoOverride, describeSelf, readPackage, type SelfInstall } from "./server/release-notes";
import { updatesViewSchema, type UpdatesView } from "./shared/updates";
import { PLUGIN_NAME, releaseNotesViewSchema, type ReleaseNote, type ReleaseNotesView } from "./shared/changelog";
import { BRIEF_KIND, BRIEF_VERSION, cardHoldsRow, prState, prStates, validateNeedsYou, type NeedsYouRecord } from "./shared/brief";
import { POINTER_FOLD_MIGRATION, foldedAsk } from "./shared/needs-block";
import { ARCHIVED_NEEDS_YOU_NOTE, paseoShowsLive } from "./shared/reopen";
import { ImageStore, readAttachmentImage } from "./server/image-store";
import type { ImageRef, ImageUpload } from "./shared/images";
import { imageSupport, trustHarnessImageProviders } from "./server/image-support";
import { TRIAGE_DEFAULTS, triageSettingsOf } from "./shared/issue-triage";
import { forgeOf, gitlabParts, prOfUrl, repoOfKey, prKeyOf, refOf, giteaHosts, isGiteaRepo } from "./shared/forge";

/** Agent calls that only the main agent makes: one of these from a successor means the handover is in use. */
const MAIN_WORK = new Set(["follow.sync", "follow.register-pr", "follow.obligation", "follow.done", "follow.acknowledge", "follow.exclude-stack", "follow.ask-question", "follow.record-answer", "follow.withdraw-question", "follow.needs-you"]);

/** RPCs that may change a setting (invariant 481): the settings sync stamps right after one succeeds. */
const SETTINGS_TOUCH = /^follow\.(set-|save-reviewers$|agent-act$|overseer-act$|run-action$)/;
/** How long the projects' repositories read for settings sync are reused (they change only when a project is added). */
const PROJECT_REPOS_MS = 60_000;

export default function contribute(server: PluginServerContext) {
  // Report an issue's "recent warnings and errors": this worker's own [follow-up] console lines, in memory only.
  const startedAt = Date.now();
  const logRing = new LogRing();
  const restoreConsole = logRing.capture("[follow-up]");
  let toolTransport = "stdio bridge, or no session opened yet";
  const displaySettings = server.registerSettings(displayPreferences);
  const questionSettings = server.registerSettings(questionPreferences);
  // An unreadable setting means the default, which never lets an agent build ahead of the developer.
  const questionMode = async (): Promise<QuestionMode> => { try { const state = await questionSettings.read(); return state.status === "ready" ? state.values.mode : DEFAULT_QUESTION_MODE; } catch { return DEFAULT_QUESTION_MODE; } };
  // 2.0's one-time move from 1.x's data directory; synchronous, before anything below writes to the new one.
  let dataMove: DataMove | null = null;
  try { dataMove = moveData(paseoHome); if (dataMove.status === "moved") console.warn(`[follow-up] moved data from ${dataMove.from} to ${dataMove.to}`); }
  catch (error) { console.error("[follow-up] couldn't move 1.x's data; starting on whatever the new directory holds", error); }
  const directory = dataDirs(paseoHome).directory;
  const timeZonePath = join(directory, "client-time-zone.json");
  let clientTimeZone: string | null = (() => { try { const z = JSON.parse(readFileSync(timeZonePath, "utf8")).timeZone; return isTimeZone(z) ? z : null; } catch { return null; } })();
  // Resolved, as the agent hook names it (its own import.meta.url): the workspace text in the system prompt and the
  // hook's must be the same words, or every session start says it all again under a symlinked Paseo home.
  const bridge = realpathNearest(join(directory, "mcp.mjs"));
  /**
   * Native tools live in this process: a reload or update drops them from every open session (Paseo 0.15.2 re-attaches
   * only when a session reopens, which it does before that agent's next prompt). Each worker gets an instance id and each
   * native session records the instance that attached its tools, so the agent hook can tell an agent mid-turn that its
   * follow_ tools are gone and the bridge still works. Written synchronously, before any session can open.
   */
  const toolsInstance = randomUUID();
  try {
    mkdirSync(join(directory, "hook-state"), { recursive: true, mode: 0o700 });
    writeFileSync(join(directory, `tools-instance.json.${toolsInstance}`), JSON.stringify({ instance: toolsInstance }), { mode: 0o600 });
    renameSync(join(directory, `tools-instance.json.${toolsInstance}`), join(directory, "tools-instance.json"));
  } catch { /* Without it the hook assumes the tools are attached, as before. */ }
  // Invariant 439: the GitHub request counts live beside the rest of the data; agents' gh commands come in from the
  // provider hook's file every 10 minutes (and on each read), so the file stays small.
  void githubUsage().attach(directory).catch(() => undefined);
  // The job register (server/job-runs.ts): each loop reports to it where it already starts, finishes and fails.
  void jobRuns().attach(directory).catch(() => undefined);
  const ghCommandsTimer = setInterval(() => void ingestCommands(join(directory, "hook-state"), githubUsage()).catch(() => 0), 10 * 60_000); ghCommandsTimer.unref?.();
  // Every RPC handler, also callable in-process: native agent tools run the same handlers the stdio bridge reaches.
  const handlers = new Map<string, { input: { parseAsync(value: unknown): Promise<unknown> }; run: (input: any, context: PluginHandlerContext) => unknown }>();
  // Slow RPCs name themselves in the plugin's output, with the event loop's delay (server/rpc-timing.ts).
  const rpcTiming = new RpcTiming(); rpcTiming.start();
  // RPCs only (0.16 overloads `server.handle` for subscriptions too): a subscription goes straight to `server.handle`
  // through `serveFeed`, never into `handlers`, so the in-process path can't call one with an RPC context.
  // Set once the settings sync exists (below); the RPCs that can change a setting call it after they succeed.
  let settingsTouched = () => {};
  const handle = <I extends ZodType, O extends ZodType>(contract: PluginRpcContract<I, O>, handler: (input: zOutput<I>, context: PluginHandlerContext) => unknown) => {
    // Main-agent work by a successor makes its handover stick (see handBackMainAgent): noted after the call succeeds.
    // The main agent's own Follow-up calls count as use (a-working-agent-is-in-use), outside a repair's turn.
    const work = MAIN_WORK.has(contract.name), use = OWN_USE_CALLS.has(contract.name);
    // your-settings-are-the-same-on-every-host (invariant 481): a call that may change a setting stamps it at once.
    const touches = SETTINGS_TOUCH.test(contract.name);
    const run = work || use || touches ? (async (input: { agentId?: string }, context: PluginHandlerContext) => {
      const out = await (handler as (i: unknown, c: PluginHandlerContext) => unknown)(input, context);
      if (touches) settingsTouched();
      if (input?.agentId && work) await noteMainWork(input.agentId).catch(() => undefined);
      if (input?.agentId && use) await noteInUse(input.agentId, { call: true, repairTurn: repairTurns.has(input.agentId) }).catch(() => undefined);
      return out;
    }) as typeof handler : handler;
    // A schema error inside a handler (an internal cap, a stored record that no longer fits) reaches the caller as one
    // plain sentence, its issues logged; never as the validator's JSON (invariant pr-scale-lists-batch-not-throw).
    const plain = async (input: unknown, context: PluginHandlerContext) => { try { return await (run as (i: unknown, c: PluginHandlerContext) => unknown)(input, context); } catch (error) { throw plainError(error); } };
    // Invariant 439: a client RPC is the developer's click, one with an agentId (the stdio bridge) an agent's tool;
    // GitHub's budget serves clicks first, then agents, then Follow-up's own background reads.
    const asked = (input: unknown, context: PluginHandlerContext) => withGithub({ priority: (input as { agentId?: unknown } | null)?.agentId ? "agent" : "click" }, () => plain(input, context));
    handlers.set(contract.name, { input: contract.input, run: plain as never }); server.handle(contract, rpcTiming.timed(contract.name, asked) as never);
  };
  // What each subscription feed is made of may have changed (wired to the feeds below, server/feeds.ts). Cheap: a feed
  // with no subscriber does nothing, and an unchanged value pushes nothing.
  const feeds = { workspaces: () => {}, inbox: () => {}, home: () => {}, readsNow: () => {} };
  const noteMainWork = async (agentId: string) => {
    // A cheap check on the snapshot first: almost every call has no open handover, so nothing is written.
    if (!(await store.snapshot()).workspaces.some(w => mainWorkDue(w, agentId, Date.now()))) return;
    await store.mutate(state => { markMainWork(state, agentId); });
  };
  // a-working-agent-is-in-use: agents whose current turn is Follow-up's (a repair, a recovery or a turn-end check went
  // out to them alone), cleared when the turn ends. Their calls in that turn are Follow-up's, never their own use.
  const repairTurns = new Set<string>();
  const noteInUse = async (agentId: string, opts: { call?: boolean; repairTurn?: boolean } = {}) => {
    const now = Date.now();
    // A cheap check on the snapshot first: a mark is hourly at most, so almost every call writes nothing.
    if (!(await store.snapshot()).workspaces.some(w => w.mainAgentId === agentId && !(w.mainUseAt && now - Date.parse(w.mainUseAt) < USE_MARK_MS))) return;
    await store.mutate(state => { markInUse(state, agentId, now, opts); });
  };
  const store = new Store(directory, 1_000);
  store.normalize = settleTaskAsks;
  const onboarding = new OnboardingStore(directory);
  // PR workflow (Graphite or plain GitHub) per repository; scopes.json carries each agent's so its instructions match.
  const prWorkflow = new PrWorkflowStore(directory);
  let workspaceRepos: Map<string, string> = new Map();
  const workspaceRepo = (w: Workspace): string | null => (w.prs.find(p => p.snapshot?.state === "OPEN") ?? w.prs.at(-1))?.repo ?? workspaceRepos.get(w.id) ?? null;
  /** Every repository a workspace touches: its open PRs' and its checkout's (the agent text's No review is all-or-nothing). */
  const touchedRepos = (w: Workspace): string[] => [...new Set([...w.prs.filter(p => p.snapshot?.state !== "MERGED" && p.snapshot?.state !== "CLOSED").map(p => repoKey(p.repo)), ...(workspaceRepo(w) ? [repoKey(workspaceRepo(w)!)] : [])])];
  const knownRepos = (state: { workspaces: Workspace[] }) => new Set([...state.workspaces.filter(w => w.enable_tracking && !w.archived).flatMap(w => w.prs.map(p => repoKey(p.repo))), ...[...workspaceRepos.values()].map(repoKey)]);
  /** Hand-offs link their task (shared/task-links.ts), as last read; unknown is on (invariant 7). */
  let taskLinksOn = true;
  const writeScopes = scopeWriter(directory, { agent: w => prWorkflow.agentWorkflow(workspaceRepo(w), touchedRepos(w)), summary: state => workflowSummary([...knownRepos(state)].map(r => prWorkflow.agentMode(r))), runFile: w => gateway.outsideRuns?.file(w.id) ?? null, taskLinks: () => taskLinksOn });
  // Every write: scopes for the hooks, then any open brief whose questions are now all settled resolves (every answer
  // path writes here, so one check covers them all; tests/stale-brief.test.ts).
  // Not awaited: onChanged runs inside the store's write queue, and resolving a brief can write the store again
  // (settled), which would wait on this very queue forever (harness 2026-11-11: follow.answer-question timed out).
  // Invariant 280: the developer's free text left a card's questions open; the note for the turn-end check (server/replied-open.ts).
  const repliedOpen = new RepliedOpen(directory);
  store.onChanged = async state => { mergeAsked(lastAskedFromHistory(state)); await writeScopes(state); void inbox.questionsChanged(state.workspaces).catch(() => undefined); void repliedOpen.prune(state.workspaces).catch(() => undefined); feeds.workspaces(); };
  const agentHooks = new AgentHooks(directory, clientEntry());
  // Whether Codex runs Follow-up's hooks (it skips one the developer hasn't reviewed in its /hooks): asked when a Codex
  // agent's turn starts, never at start-up (a-hook-codex-doesnt-run-falls-back).
  const codexHooks = new CodexHooks({ script: join(directory, "agent-hook.mjs") });
  /** How long a Codex session's open waits for Codex to say whether it runs Follow-up's hooks. */
  const CODEX_OPEN_WAIT_MS = 5_000;
  // The Codex home Codex agents use: the CODEX_HOME in Paseo's provider settings for Codex, else the worker's own.
  let codexHomeNow = codexHooks.codexHome;
  /** The HOME Codex agents get, which the hook command's `$HOME` expands to (undefined: the worker's own). */
  let codexUserHome: string | undefined;
  const codexHomeFor = async () => {
    const config = await paseoConfig() as { agents?: { providers?: Record<string, { env?: Record<string, string> } | null> } } | null;
    codexUserHome = config?.agents?.providers?.codex?.env?.HOME || undefined;
    return codexHomeNow = config?.agents?.providers?.codex?.env?.CODEX_HOME || codexHooks.codexHome;
  };
  const historyCache = HistoryCache.at(directory);
  const gateway = new PaseoGateway(undefined, undefined, undefined, historyCache);
  /** The daemon as the inbox sees it; its turnItems is the one timeline read per turn end (engine and inbox). */
  const turnTimeline = new TurnTimeline();
  gateway.turnTimeline = turnTimeline;
  const inboxDirectory = daemonDirectory(gateway.directory, undefined, turnTimeline);
  // a-hand-off-carries-its-task (server/task-links.ts): created agents wait for their first turn; it links the task named.
  let linkApi: PluginHandlerContext["paseo"] | null = null;
  const taskLinks = new TaskLinker({
    enabled: () => gate("task-links:link"),
    state: () => store.snapshot(),
    tail: (id, limit) => inboxDirectory.tail(id, limit),
    workspaceOf: id => gateway.directory.cached(id)?.workspaceId ?? null,
    link: (ref, agent) => store.mutateWorkspace(ref.workspaceId, w => linkTask(w, ref.taskId, agent, new Date().toISOString())),
    tag: async (id, ref) => { await linkApi?.agents.ref(id).setMetadata({ [TASK_LINK_KEY]: { workspaceId: ref.workspaceId, taskId: ref.taskId } }); },
    now: () => Date.now(),
  });
  // Settings -> Agents: which agent each special role uses, in agents.json (defaults when absent).
  const agentSettings = new AgentSettingsStore(directory);
  // Outside runs (docs/outside-runs.md): another plugin's run per workspace, read on the engine's own tick, behind the
  // one switch Settings -> Agents -> "Show Progress runs" (agents.json enable_outside_runs; absent means on).
  // Paseo's plugin list: one cached read every reader shares (idle-daemon-reads-are-shared, server/plugin-list.ts).
  const pluginList = new PluginList<DaemonPluginRow>(() => withDaemon(async c => c.listPlugins ? await c.listPlugins() as DaemonPluginRow[] : null));
  const outsideRuns = new OutsideRuns();
  gateway.outsideRuns = outsideRuns;
  // A run file path that appears, moves or goes isn't store state: rewrite scopes.json for it (coalesced per tick), so
  // the hook knows where a run would start before one exists (a-bookkeeping-turn-asks-nothing).
  let scopesSoon: ReturnType<typeof setTimeout> | null = null;
  outsideRuns.onFileChanged = () => { scopesSoon ??= setTimeout(() => { scopesSoon = null; void store.snapshot().then(writeScopes).catch(() => undefined); }, 50); };
  // Whether the owner is installed and enabled (Paseo's plugin list, at most once a minute on the tick): its own pill
  // decides what Follow-up's pill leaves out, and an uninstalled owner's runs show nowhere.
  outsideRuns.listPlugins = () => pluginList.read();
  gateway.recoveryRole = () => agentSettings.role("recovery");
  // The main agent's own background job holds its repairs only while Wait for background jobs is on (Q96 = A).
  gateway.waitForJobs = () => gate("wait:run");
  const graphite = new Graphite();
  const github = new Github(undefined, graphite, new Deployments(undefined, undefined, undefined, undefined, repo => prWorkflow.current().repos[repoKey(repo)]?.deploy));
  github.workflow = repo => prWorkflow.workflow(repo);
  // The developer's merge queue setting per repository (invariant 829); Settings and set_pr_workflow write it.
  github.queueSetting = repo => prWorkflow.queueSetting(repo);
  workspaceRepos = gateway.workspaceRepos;
  prWorkflow.paths = async () => {
    const paths = new Map<string, string[]>();
    const add = (repo: string, path: string) => { const key = repoKey(repo); paths.set(key, [...(paths.get(key) ?? []), path]); };
    const state = await store.snapshot();
    for (const p of await gateway.directory.projects(60_000)) { const repo = await gitProjectRepo({ kind: p.projectKind, key: p.projectKey, path: p.projectRootPath }); if (repo && p.projectRootPath) add(repo, p.projectRootPath); }
    // Fallback: where tracked workspaces' agents work on that repository's PRs.
    for (const w of state.workspaces) for (const repo of new Set([...w.prs.map(p => p.repo), ...(workspaceRepos.get(w.id) ? [workspaceRepos.get(w.id)!] : [])])) for (const cwd of gateway.workspaceCwds.get(w.id) ?? []) add(repo, cwd);
    return paths;
  };
  prWorkflow.logins = () => githubApi().accounts();
  prWorkflow.onChanged = () => { void store.snapshot().then(state => store.onChanged(state)).catch(() => undefined); };
  const browser = new BrowserBridge();
  const reviewerStore = new ReviewerConfigStore(directory);
  const contextRequests = new ContextRequests(directory);
  contextRequests.onChange = () => feeds.home();
  // an-ack-never-waits-on-the-disk (server/write-behind.ts): these files save behind the reply; one still failing after
  // SURFACE_AFTER attempts shows as the worker's error line until it lands.
  const writeHealth = new WriteHealth();
  const reviewerSuggestions = new ReviewerSuggestions();
  const actions = new PrActions(store, github, graphite, browser);
  actions.savedMethod = repo => mergeMethodFor(prWorkflow.current(), repo);
  const engine = new Engine(store, github, gateway);
  // Wait for checks (docs/wait-for-checks.md): judged after each engine pass from the reads it made; a verdict is one
  // queued message. The agent is read from the directory's list (no load), live only when the list lacks it.
  const checkWatches = new CheckWatches(directory, {
    snapshot: () => store.snapshot(),
    quietSince: key => github.quietSince(key),
    agent: async id => {
      const a = gateway.directory.cached(id) ?? (await gateway.directory.read({ fresh: "agents" })).agents.find(r => r.agent.id === id)?.agent;
      return a ? { status: a.status, archived: !!a.archivedAt, workspaceId: a.workspaceId ?? null } : null;
    },
  });
  engine.checkWatches = checkWatches;
  // Scheduled tasks (a-scheduled-task-arrives-once-at-its-time): a task's time trigger goes out once, at its time,
  // Auto-send or not; the agent is read the same way as for a checks verdict (no load).
  const scheduledTasks = new ScheduledTasks({
    snapshot: () => store.snapshot(),
    mutateWorkspace: (id, work) => store.mutateWorkspace(id, work),
    agent: async id => {
      const a = gateway.directory.cached(id) ?? (await gateway.directory.read({ fresh: "agents" })).agents.find(r => r.agent.id === id)?.agent;
      return a ? { status: a.status, archived: !!a.archivedAt, workspaceId: a.workspaceId ?? null } : null;
    },
  });
  // The job register (Follow-up activity) times each pass of the scheduled tasks; the engine calls it after every tick.
  engine.scheduledTasks = { evaluate: ids => jobRuns().track("scheduled-tasks", () => scheduledTasks.evaluate(ids), () => Date.now() + TICK_MS) };
  engine.wording = { reviewFix: repo => commandName(prWorkflow.reviewFix(repo)), reviewComments: repo => prWorkflow.reviewComments(repo) };
  actions.settleTasks = w => engine.settleTasks(w);
  const governor = new Governor();
  const linkedStore = new LinkedStore(directory);
  const cards = new Cards(new CardsStore(directory), directory);
  const linked = new LinkedService({ store: linkedStore, sources: liveLinkedSources(), roomForBackground: async () => governor.allowsBackground(),
    workspaces: async () => (await store.snapshot()).workspaces,
    titlesChanged: async (titles: TitleIndex) => {
      for (const w of (await store.snapshot()).workspaces) {
        if (!w.enable_tracking) continue;
        if (workspaceNeedsTitles(w, titles)) await store.mutateWorkspace(w.id, current => { fillWorkspaceTitles(current, titles); });
      }
    },
  });
  const transcriptTitles = new TranscriptTitleLookup({ store: new TranscriptTitleStore(directory), paths: (workspaces, priority) => trackedTitleTranscripts(paseoHome, workspaces, undefined, priority) });
  // Extraction rides discovery's own timeline batch (loaded agents only): no extra reads (shared/linked-extract.ts).
  gateway.linkRefs = batch => void linked.note(batch).catch(() => undefined);
  const listCache = new ListCache();
  engine.paused = () => !governor.allowsBackground();
  // PR statistics (docs/pr-stats.md): every request through the stats gate, which reads and feeds the PR poller's budget.
  const prStats = new PrStats({ directory, api: withGiteaStats(githubApi()), githubOff: () => github.off(), onRun: r => r.ok ? jobRuns().ok("pr-stats") : jobRuns().fail("pr-stats", r.error), clientTimeZone: () => clientTimeZone, graphite: repo => prWorkflow.cachedWorkflow(repo) === "graphite",
    gate: { budget: owner => github.budget(owner), noteRateLimit: (owner, rate) => github.noteRateLimit(owner, rate), noteLimited: (owner, at) => github.noteLimited(owner, at), allowsBackground: () => governor.allowsBackground() } });
  engine.autoSendsHeld = () => onboarding.holdsAutoSends();
  const archive = batchArchive(directory);
  engine.archive = archive;
  engine.statusCheck = statusCheck(join(directory, "status-diagnostics.jsonl"));
  const usage = new UsageReader(paseoHome);
  // Unknown is not off: an unreadable document keeps the inbox on with its defaults.
  const inboxSettings = async () => { try { const state = await displaySettings.read(); if (state.status === "ready") return state.values; } catch {} return displayPreferences.schema.parse({}); };
  /** Display `enable_summaries` (off-means-fully-off): false only on an explicit off. */
  // The big features' switches (shared/features.mjs, invariant 242): every gate below asks `gate("<feature>:<what>")`.
  const features = new FeatureSwitches({
    display: async () => await inboxSettings() as Record<string, unknown>,
    agents: async () => (await agentSettings.load()).file as unknown as Record<string, unknown>,
    install: () => onboarding.init().then(f => f.install, () => null),
    writeDisplay: async (field, value) => { const now = await displayBridge.read(); await displayBridge.write(now.revision, { ...now.values, [field]: value }); },
    writeAgents: async (field, value) => { if (field === "enable_wait") await agentSettings.setWait(value); else if (field === "enable_outside_runs") await agentSettings.setOutsideRuns(value); else if (field === "enable_coordination_tips") await agentSettings.setCoordinationTips(value); else if (field === "enable_task_links") await agentSettings.setTaskLinks(value); else throw new Error(`No agents.json switch ${field}.`); },
  });
  const gate = (id: string) => features.gate(id).catch(() => true);
  // Progress runs: the engine's reader keeps its own copy of the switch, set here and on every set-feature.
  void gate("progress:read").then(v => { outsideRuns.enabled = v; });
  // a-hand-off-carries-its-task: the hook's open task ids in scopes.json follow the switch (rewritten when it moves).
  void gate("task-links:line").then(v => { taskLinksOn = v; });
  const summariesOn = () => gate("summaries:run");
  // The brief's timeline rows need a plugin session; the handler contexts carry one. Rows wait until one is seen.
  type PaseoApi = PluginHandlerContext["paseo"];
  let api: PaseoApi | null = null;
  const briefTimeline = new BriefTimeline({
    loaded: id => isLoaded(gateway.directory.cached(id))
      ? withDaemon(async client => (await client.fetchAgent(id))?.agent ?? null)
      : Promise.resolve(null),
    current: id => inbox.brief(id),
    sealed: (id, briefId) => inbox.sealed(id, briefId),
    // The Assistant's chat is questions and answers: a finish that asks nothing draws no card there (docs/assistant-cards.md).
    quiet: async id => !!overseer && (await overseer.state()).agentId === id,
    append: async (agentId, brief) => {
      if (!api) throw new Error("The plugin session isn't ready");
      await api.agents.ref(agentId).timeline.append({ type: "plugin", id: brief.id, kind: BRIEF_KIND, version: BRIEF_VERSION, data: brief });
    },
    enabled: async () => (await inboxSettings()).enable_chat_cards !== false,
  });
  // Discovery already reads agent metadata. Its updates are the retry signal, including idle agents reloaded
  // without a turn. No per-agent observer, poll or timeline read is added.
  // The day's chat card in the Overseer's chat (server/daily-message.ts DayTimeline): the same rule, its own pending card.
  const dailyMessageStore = new DailyMessageStore(directory);
  // one-assistant-on-one-host (invariant 478, server/fleet.ts): what the app told this worker about the fleet. Never
  // told (one host, an older app), this worker runs everything; told another host has the Assistant, it skips the
  // one-host jobs below (the Assistant, the morning round, the daily message, the ranker, PR statistics, the PR warm).
  const fleet = new FleetStore({ directory });
  const oneHost = () => fleet.runsHere();
  let dailyMessages: DailyMessages | null = null;
  const dayTimeline = new DayTimeline({
    overseer: async () => (await overseer?.state())?.agentId ?? null,
    loaded: id => isLoaded(gateway.directory.cached(id))
      ? withDaemon(async client => (await client.fetchAgent(id))?.agent ?? null)
      : Promise.resolve(null),
    append: async (agentId, card) => {
      if (!api) throw new Error("The plugin session isn't ready");
      await api.agents.ref(agentId).timeline.append({ type: "plugin", id: `day:${card.day}`, kind: DAY_CARD_KIND, version: DAY_CARD_VERSION, data: card });
    },
    today: async () => zoned(Date.now(), (await briefClock()).timeZone).day,
    enabled: async () => (await inboxSettings()).enable_chat_cards !== false,
  });
  // The card in an agent's chat the first time its session opens without Follow-up's tools (tools-off-shows-where-you-look).
  const toolsOffCards = new ToolsOffCards(join(directory, "tools-off-cards.json"), {
    loaded: id => isLoaded(gateway.directory.cached(id))
      ? withDaemon(async client => (await client.fetchAgent(id))?.agent ?? null)
      : Promise.resolve(null),
    append: async (agentId, card) => {
      if (!api) throw new Error("The plugin session isn't ready");
      await api.agents.ref(agentId).timeline.append({ type: "plugin", id: `tools-off:${agentId}`, kind: TOOLS_OFF_KIND, version: TOOLS_OFF_VERSION, data: card });
    },
    enabled: async () => (await inboxSettings()).enable_chat_cards !== false,
  });
  gateway.directory.onAgentsChanged = () => { void briefTimeline.changed(); void dayTimeline.changed(); void toolsOffCards.changed(); };
  // heartbeat.json's `directory`: whether a re-read is owed, written when it flips (the-idle-window-starts-with-a-clean-directory).
  gateway.directory.onPending = pending => { void writeHeartbeat(join(directory, "heartbeat.json"), { directory: { pending, at: Date.now() } }).catch(() => undefined); };
  let catalogKicked = false;
  const seen = (paseo: PaseoApi) => {
    api = paseo;
    // The first Paseo handle: read the provider catalog once in the background, so a helper left on its default runs
    // on a provider Paseo has from its first job (runnableRole), without any RPC waiting on it.
    if (!catalogKicked) { catalogKicked = true; queueMicrotask(() => void providerCatalog.read().catch(() => undefined)); }
    void briefTimeline.changed(); void dayTimeline.changed(); void toolsOffCards.changed();
  };
  const needsYouPath = (agentId: string) => join(directory, "hook-state", `needs-you-${agentId}.json`);
  const trackedMain = async (agentId: string) => (await store.snapshot()).workspaces.find(w => w.enable_tracking && !w.archived && w.mainAgentId === agentId) ?? null;
  let overseer: Overseer | null = null;
  let ranker: Ranker | null = null;
  let linearQueue: LinearQueue | null = null;
  let morningBrief: MorningBrief | null = null;
  let briefSources: BriefSources | null = null;
  let sourceSetup: SourceSetup | null = null;
  let compass: Compass | null = null;
  // Whether an app client is open (set once the home feed exists), and when a 0.15 client last polled priorities.
  let appOpen: () => boolean = () => false;
  let polledAt = 0;
  // Who sent a message (server/inbox-classifier.ts): the inbox and the Overseer's new-workspace gate read one ledger.
  const senderSources = fileSources(paseoHome, async () => (await inbox.store.snapshot()).ledger);
  // The main agent's load (docs/coordination.md section 3): fed by the inbox's turn-start classification, read on demand.
  const turnLoad = new TurnLoad();
  const inbox: Inbox = new Inbox(directory, {
    writeMs: INBOX_WRITE_MS,
    load: turnLoad, loadThreshold: () => agentSettings.agentMessagesPerHour(),
    enabled: inboxSettings,
    overseer: async () => (await overseer?.state())?.agentId ?? null,
    // Declared further down (it needs the write-health and plugin caller): read only once requests run.
    alerted: () => alerts.agents(),
    briefs: {
      sink: (agentId, brief) => briefTimeline.sink(agentId, brief),
      async call(agentId) {
        if (!/^[\w-]+$/.test(agentId)) return null;
        try { return JSON.parse(await readFile(needsYouPath(agentId), "utf8")) as NeedsYouRecord; } catch { return null; }
      },
      async pr(agentId, event) {
        const w = (await store.snapshot()).workspaces.find(w => w.enable_tracking && !w.archived && (w.mainAgentId === agentId || w.prs.some(p => p.registeredAgentId === agentId)));
        return prState(w, agentId, event ?? null);
      },
      async prs(agentId) {
        return prStates((await store.snapshot()).workspaces.find(w => w.enable_tracking && !w.archived && (w.mainAgentId === agentId || w.prs.some(p => p.registeredAgentId === agentId))));
      },
      async workspaceId(agentId) { return (await trackedMain(agentId))?.id ?? null; },
      // Invariant 905: a turn that asked questions and ended without needs_you has them as its ask.
      async turnQuestions(agentId, since, until, turnId) {
        const w = await trackedMain(agentId);
        return w ? turnQuestionsRecord(w, agentId, since, until, Date.now(), turnId) : null;
      },
      // Decisions stored as questions follow the brief: a picked option is the developer's answer; a brief the agent
      // moved past closes its still-open questions so the panel doesn't keep stale ones.
      async sentByDeveloper(agentId, text) {
        const w = agentTrackedWorkspace(await store.snapshot(), agentId);
        if (w && anyAnsweredInChat(w.questions, [text])) await settleFromChat(store, w.id, agentId, [text]);
      },
      // invariant 300: what the worker's whole store says of a brief's linked questions, so a pick a stale screen
      // shows for one already answered or removed is refused, whatever the screen's bounded history held.
      async settledQuestions(workspaceId, ids) {
        const w = (await store.snapshot()).workspaces.find(x => x.id === workspaceId);
        return new Map((w?.questions ?? []).filter(q => ids.includes(q.id) && (q.answer || q.closed)).map(q => [q.id, q.answer ? "answered" as const : q.closed!.dismissed ? "removed" as const : "closed" as const]));
      },
      async replied(agentId, ids) {
        await repliedOpen.note(agentId, ids, (await trackedMain(agentId))?.questions ?? []);
      },
      async settled(agentId, brief) {
        if (brief.state !== "answered" && brief.state !== "superseded") return;
        const latest = await readFile(needsYouPath(agentId), "utf8").then(t => JSON.parse(t) as NeedsYouRecord).catch(() => null);
        await store.mutate(state => {
          const w = state.workspaces.find(w => w.enable_tracking && w.mainAgentId === agentId);
          if (!w) return;
          const at = brief.outcomeAt ?? new Date().toISOString();
          // A question this agent still points at (its newest needs_you), or one it asked with ask_question, outlives
          // an old brief: only the brief's own decisions close with it.
          const current = new Set(latest?.questionIds ?? []);
          for (const d of brief.decisions) {
            const q = w.questions.find(q => q.id === d.id && brief.questionIds.includes(q.id));
            if (!q || q.answer || q.closed) continue;
            if (brief.state === "superseded" && (current.has(q.id) || q.via === "ask")) continue;
            // The card's answer is the developer's only when they clicked it; an agent's brief_action stays the agent's.
            const agentBy = brief.answeredBy?.startsWith("agent:") ? brief.answeredBy.slice("agent:".length) : null;
            if (brief.state === "answered" && d.chosen) q.answer = { choice: d.chosen, ...(d.words ? { words: d.words } : {}), at, ...(agentBy ? { by: "agent" as const, agentId: agentBy } : { by: "developer" as const }), delivery: { state: "sent", to: agentId, messageId: null, at, reason: null } };
            else if (brief.state === "superseded") q.closed = { at, reason: "The agent kept going past this brief.", by: null };
          }
        });
      },
    },
    directory: inboxDirectory,
    sources: senderSources,
    // Invariant 494: a quota stop's reset time, and whether Session Guard protects the agent (the row's hint line).
    usage: () => usage.read(),
    quotaHint: async agentId => quotaHintOf(await callPlugin("smart-session", "smart-session.guard.agent", { agentId })),
    guard: async () => {
      try { const state = JSON.parse(await readFile(guardPath(paseoHome), "utf8")); return state?.version === 1 && Array.isArray(state.pauses) ? state.pauses as GuardPause[] : null; }
      catch { return null; }
    },
  });
  onBeforeSend((agentId, messageId, by) => inbox.noteDelivery(agentId, messageId, by === "developer" || by?.startsWith("agent:") ? by as "developer" | `agent:${string}` : undefined));
  // a-message-is-saved-before-sent-and-arrives-once: every message to an agent goes through one queue (queue.json).
  // Pasted images (every-agent-field-takes-images): files under images/, refs on the queue item and the dispatch record.
  const imageStore = new ImageStore(directory);
  trustHarnessImageProviders(directory);
  // Other plugins' asks (follow.attention-set, server/alerts.ts): the button calls the owning plugin through the
  // kit's callPlugin on the shared daemon connection (a-worker-builds-one-daemon-client).
  const callPlugin = pluginCaller((plugin, method, input) => withDaemon(client => (client as unknown as { invokePluginRpc: (p: string, m: string, i: unknown) => Promise<unknown> }).invokePluginRpc(plugin, method, input)), { absentTtlMs: 0 });
  // Secret requests (server/secret-requests.ts, invariant 930): the kit's store at <paseo home>/secrets, the same
  // root and layout as Attach Secrets, and one guard per root (whichever plugin holds the lease serves it).
  const secretStore = createSecretStore({ root: join(paseoHome, "secrets") });
  const secretGuard = new SecretGuard({ pluginId: "follow-up", store: secretStore, paseoHome, log: m => console.warn(`[follow-up] secrets ${m}`) });
  const secretRequests = new SecretRequests({
    directory, store: secretStore, guard: secretGuard,
    lifetime: async () => { try { const s = await questionSettings.read(); return secretLifetimeOf(s.status === "ready" ? (s.values as { secret_lifetime?: unknown }).secret_lifetime : undefined); } catch { return secretLifetimeOf(undefined); } },
    tell: (agentId, text) => enqueueMessage(agentId, text, randomUUID()),
    changed: () => void publishSecretRows(),
    host: () => fleet.record()?.hosts.find(h => h.id === fleet.record()?.here)?.label ?? hostname(),
  });
  // Follow-up's own rows ride the alerts it holds for other plugins, under the source "follow-up", which no other
  // plugin may send (follow.attention-set refuses it). Sent again well inside the longest row lifetime.
  const publishSecretRows = async () => {
    try { await alerts.set({ source: SECRET_SOURCE, ttlMs: ALERT_TTL.max, items: await secretRequests.rows() }); }
    catch (error) { console.warn(`[follow-up] secret rows: ${error instanceof Error ? error.message : error}`); }
  };
  // Housekeeping (every 10 minutes, and when a workspace is archived): requests of archived workspaces close and their
  // files go, expired files go, the rows are sent again well inside their lifetime and the guard's lease is renewed.
  const tidySecrets = async (archived?: string) => {
    const { workspaces } = await store.snapshot();
    const live = new Set(workspaces.filter(w => !w.archived && w.id !== archived).map(w => w.id));
    await secretRequests.sweep(id => live.has(id)).catch(error => console.warn(`[follow-up] secrets sweep: ${error instanceof Error ? error.message : error}`));
    await publishSecretRows();
  };
  let secretTimer: NodeJS.Timeout | null = null;
  // The row's press for a secret calls Follow-up itself: handled in the worker, never through the daemon, so no other
  // plugin or agent can reach the write (server/secret-requests.ts withSecretWrites).
  const callAlertPlugin = withSecretWrites(callPlugin, secretRequests);
  const alerts = new Alerts(directory, store, callAlertPlugin, Date.now, writeHealth);
  const queue = new MessageQueue(directory, { deliverTo: (target, text, messageId, by, images) => gateway.deliverTo(target, text, messageId, by, images), arrived: (agentId, messageId, since, marker) => gateway.arrivedMessage(agentId, messageId, since, marker), probe: () => gateway.probe() }, { health: writeHealth, images: imageStore });
  engine.attachQueue(queue);
  // A message the agent asked for or another agent sent is its own use; a repair, a recovery or a turn-end check
  // alone marks Follow-up's turn (sentTurn). A delivery confirmed late never clears a turn that runs now.
  queue.onSent = (items, to, recovered) => {
    if (!to) return;
    const turn = sentTurn(items, { recovered, running: runningTurns.has(to) });
    if (turn === "own") { if (!recovered) repairTurns.delete(to); void noteInUse(to).catch(() => undefined); }
    else if (turn) repairTurns.add(to);
  };
  checkWatches.attachQueue(queue);
  scheduledTasks.attachQueue(queue);
  inbox.attachQueue(queue);
  // Overseer forwards and reports handed to an agent: no record of their own, so the queue item is their status
  // (follow_queue_list). Archived agents cancel, with the reason on the item.
  queue.register("message", {
    async resolve(item) {
      const rows = await gateway.directory.read().catch(() => null);
      if (!rows) return { defer: "Paseo unreachable" };
      const agent = rows.agents.find(r => r.agent.id === item.ref.agentId)?.agent;
      if (!agent || agent.archivedAt) return { cancel: "The agent was archived, so the message wasn't sent." };
      // Invariant 247: a turn-end check never interrupts a running turn, and one a newer turn followed is dropped.
      if (isTurnEndItem(item.id)) {
        const startedAt = turnStartedAt.get(item.ref.agentId!);
        const held = turnEndDelivery({ turnId: item.ref.turnId ?? null, latestTurn: startedTurns.get(item.ref.agentId!) ?? null, running: runningTurns.has(item.ref.agentId!) || agent.status === "running", startedSince: startedAt !== undefined && startedAt > Date.parse(item.createdAt) });
        if (held) return held;
      }
      return { target: { workspaceId: null, recipients: [item.ref.agentId!] } };
    },
    // No card of its own: one that didn't go out (Failed, or Queued past MESSAGE_STUCK_MS) shows in its workspace's
    // Needs you with Retry and Cancel, and leaves it once sent or cancelled.
    async project(item) {
      // A More context ask rides the queue under its request id: the send's settle is its delivery, a send that can't
      // happen fails it (context-never-blocks-the-deck: the card comes back either way).
      if (item.messageId?.startsWith("ctx-")) {
        if (item.state === "sent") await contextRequests.delivered(item.messageId, item.settledAt ?? new Date().toISOString());
        else if (item.state === "cancelled" || item.state === "failed" && item.gone) await contextRequests.fail(item.messageId, item.reason ?? "The ask couldn't reach the agent.");
      }
      const w = (await store.snapshot()).workspaces.find(w => w.id === item.key && w.enable_tracking && !w.archived);
      if (!w) return;
      const has = w.undelivered?.find(m => m.id === item.id);
      const entry = undeliveredEntry(item, Date.now(), gateway.directory.cached(item.ref.agentId!)?.title ?? null, has?.since ?? null, queue.scale);
      if (!entry && !has || entry && has && JSON.stringify(entry) === JSON.stringify(has)) return;
      await store.mutateWorkspace(w.id, x => {
        const rest = (x.undelivered ?? []).filter(m => m.id !== item.id);
        x.undelivered = entry ? [...rest, entry].slice(-20) : rest;
      });
    },
  });
  const enqueueMessage = (agentId: string, text: string, messageId: string, by?: string, images: ImageRef[] = []) => {
    const key = gateway.directory.cached(agentId)?.workspaceId ?? `agent:${agentId}`;
    queue.enqueue({ id: `message:${agentId}:${messageId}`, kind: "message", key, ref: { agentId }, messageId, text, ...(by ? { by } : {}), ...(images.length ? { images } : {}), priority: "now", state: "queued" });
  };
  onDaemonReconnect(() => queue.reconnected());
  // One connection try per probe while Paseo is down, on the queue's (harness-scaled) clock.
  daemonReopenGap(REOPEN_GAP_MS * queue.scale);
  // Turn-end checks for a provider without Follow-up's hook (server/turn-end.ts): the hook's checks, as one queued message.
  /**
   * The outside run's line for a provider without the hook (docs/outside-runs.md#what-agents-hear), when it changed
   * since the agent last got it: in its next Follow-up tool result or its turn-end message, whichever comes first. The
   * record is the hook's (hook-state/run-line-<agent>.json), so it is said once whichever path says it.
   */
  async function runLineFor(agentId: string, say: boolean): Promise<string | null> {
    if (!/^[\w-]+$/.test(agentId)) return null;
    const w = agentTrackedWorkspace(await store.snapshot(), agentId);
    const entry = w ? scopes({ workspaces: [w] } as unknown as Parameters<typeof scopes>[0], undefined, Date.now(), x => outsideRuns.file(x.id))[agentId] : undefined;
    const path = join(directory, "hook-state", `run-line-${agentId}.json`);
    const said = await readFile(path, "utf8").then(t => JSON.parse(t) as { line?: string }, () => null);
    const change = agentText.runLineChange(entry?.run, said);
    if (say && (change.record?.line ?? null) !== (said?.line ?? null)) await writeFile(path, JSON.stringify(change.record ?? {}), { mode: 0o600 }).catch(() => undefined);
    return change.text ? agentText.named(change.text, true) : null;
  }
  const turnEnd = new TurnEnd({
    input: async (agentId, _provider, items, startedAt) => {
      const w = agentTrackedWorkspace(await store.snapshot(), agentId);
      if (!w) return null;
      // Only this workspace's scopes (a-nudge-costs-its-workspace), never the whole state's.
      const entry = scopes({ workspaces: [w] } as unknown as Parameters<typeof scopes>[0], undefined, Date.now(), x => outsideRuns.file(x.id))[agentId] ?? null;
      const json = (name: string) => readFile(join(directory, "hook-state", name), "utf8").then(t => JSON.parse(t) as Record<string, unknown>, () => null);
      const synced = await json(`sync-${agentId}.json`);
      const called = await json(`needs-you-${agentId}.json`) as NeedsYouRecord | null;
      const receipt = /^[\w-]+$/.test(w.id) ? await json(`task-nudges-${w.id}.json`) : null;
      const settings = await inboxSettings();
      return {
        entry, receipt: (receipt ?? {}) as never,
        // Invariant 921: only what this session can call now (its record at open, for the role it has now).
        tools: sessionToolsFor(/^[\w-]+$/.test(agentId) ? await json(`tools-${agentId}.json`) : null, entry?.role ?? null),
        syncedAt: synced && synced.workspaceId === w.id && typeof synced.at === "number" ? synced.at : null,
        needsYouAt: typeof called?.at === "number" ? called.at : null,
        nudge: settings.enable_inbox === true && settings.enable_brief_nudge === true && !inbox.pendingPermissions().includes(agentId),
        stillOpen: w.mainAgentId === agentId ? stillOpenAfterReply(repliedOpen.get(agentId), startedAt, w.questions, items, cardHoldsRow(await inbox.brief(agentId))) : [],
      };
    },
    saveReceipt: async (workspaceId, receipt) => { if (/^[\w-]+$/.test(workspaceId)) await writeFile(join(directory, "hook-state", `task-nudges-${workspaceId}.json`), JSON.stringify(receipt), { mode: 0o600 }); },
    send: async (agentId, workspaceId, text, turnId) => {
      const messageId = randomUUID();
      queue.enqueue({ id: turnEndItemId(agentId, turnId, messageId), kind: "message", key: workspaceId, ref: { agentId, ...(turnId ? { turnId } : {}) }, messageId, text, priority: "now", state: "queued" });
    },
    print: async agentId => {
      const w = agentTrackedWorkspace(await store.snapshot(), agentId);
      // Also before a run starts (the file's would-be path), so the turn that starts it is told apart.
      const file = w ? outsideRuns.file(w.id) : null;
      return file ? turnPrint(file, gateway.workspaceCwds.get(w!.id)?.[0] ?? null) : null;
    },
    runLine: (agentId, say) => runLineFor(agentId, say),
    hooksRun: provider => baseProvider(provider) === "codex" ? codexHooks.hooksRun(codexHomeNow) : null,
  });
  /**
   * Stores a field's pasted images, runs the action with their refs, and removes any the action didn't queue (a
   * repeated answer, an ask already open, a refusal): only a queue item keeps an image file.
   */
  const withImages = async <T>(uploads: ImageUpload[] | undefined, run: (refs: ImageRef[]) => Promise<T>): Promise<T> => {
    const refs = await imageStore.save(uploads);
    const unqueued = () => { const live = new Set(queue.imageIds()); return refs.filter(r => !live.has(r.id)); };
    try { const out = await run(refs); if (refs.length) await imageStore.remove(unqueued()); return out; }
    catch (error) { await imageStore.remove(unqueued()); throw error; }
  };
  /**
   * What the bridge and the Stop hook read: is the inbox on, may agents be nudged, who has a prompt showing, and the
   * switches that take a feature from agents (shared/agent-text.mjs featuresOff: enable_cards, enable_chat_questions, enable_summaries).
   */
  const writeBriefState = async () => {
    const values = await inboxSettings();
    const path = join(directory, "brief.json");
    await writeFileAtomic(path, JSON.stringify({ enable_inbox: values.enable_inbox, enable_brief_nudge: values.enable_brief_nudge, enable_cards: values.enable_cards, enable_chat_questions: values.enable_chat_questions, enable_prs: values.enable_prs, enable_issues: values.enable_issues, enable_summaries: values.enable_summaries, enable_dispatch: values.enable_dispatch, enable_compass: values.enable_compass, pending: inbox.pendingPermissions(), at: Date.now() }));
  };
  let inboxError: string | null = null;
  let inboxTimer: ReturnType<typeof setTimeout> | null = null;
  const inboxLoop = async () => {
    await ready;
    if (stopped || loadError) return;
    // Critical memory: the inbox's background reads wait too; hooks still record live events.
    if (!governor.allowsExtras()) { if (!stopped) inboxTimer = setTimeout(() => void inboxLoop(), 15_000); return; }
    try { await writeBriefState().catch(() => undefined); await alerts.prune().catch(() => undefined); await inbox.tick(); await inbox.reconcilePermissions(); await inbox.observeGuard(); await inbox.observeFollowUp(await store.snapshot()); inboxError = null; }
    catch (error) { inboxError = error instanceof Error ? error.message : "The Needs-you inbox couldn't update."; }
    // The Overseer's digest backstop (it is built when its turn starts: agent.turn_started below) and its recreation if it was archived. Never blocks the inbox.
    if (overseer && oneHost()) { await overseer.backstopDigest().catch(() => undefined); if (api) await overseer.ensure(api as unknown as OverseerPaseo, { periodic: true }).catch(() => undefined); }
    // The ranker's scheduled run (window, cadence, cap and the governor are its own checks). Never awaited: it can take minutes.
    if (ranker && oneHost()) void ranker.tick().then(r => { if (r) jobRuns().ok("ranker"); }, error => jobRuns().fail("ranker", error));
    // The Morning brief's sweep, once a workday at its time (the-brief-has-one-timer: this loop, no timer of its own).
    // Compass off (invariant 242): none of the three runs, so nothing is read and no model is called.
    // The morning round (a-morning-is-one-read): the sweep, the sources check, Compass's read and the daily message's
    // chat read start together, so the agent reader gathers them into one turn; the message is built once they're back.
    const round: Promise<unknown>[] = [];
    if (oneHost() && await gate("compass:read")) {
      if (linearQueue) round.push(linearQueue.tick().then(r => { if (r) jobRuns().ok("morning"); }, error => jobRuns().fail("morning", error)));
      // The brief's sources: the host is asked again once a workday after the sweep time (same loop, same rule).
      if (briefSources) round.push(briefSources.tick().catch(() => undefined));
      // Compass's morning read: once a workday after the sweep time (same loop, same rule). It brings this week's plan too.
      if (compass) round.push(compass.tick().then(r => { if (r) { if (r.ok) jobRuns().ok("compass"); else jobRuns().fail("compass", r.error ?? "A source didn't answer"); } }, error => jobRuns().fail("compass", error)));
    }
    // The day's message: once a workday after the same time, with or without sources (zero sources: no reads, no model).
    if (dailyMessages && oneHost()) void dailyMessages.tick(round).catch(() => undefined);
    // Wake-ups, the Overseer's status and the directory's titles move with this tick; the feeds diff, so a quiet tick
    // pushes nothing.
    feeds.inbox(); feeds.home();
    if (!stopped) inboxTimer = setTimeout(() => void inboxLoop(), 15_000);
  };
  // Hooks run in the background; an inbox failure never blocks the rest of Follow-up.
  const inboxHook = (work: () => Promise<void>) => void (async () => { await ready; if (!stopped && !loadError) { await work(); feeds.inbox(); } })().catch(error => { inboxError = error instanceof Error ? error.message : String(error); });
  // A workspace the engine reopened (Paseo shows it live again) shows its main agent's Needs-you row again (invariant 111).
  engine.reopened = agentIds => { for (const id of agentIds) inboxHook(async () => { await inbox.reopen(id); }); };
  let stopped = false;
  /** Each agent's latest started turn, so a turn end can tell it was already replaced (holdOnTurnEnd). */
  const startedTurns = new Map<string, string>();
  /** Each agent's turn running now, from the turn events (invariant 247: a turn-end check waits for it). */
  const runningTurns = new Map<string, string>();
  /** When each agent's latest turn started (invariant 247: a turn end Paseo reports without a turn id). */
  const turnStartedAt = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hookTimer: ReturnType<typeof setInterval> | null = null;
  let dueTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * due-by-fact, every 10 minutes: the agent hook's nudge receipts become each task's `nudged` (stale needs two), tasks
   * from before due-by-fact get their re-check date and finished time, and finished tasks over 30 days old leave
   * storage (`maintainTasks`). A workspace with nothing to change is only read, never copied.
   */
  const maintainDue = async () => {
    const now = Date.now();
    const due = new Map<string, NudgeReceipt | null>();
    for (const w of (await store.snapshot()).workspaces) {
      if (!w.enable_tracking || w.archived || !w.obligations.length) continue;
      const raw = /^[\w-]+$/.test(w.id) ? await readFile(join(directory, "hook-state", `task-nudges-${w.id}.json`), "utf8").then(t => JSON.parse(t) as unknown, () => null) : null;
      const receipt = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as NudgeReceipt : null;
      if (maintainTasks(w, now, receipt, false)) due.set(w.id, receipt);
    }
    if (!due.size) return;
    // One mutation for the whole pass: the first pass after an upgrade stamps every workspace's tasks, and one
    // mutateWorkspace each (a copy, a write and a re-derive per workspace) left the scale check's idle worker
    // ~100 MB higher (#283 CI). The draft copies only the workspaces it changes (`find` by id copies nothing).
    await store.mutate(state => { for (const [id, receipt] of due) { const d = state.workspaces.find(w => w.id === id); if (d) maintainTasks(d, now, receipt, true); } }).catch(() => undefined);
  };
  let hooksStarted = false;
  let loadError: string | null = null;
  /**
   * a-new-worker-starts-once-the-old-one-exits: set while the previous worker still holds the lock (Store.lock waits
   * for it). Not an error: RPCs answer with it at once instead of waiting, and the worker starts when the lock frees.
   */
  let waiting: string | null = null;
  let hookError: string | null = null;
  /**
   * 1.3.0-beta.2: tracking is invisible. Once, back up state.json, then follow every known workspace with auto-send on.
   * The backup is never overwritten (COPYFILE_EXCL), so a second start can't replace it with migrated state.
   */
  const migrateTracking = async () => {
    if ((await store.snapshot()).migrations?.includes(FOLLOW_EVERY_MIGRATION)) return;
    await copyFile(join(directory, "state.json"), join(directory, "state.before-follow-every.json.bak"), 1).catch(error => { if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; });
    await store.mutate(state => { migrateFollowEvery(state); });
  };
  /**
   * 1.3.0-beta.4: once, back up state.json and move never-sent cancelled batches beyond the newest few per
   * workspace to the archive (see pruneUnsent). Archived first, so nothing is lost if the write fails.
   */
  const pruneHistory = async () => {
    if ((await store.snapshot()).migrations?.includes(PRUNE_MIGRATION)) return;
    await copyFile(join(directory, "state.json"), join(directory, "state.before-prune.json.bak"), 1).catch(error => { if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; });
    const preview = await store.read();
    for (const w of preview.workspaces) await archive(w.id, pruneUnsent(w));
    await store.mutate(state => { for (const w of state.workspaces) pruneUnsent(w); state.migrations = [...state.migrations ?? [], PRUNE_MIGRATION]; });
  };
  /**
   * 1.4.0-beta.25: once, collapse open questions that were asked twice or more (see collapseDuplicateQuestions). The
   * oldest stays open; answered ones are never touched. Backed up first, like the other migrations.
   */
  // -2 (2.7, invariant 280): also every "You replied" card whose linked question is still open; it runs once more on
  // hosts that ran -1.
  const BRIEF_REOPEN_MIGRATION = "reopen-collapsed-briefs-2";
  const dedupeQuestions = async () => {
    if ((await store.snapshot()).migrations?.includes(QUESTION_DEDUPE_MIGRATION)) return;
    await copyFile(join(directory, "state.json"), join(directory, "state.before-question-dedupe.json.bak"), 1).catch(error => { if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; });
    await store.mutate(state => {
      const now = Date.now();
      // Not changed(w): closing a duplicate must not reopen a declared completion.
      for (const w of state.workspaces) if (collapseDuplicateQuestions(w.questions, now).length) w.updatedAt = new Date(now).toISOString();
      state.migrations = [...state.migrations ?? [], QUESTION_DEDUPE_MIGRATION];
    });
  };
  /**
   * 1.4.0-beta.25: once, reopen Needs-you cards that another agent's message (or Follow-up, a continuation, a schedule)
   * collapsed while their questions are still open (Inbox.reopenCollapsed). Questions are the source of truth.
   */
  const reopenBriefs = async () => {
    if ((await store.snapshot()).migrations?.includes(BRIEF_REOPEN_MIGRATION)) return;
    const snapshot = await store.snapshot();
    await inbox.reopenCollapsed(async (agentId, ids) => {
      const w = snapshot.workspaces.find(w => w.mainAgentId === agentId);
      return new Set((w?.questions ?? []).filter(q => ids.includes(q.id) && !q.answer && !q.closed).map(q => q.id));
    }).catch(error => console.warn("[follow-up] reopening collapsed cards failed:", error));
    await store.mutate(state => { state.migrations = [...state.migrations ?? [], BRIEF_REOPEN_MIGRATION]; });
  };
  /**
   * 2.7 (invariant 302, a-pointer-ask-is-its-question): once, an open brief stored before the fold whose ask only points
   * at open questions ("Waiting on your answer to Q30") becomes those questions (Inbox.foldPointers).
   */
  const foldPointers = async () => {
    if ((await store.snapshot()).migrations?.includes(POINTER_FOLD_MIGRATION)) return;
    const snapshot = await store.snapshot();
    await inbox.foldPointers((agentId, workspaceId) => (snapshot.workspaces.find(w => w.id === workspaceId) ?? snapshot.workspaces.find(w => w.mainAgentId === agentId))?.questions)
      .catch(error => console.warn("[follow-up] folding pointer cards failed:", error));
    await store.mutate(state => { state.migrations = [...state.migrations ?? [], POINTER_FOLD_MIGRATION]; });
  };
  /**
   * 2.7 (invariant 292, a-draft-is-not-an-answer): once, an answer stored only as copied or put in the agent's message
   * box was a draft, never sent: it is dropped and its question reads open again (outside asks' records too).
   */
  const UNSENT_ANSWERS_MIGRATION = "drop-unsent-answers";
  const dropUnsent = async () => {
    if ((await store.snapshot()).migrations?.includes(UNSENT_ANSWERS_MIGRATION)) return;
    await store.mutate(state => {
      for (const w of state.workspaces) {
        dropUnsentAnswers(w);
        const kept = w.outsideAnswers?.filter(a => !["copied", "in-chat"].includes(a.answer.delivery.state));
        if (w.outsideAnswers && kept && kept.length !== w.outsideAnswers.length) w.outsideAnswers = kept.length ? kept : undefined;
      }
      state.migrations = [...state.migrations ?? [], UNSENT_ANSWERS_MIGRATION];
    });
  };
  /** 1.3.0-beta.3: back up once before the active-scope migration (applied by the engine after its first discovery). */
  const backupActiveScope = async () => {
    if ((await store.snapshot()).migrations?.includes(ACTIVE_SCOPE_MIGRATION)) return;
    await copyFile(join(directory, "state.json"), join(directory, "state.before-active-scope.json.bak"), 1).catch(error => { if (!["ENOENT", "EEXIST"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; });
  };
  const ready = (async () => {
    // Getting started: fresh or existing is decided from what's on disk before anything below writes state.
    await onboarding.init().catch(() => undefined);
    await fleet.load();
    // The store releases its own claim (invariant 380); stop never reads a release start-up may not have handed back yet.
    await store.lock({ onWait: pid => { waiting = `Waiting for the previous Follow-up worker to exit${pid ? ` (pid ${pid})` : ""}.`; } });
    waiting = null;
    // Before anything ticks: which repositories are No review (agentMerges), so the first tick after a restart is already quiet.
    await prWorkflow.read();
    // And whose repositories are the developer's own (the default's "No review in your own repos"): gh's local
    // account list, waited for briefly so a hanging gh never holds the start.
    await prWorkflow.refreshLogins(3_000);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(bridge, withRuntimePrelude(mcpSource), { mode: 0o600 });
    // 1.4.0-beta.2: tools are per agent now; drop the old user-scope registrations that spawned mcp.mjs in every session.
    void removeGlobalRegistrations().then(results => { const removed = results.filter(r => r.status === "removed").map(r => r.path); if (removed.length) console.warn(`[follow-up] removed the global follow-up MCP registration from ${removed.length} file(s); backups end in .follow-up-unregister.bak`); });
    governor.start();
    // start-up-commits-once: the one-time migrations commit together (Store.batch), so state.json is scheduled and
    // onChanged runs once for all of them, not once each. 2026-12-06/07: each new migration added a whole commit to an
    // upgrade's start (and every cold start of test:scale's seed), +5 MB on CI's judged peak.
    await store.batch(async () => {
      await linked.backfill();
      await engine.recover();
      await migrateTracking();
      await dedupeQuestions();
      await dropUnsent();
      await reopenBriefs();
      await foldPointers();
      await backupActiveScope();
      // Reviewers: the one-time seed from earlier requests, before history is pruned. An unreadable reviewers.json only affects Add reviewers.
      await reviewerStore.migrate(await store.snapshot()).catch(() => undefined);
      // PR workflow: the one-time /fix-pr seed, then resolve every known repository (filesystem checks only, never gt).
      await prWorkflow.migrate().catch(() => undefined);
      await prWorkflow.warm(knownRepos(await store.snapshot())).catch(() => undefined);
      await pruneHistory();
    });
    await store.onChanged(await store.snapshot()).catch(() => undefined);
    hooksStarted = true;
    await agentHooks.start().catch(() => { hookError = "Automatic sidebar instructions could not be registered for every provider. Check Claude/Codex hook settings; following still works."; });
    hookTimer = setInterval(() => void agentHooks.heartbeat().catch(() => {}), 30_000);
    await maintainDue().catch(() => undefined);
    dueTimer = setInterval(() => void maintainDue().catch(() => undefined), 10 * 60_000);
    await writeBriefState().catch(() => undefined);
    // The message queue: answers recorded before a reload (or before the upgrade from 2.0's per-answer senders) join it,
    // a send a reload cut off is read back from the agent's chat before it goes again, and everything due goes now.
    await queue.load();
    await engine.adoptAnswers().catch(error => console.warn(`[follow-up] couldn't move answers onto the queue: ${error instanceof Error ? error.message : String(error)}`));
    await engine.adoptBatches().catch(error => console.warn(`[follow-up] couldn't move batches onto the queue: ${error instanceof Error ? error.message : String(error)}`));
    await inbox.adoptOutbox().catch(error => console.warn(`[follow-up] couldn't move the answer outbox onto the queue: ${error instanceof Error ? error.message : String(error)}`));
    queue.start();
    // An ask still open from before a restart is re-derived from the queue's record and the cached agent list: nothing
    // is woken, and nothing waits on it (context-never-blocks-the-deck).
    void (async () => {
      const rows = await gateway.directory.read().catch(() => null);
      const status = new Map((rows?.agents ?? []).map(({ agent }) => [agent.id, agent.status]));
      await contextRequests.reconcile(r => {
        const item = queue.get(`message:${r.askedOf}:${r.id}`);
        return { sent: item?.state === "sent" ? item.settledAt ?? null : null, failed: item?.state === "cancelled" || item?.state === "failed" && item.gone ? item.reason ?? "The ask couldn't reach the agent." : null,
          idle: rows ? status.get(r.askedOf!) !== "running" : false };
      });
    })().catch(error => console.warn(`[follow-up] couldn't re-check open context asks: ${error instanceof Error ? error.message : String(error)}`));
  })().catch(() => { loadError = "Follow-up could not start. Check its saved state and worker lock."; });
  for (const file of [store, contextRequests.persist, reviewerStore.persist, agentSettings.persist, prWorkflow.persist, inbox.store.persist]) file.health = writeHealth;
  const requireReady = async () => { if (waiting) throw new Error(waiting); await ready; if (loadError || stopped) throw new Error(loadError ?? "Follow-up is stopping"); };
  // 1.4.0-beta.2: Follow-up's tools per agent: natively through Paseo's MCP when the host serves plugin tools,
  // otherwise the stdio bridge for this launch only. FOLLOW_UP_TOOLS tells the hooks which names the agent has.
  let configCache: { mtimeMs: number; value: unknown } | null = null;
  const paseoConfig = async () => {
    try {
      const path = join(paseoHome, "config.json"); const { mtimeMs } = await stat(path);
      if (configCache?.mtimeMs !== mtimeMs) {
        configCache = { mtimeMs, value: JSON.parse(await readFile(path, "utf8")) };
        // provider-kind-from-extends: a custom provider is the built-in one its `extends` chain reaches, for every check.
        setProviderKinds(providerKinds(configCache.value as Parameters<typeof providerKinds>[0], process.env));
      }
      return configCache.value as Parameters<typeof nativeToolsAvailable>[1];
    } catch { return null; }
  };
  // Read once at start, so the turn-end checks and jobs know custom providers before any session opens.
  void paseoConfig();
  // Wait for background jobs (folded in from paseo-wait): native tools for interactive Claude sessions.
  // Paseo 0.16 runs background jobs itself (features.agentBackgroundWork): Wait retires there (docs/wait.md).
  const hostBackgroundWork = hostFeature("agentBackgroundWork", () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  // Paseo 0.16 background agents (features.backgroundAgents): the recovery agent is created background (plan #8).
  // Paseo's features.workspaceMultiplicity: more than one workspace on one folder, which a report's new (directory) workspace needs.
  const hostMultiplicity = hostFeature("workspaceMultiplicity", () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  gateway.backgroundAgents = hostFeature("backgroundAgents", () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  // Paseo 0.17.1+: the client draws Done as a sidebar row badge, so the engine writes no Done label (docs/workspaces.md).
  gateway.rowBadges = hostAtLeast(ROW_BADGES_SINCE, () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  const wait = new Wait(join(directory, "wait"), { enabled: () => gate("wait:run"), config: async () => await paseoConfig() as WaitPaseoConfig | null, hostBackgroundWork, legacyDirectory: existsSync(dataDirs(paseoHome).legacy) ? join(dataDirs(paseoHome).legacy, "wait") : null });
  const currentWait = async () => waitStatus(await gate("wait:run"), await paseoConfig() as WaitPaseoConfig | null, await hostBackgroundWork());
  const live = async (agentId: string): Promise<Live> => { const display = await inboxSettings(); const state = await store.snapshot(); return { role: scopes(state)[agentId]?.role ?? null, inbox: display.enable_inbox, off: agentText.featuresOff(display), linked: !!openLink(state, agentId) && await gate("task-links:tools") }; };
  const invoke: Invoke = async (method, input, context) => {
    const handler = handlers.get(method); if (!handler) throw new Error(`Unknown Follow-up method ${method}.`);
    // Native agent tools run as an agent's request (invariant 439).
    return withGithub({ priority: "agent" }, async () => handler.run(await handler.input.parseAsync(input), { paseo: context.paseo }));
  };
  // Set once promptDeps exists (below); tools call it only after the worker started.
  let changedLead: ((agentId: string) => Promise<string | null>) | undefined;
  /** Invariant 921: what each role can call in this session, recorded at open for every turn-end check (server/session-tools.ts). */
  const recordSessionTools = async (agentId: string, record: ReturnType<typeof sessionToolsRecord>) => {
    if (/^[\w-]+$/.test(agentId)) await writeFileAtomic(join(directory, sessionToolsPath(agentId)), JSON.stringify(record), { mode: 0o600 }).catch(() => undefined);
  };
  /** `promotable`: a root agent that isn't main at open while the inbox is on; it gets needs_you attached for a promotion (openFlags). */
  const withTools = async <R extends Parameters<typeof withSessionMcp>[0]>(launch: R, recovery: boolean, brief: string | null, root: boolean, overseer = false, linked = false, promotable = false): Promise<R> => {
    // a-user-level-file-is-shared-by-every-daemon: the provider hooks in the user's settings run for every daemon's
    // agents; this stamp tells this worker's hook which agents are its own (server/agent-hook.mjs ownAgent).
    const request = { ...launch, env: { ...launch.env, FOLLOW_UP_DATA_DIR: directory } } as R;
    // FOLLOW_UP_TOOL_PROVIDERS / FOLLOW_UP_FORCE_STDIO exist for the isolated harness (scripts/check-native-tools.mjs).
    // Every provider gets the tools (an-agent-on-any-provider-gets-follow-up): Paseo serves them through its agent MCP to
    // any provider that takes MCP servers. FOLLOW_UP_TOOL_PROVIDERS narrows it for the isolated harness only.
    const providers = process.env.FOLLOW_UP_TOOL_PROVIDERS ? process.env.FOLLOW_UP_TOOL_PROVIDERS.split(",") : null;
    if (request.purpose !== "interactive" || (providers && !providers.includes(request.provider)) || request.labels["plugin-tools/enabled"] === "false") return request;
    if (process.env.FOLLOW_UP_FORCE_STDIO !== "1" && nativeToolsAvailable(request, await paseoConfig())) {
      toolTransport = "native (Paseo's agent MCP)";
      const flags = { ...openFlags({ recovery, root, overseer, inbox: promotable, mainBrief: !!brief, off: agentText.featuresOff(await inboxSettings()) }), ...(linked ? { linked: true } : {}) };
      const env = { ...request.env, FOLLOW_UP_TOOLS: "native", FOLLOW_UP_PROVIDER: baseProvider(request.provider), ...(flags.root ? { FOLLOW_UP_ROOT: "1" } : {}), ...(flags.overseer ? { FOLLOW_UP_OVERSEER: "1" } : {}) };
      if (/^[\w-]+$/.test(request.agentId)) await writeFile(join(directory, "hook-state", `native-${request.agentId}.json`), JSON.stringify({ instance: toolsInstance }), { mode: 0o600 }).catch(() => undefined);
      await recordSessionTools(request.agentId, sessionToolsRecord(flags, true, blockedTools(openCapabilities(request), attachableTools(flags).map(t => PREFIX + t[0]))));
      return { ...request, env, tools: [...request.tools, ...nativeTools(flags, live, invoke, workflowSummary([...knownRepos(await store.snapshot())].map(r => prWorkflow.agentMode(r))), agentId => changedLead?.(agentId) ?? Promise.resolve(null))] };
    }
    // A linked agent's tools are native only (a-hand-off-carries-its-task): without Paseo's agent MCP it gets none.
    if (linked) return launch;
    // The bridge lists per call, but needs_you only with FOLLOW_UP_BRIEF, fixed at launch (server/mcp.mjs briefEnabled).
    await recordSessionTools(request.agentId, sessionToolsRecord(openFlags({ recovery, root, overseer, inbox: false, mainBrief: !!brief, off: agentText.featuresOff(await inboxSettings()) }), false));
    return withSessionMcp({ ...request, env: { ...request.env, FOLLOW_UP_TOOLS: "stdio", FOLLOW_UP_PROVIDER: baseProvider(request.provider) } }, directory, clientEntry(), paseoHome, recovery, process.env, brief, root, overseer, providers) as R;
  };
  let compacted = false; let memoryWatch: { stop(): void } | null = null;
  const loop = async () => {
    await ready;
    if (stopped || loadError) return;
    if (engine.paused()) jobRuns().hold("pr-check", "memory", Date.now() + TICK_MS);
    await jobRuns().track("pr-check", () => engine.tick({ background: true }), () => Date.now() + TICK_MS).catch(() => undefined);
    feeds.workspaces();
    // Due PR-stats syncs ride this loop (no timer of their own) and are never awaited here.
    if (oneHost()) prStats.tick();
    // Startup is done once the first tick is: release what it grew, then return what each later burst grows
    // (memory-returns-after-a-burst, server/memory.ts) and report the worker's memory in heartbeat.json.
    if (!compacted) { compacted = true; compactHeap(); if (!stopped) memoryWatch = watchMemory({ heartbeatFile: join(directory, "heartbeat.json") }); }
    // gitlab-host-check-is-lazy: hosts met during start-up are asked whether they are a GitLab only now (server/gitlab-hosts.ts).
    gitlabHosts.start();
    if (!stopped) timer = setTimeout(() => void loop(), TICK_MS);
  };
  void loop();
  // works-without-github: learn whether GitHub is on once the worker is up, so GitHub actions answer from a known state.
  void (async () => { await ready; if (!stopped && !loadError) void githubSetup().current().catch(() => undefined); })();
  void (async () => { await ready; if (stopped || loadError) return; void inbox.refreshDirectory().catch(() => undefined).then(async () => {
    // Invariant 921: a gone agent's session records (native-, tools-<agent>.json) are swept once per worker start, from the directory read just made.
    const rows = await gateway.directory.read().catch(() => null);
    await sweepSessionFiles(join(directory, "hook-state"), rows ? new Set(rows.agents.filter(r => !r.agent.archivedAt).map(r => r.agent.id)) : null).catch(() => undefined);
  }); if (governor.allowsExtras()) void usage.refresh(); await inbox.start().catch(error => { inboxError = error instanceof Error ? error.message : String(error); }); void inboxLoop(); })();
  const changed = (w: Workspace) => { w.completion = null; w.declaration = null; w.updatedAt = new Date().toISOString(); };

  /**
   * Archived is Paseo's state, never a latch (invariant 111, shared/reopen.ts): a main agent calling a tool from a
   * workspace Follow-up reads as archived reopens it when Paseo shows it live (the agent itself unarchived: a prompt
   * did it). True when the workspace is (now) followed; false when Paseo still has it archived.
   */
  const reopenForCaller = async (agent: { id: string; workspaceId?: string | null; archivedAt?: string | null }): Promise<boolean> => {
    const record = (await store.snapshot()).workspaces.find(w => w.id === agent.workspaceId);
    if (!record?.archived || !record.enable_tracking || record.mainAgentId !== agent.id) return !record?.archived;
    const rows = await gateway.directory.read().catch(() => null);
    if (!paseoShowsLive(record.id, rows?.workspaces.find(row => row.id === record.id), agent)) return false;
    await store.mutateWorkspace(record.id, w => { if (w.archived) { w.archived = false; w.updatedAt = new Date().toISOString(); } });
    await inbox.reopen(agent.id).catch(() => false);
    feeds.inbox();
    void engine.nudge(record.id);
    return true;
  };
  const callerWorkspaceId = async (agentId: string, paseo: PluginHandlerContext["paseo"], allowHandoff = true) => {
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent?.workspaceId) throw new Error(`Cannot locate the caller's workspace: expected agent in a recorded workspace, received agent ${agentId}.`);
    await reopenForCaller(agent);
    const record = (await store.snapshot()).workspaces.find(w => w.id === agent.workspaceId);
    if (record?.contributorAgentIds?.includes(agentId) && !record.batches.some(b => b.recipientAgentId === agentId && !b.settledAt && b.tasks.every(t => t.kind === "inventory")) && (!await isWorkspaceRoot(agent, async id => (await paseo.agents.ref(id).refresh())?.agent) || isRecovery(agent.labels))) throw new Error("PR registration requires an available root agent in this tracked workspace.");
    if (allowHandoff) {
      const w = (await store.snapshot()).workspaces.find(w => w.id === agent.workspaceId);
      if (w && w.mainAgentId !== agentId && !w.batches.some(b => b.recipientAgentId === agentId)) {
        const handoff = await gateway.handoff(w, agentId);
        if (handoff) {
          await store.mutate(state => {
            const record = findWorkspace(state, w.id);
            const b = record.batches.find(b => b.id === handoff.batchId)!;
            if (b.recipientAgentId !== handoff.fromAgentId || b.settledAt || !["sending", "sent", "uncertain", "blocked"].includes(b.state)) throw new Error("Recovery assignment changed; read workspace_status again.");
            const at = new Date().toISOString();
            b.recoveryHandoffs.push({ fromAgentId: handoff.fromAgentId, toAgentId: agentId, at });
            b.recipientAgentId = agentId; b.activityAt = at;
            record.contributorAgentIds = record.contributorAgentIds?.filter(id => id !== agentId);
            if (b.state === "blocked") { b.state = "sent"; b.result = "Recovery continued in the replacement agent; prior inventory and evidence are preserved."; }
            if (record.hold === "Recovery stopped or failed. Check the recovery agent before retrying." || record.hold === "Recovery acknowledgment was refused. Check the identity error on this batch.") record.hold = null;
          });
          await gateway.markRecovery(agentId, handoff.batchId);
        }
      }
    }
    return agent.workspaceId;
  };

  /**
   * a-hand-off-carries-its-task: the task of a caller that isn't one of a workspace's root agents (main, contributor,
   * recovery) and is linked to an open task, while Hand-offs link their task is on; null takes the usual path. Its
   * register_pr and update_obligation write that task's workspace, never another.
   */
  const linkedCaller = async (agentId: string, paseo: PluginHandlerContext["paseo"]): Promise<TaskRef | null> => {
    const state = await store.snapshot();
    if (scopes(state)[agentId]) return null;
    const link = openLink(state, agentId);
    if (!link || !await gate("task-links:tools")) return null;
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent || agent.archivedAt) return null;
    if (agent.workspaceId && await isWorkspaceRoot(agent, async id => (await paseo.agents.ref(id).refresh())?.agent)) return null;
    return link;
  };
  /** The linked task's workspace inside a write: still tracked, the task still open, or the call is refused. */
  const linkedWorkspace = (state: State, agentId: string, link: TaskRef): Workspace => {
    const now = openLink(state, agentId);
    if (!now || now.taskId !== link.taskId) throw new Error("The task your brief named is no longer open; report to the agent that started you.");
    return findWorkspace(state, link.workspaceId);
  };
  handle(rpc.projectSettingsRpc, async () => { await requireReady(); return { projects: await gateway.projects(await store.snapshot()) }; });
  handle(rpc.setProjectTrackingRpc, async ({ projectId, enable_default_tracking }) => {
    await requireReady();
    const projects = await gateway.projects(await store.snapshot());
    if (!projects.some(p => p.id === projectId)) throw new Error("This project is no longer available. Refresh settings.");
    await store.mutate(state => { state.projectDefaults ??= {}; state.projectDefaults[projectId] = enable_default_tracking; });
    void engine.nudge();
    return { projects: await gateway.projects(await store.snapshot()) };
  });
  const followSettings = async () => {
    const state = await store.snapshot();
    return { enable_follow_every: followsEvery(state), enable_auto_sends_default: autoSendsByDefault(state), activeWindowDays: state.activeWindowDays ?? DEFAULT_ACTIVE_WINDOW_DAYS, maxAutoSends: state.maxAutoSends ?? DEFAULT_MAX_AUTO_SENDS,
      workspaces: state.workspaces.filter(w => !w.archived).map(w => ({ id: w.id, title: w.title, enable_tracking: w.enable_tracking, enable_auto_sends: w.enable_auto_sends, optedOut: optedOut(state, w.id), dormant: !!w.dormant, parked: !!state.autoSendsParked?.includes(w.id) }))
        .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)) };
  };
  handle(rpc.followSettingsRpc, async () => { await requireReady(); return followSettings(); });
  handle(rpc.setFollowSettingsRpc, async ({ enable_follow_every, enable_auto_sends_default, activeWindowDays, maxAutoSends, workspace }) => {
    await requireReady();
    await store.mutate(state => {
      if (activeWindowDays !== undefined) state.activeWindowDays = activeWindowDays;
      if (maxAutoSends !== undefined) state.maxAutoSends = maxAutoSends;
      if (enable_follow_every !== undefined) state.enable_follow_every = enable_follow_every;
      if (enable_auto_sends_default !== undefined) state.enable_auto_sends_default = enable_auto_sends_default;
      if (!workspace) return;
      const w = state.workspaces.find(w => w.id === workspace.workspaceId && !w.archived);
      if (!w) throw new Error("This workspace is no longer available. Refresh settings.");
      if (workspace.enable_auto_sends !== undefined) {
        if (workspace.enable_auto_sends) turnAutoSendOn(w, Date.now()); else w.enable_auto_sends = false;
        // An explicit choice replaces the migration's parking.
        if (state.autoSendsParked) { state.autoSendsParked = state.autoSendsParked.filter(id => id !== w.id); if (!state.autoSendsParked.length) delete state.autoSendsParked; }
      }
      // Opting out stops following (discovery skips it); following again ends the opt-out below.
      if (workspace.follow === false) { state.workspaceOptOuts = [...new Set([...state.workspaceOptOuts ?? [], w.id])]; w.enable_tracking = false; }
      if (workspace.follow === true) state.workspaceOptOuts = (state.workspaceOptOuts ?? []).filter(id => id !== w.id);
    });
    if (workspace?.follow === true) await engine.activate(workspace.workspaceId).catch(() => store.mutate(state => { const w = state.workspaces.find(w => w.id === workspace.workspaceId); if (w) w.enable_tracking = true; }));
    void engine.nudge(workspace?.workspaceId);
    return followSettings();
  });
  // The agents tree's lines (sources 1-5): the store and the transcript tail on disk, stat-cached (server/agent-tree-lines.ts).
  const treeLines = lineReader({ paseoHome, loadedTail: id => inboxDirectory.tail(id, 20), workspaces: async () => (await store.snapshot()).workspaces.filter(w => w.enable_tracking && !w.archived) });
  // The peek of an agent that isn't loaded (shared/turn.ts): its transcript on disk, never the daemon (invariant 1).
  handle(rpc.agentTurnRpc, async ({ agentId, turns }) => { const read = await transcriptTurn(paseoHome, agentId, undefined, turns); return { turn: read?.turn ?? null, at: read?.at ?? null }; });
  // The reply box's `/` list (server/agent-commands.ts): asked of Paseo only while the agent is loaded, since its
  // list_commands loads an unloaded agent to answer (invariant 1); otherwise the last list it gave.
  const agentCommands = new AgentCommands({
    store: new CommandsStore(directory),
    loaded: async id => {
      const a = gateway.directory.cached(id) ?? (await gateway.directory.read({ fresh: "agents" })).agents.find(r => r.agent.id === id)?.agent;
      if (!a || a.archivedAt) return false;
      return withDaemon(async client => !!await gateway.directory.confirmLoaded(client, a));
    },
    list: id => withDaemon(async client => {
      if (!client.listCommands) throw new Error("This Paseo can't list an agent's commands");
      return client.listCommands({ agentId: id });
    }),
  });
  handle(rpc.agentCommandsRpc, ({ agentId, fresh }) => agentCommands.answer(agentId, { fresh }));
  // Other plugins' asks (docs/needs-you.md#other-plugins): another plugin's server replaces its set; the row's button and
  // alert_action run its action; agents read every live item.
  // Dictation in Follow-up's boxes through the paseo-dictation plugin's local engine (invariant 482): the app records,
  // the worker relays each part to that plugin's socket. No mic unless the check says "ok".
  const engineLink = new EngineLink(engineSocketPath(paseoHome));
  handle(rpc.dictationCheckRpc, ({}) => engineLink.check());
  handle(rpc.dictationRpc, input => relayDictation(engineLink, input));
  // "follow-up" is Follow-up's own rows (secret requests): another plugin can't send or replace them.
  handle(rpc.attentionSetRpc, async input => { await requireReady(); if (input.source === SECRET_SOURCE) throw new Error("The source \"follow-up\" is Follow-up's own; send your plugin's id."); return alerts.set(input); });
  handle(rpc.alertsRpc, async () => { await requireReady(); return alerts.list(); });
  handle(rpc.alertActRpc, async ({ id, value }) => {
    await requireReady();
    const parsed = parseAlertId(id);
    if (!parsed) throw new Error(`${id} isn't an item id (<plugin>/<key>).`);
    return alerts.act(parsed.source, parsed.key, value);
  });
  handle(rpc.prOwnerRpc, async ({ repo, number }, { paseo }) => {
    await requireReady();
    const owner = prOwner(await store.snapshot(), repo, number);
    if (!owner) return { owner: null };
    const agent = (await paseo.agents.ref(owner.agentId).refresh())?.agent;
    if (!agent || agent.archivedAt || agent.workspaceId !== owner.workspaceId) return { owner: null };
    return { owner };
  });
  handle(rpc.prWorkspacesRpc, async ({ repo, number }, { paseo }) => {
    await requireReady();
    const state = await store.snapshot();
    if (!browserRepositories(state).includes(repo.toLowerCase())) return { tracked: false, workspaces: [], more: 0 };
    const entries = await Promise.all(prClaims(state, repo, number).map(async workspace => {
      // A read that fails says nothing about the agent: leave that claim out rather than call its agent closed.
      const read = await paseo.agents.ref(workspace.mainAgentId).refresh().then(r => ({ agent: r?.agent }), () => null);
      if (!read) return null;
      const agent = read.agent;
      return { workspace, agent: agent && !agent.archivedAt && agent.workspaceId === workspace.id ? agent : null };
    }));
    const view = browserWorkspaces(entries.filter(e => e !== null));
    return { tracked: true, ...view, workspaces: view.workspaces.map(w => ({ ...w, title: w.title.slice(0, 200), agentStatus: w.agentStatus.slice(0, 40), state: w.state.slice(0, 200) })) };
  });
  handle(rpc.listRpc, async ({ since, patch }) => { if (waiting) return { workspaces: [], full: false, removed: [], error: waiting }; await ready; const { stampsOnly: _s, ...answer } = listCache.answer(await store.snapshot(), since, { patch }); return { ...answer, error: loadError ?? hookError ?? writeHealth.message() ?? engine.error }; });
  // Settled history is bounded (shared/history.ts boundHistory); the Activity card pages the rest with follow.activity.
  handle(rpc.getRpc, async ({ workspaceId }) => { if (waiting) return { workspace: null, error: waiting }; await ready; const state = await store.snapshot(); const w = state.workspaces.find(w => w.id === workspaceId && w.enable_tracking);
    // `revision`: the list revision this read is at, so the client never lets it replace a newer list copy and re-reads
    // when the list copy moves past it (a-delta-feed-heals-itself, invariant 290).
    return { workspace: w ? boundHistory(w) : null, revision: listCache.revisionAt(state), error: loadError ?? hookError ?? writeHealth.message() ?? engine.error }; });
  handle(rpc.activityRpc, async ({ workspaceId, tab, query, offset, limit }) => {
    const empty = { timeline: [], questions: [], offset: 0, total: 0, counts: { timeline: 0, questions: 0 }, all: 0 };
    if (waiting) return { ...empty, error: waiting };
    await ready;
    const w = (await store.snapshot()).workspaces.find(w => w.id === workspaceId && w.enable_tracking);
    if (!w) return { ...empty, error: "This workspace isn't followed." };
    return { ...activityPage(w, { tab, query, offset, limit }), error: null };
  });
  /**
   * workspace_status `load` (coordination section 3): the main agent's turns started in the last hour by source, and the
   * hand-offs waiting. Facts, so Coordination tips off keeps them. `lastHour` is null while the Needs-you inbox is off:
   * the turns are counted where it classifies them, and unknown is not none.
   */
  const mainLoad = async (w: Workspace) => ({
    lastHour: (await inboxSettings().catch(() => null))?.enable_inbox ? turnLoad.counts(w.mainAgentId) : null,
    handoffsWaiting: handoffsWaiting(w), agentMessagesPerHour: await agentSettings.agentMessagesPerHour(),
  });
  /**
   * workspace_status `coordination` (coordination-lanes-follow-files): the band, the lanes (task ids, owners, the files
   * that joined them) and the hot files. Facts, so Coordination tips off keeps them. Absent with no open task and no hot file.
   */
  const coordinationOf = (w: Workspace) => {
    const { band, lanes, hot } = lanesOf(w);
    return lanes.length || hot.length ? { coordination: { band, lanes: lanes.map(l => ({ tasks: l.tasks.map(id => id.slice(0, 8)), owners: l.owners, ...(l.shared.length ? { shared: l.shared } : {}) })), hotFiles: hot.slice(0, 10) } } : {};
  };
  handle(rpc.syncWorkspaceRpc, async ({ agentId, summary, milestone }, { paseo }) => {
    await requireReady();
    const workspaceId = await callerWorkspaceId(agentId, paseo, false);
    const w = agentWorkspace(await store.snapshot(), agentId, "write", workspaceId, "pr");
    if (w.archived) throw new Error(`Only an active workspace root agent can confirm sidebar sync: expected ${w.mainAgentId}, received ${agentId}.`);
    // What the agent is working on (shared/now.ts): stored per agent on the record, so every surface reads it with
    // the rest of the workspace. Omitted keeps the last one; null clears it; the same one again writes nothing.
    if (milestone !== undefined) await store.mutateWorkspace(w.id, current => {
      const before = current.milestones?.[agentId];
      if (milestone === null) { if (before) delete current.milestones![agentId]; return; }
      const next = { now: milestone.now, done: milestone.done ?? [], next: milestone.next ?? [] };
      if (before && JSON.stringify([before.now, before.done, before.next]) === JSON.stringify([next.now, next.done, next.next])) return;
      current.milestones = { ...current.milestones, [agentId]: { ...next, at: new Date().toISOString() } };
    });
    await agentHooks.confirm(w.id, agentId, summary);
    const due = await agentHooks.dueFor(w, agentId);
    // The load advice (coordination section 3): the main agent's agent-started turns this hour at or above the
    // threshold, at most once an hour, and only while Coordination tips is on (the counts stay in workspace_status).
    const load = w.mainAgentId === agentId ? turnLoad.counts(agentId) : null;
    const advice = load && load.agents >= await agentSettings.agentMessagesPerHour() && await gate("coordination:load") && turnLoad.advise(agentId) ? loadLine(load.agents, load.total) : null;
    return { workspaceId: w.id, synced: true as const, ...(due ? { due } : {}), ...(advice ? { coordination: advice } : {}) };
  });
  handle(rpc.workspaceNowRpc, async ({ agentId }, { paseo }) => {
    await requireReady();
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    const w = agentWorkspace(await store.snapshot(), agentId, "read", workspaceId, "pr");
    // The inbox rows the worker already holds (no daemon read, nothing woken): the same rows every client draws from.
    // Before Paseo's agent list first loads there are none: each state then reads unknown, never a made-up idle.
    const rows = await inbox.list().then(list => list.rows, () => []);
    return { workspaceId: w.id, agents: workspaceNow(w, rows, Date.now()) };
  });
  // Finished items are a count plus the newest few, paged by history/offset/limit (shared/history.ts agentView), summary and full alike.
  handle(rpc.agentStatusRpc, async ({ agentId, detail, history, live, offset, limit }, { paseo }) => { await requireReady(); const workspaceId = await callerWorkspaceId(agentId, paseo); const w = agentWorkspace(await store.snapshot(), agentId, "read", workspaceId, "pr"); return agentView(w, { kind: history, live, offset, limit }, { dismissed: dismissedNeeds(w, Date.now()), dismissedAsk: await inbox.dismissedAsk(agentId), prWorkflow: prWorkflow.agentWorkflow(workspaceRepo(w), touchedRepos(w)), nextMessageInfo: nextMessageInfo(w, Date.now()), sending: sendingOf(w, Date.now(), { held: !governor.allowsBackground() }), cards: (await cards.list(w.id)).cards.map(c => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, by: c.by })), load: await mainLoad(w), ...coordinationOf(w) }, detail === "full" ? undefined : view => compact("workspace_status", {}, view)); });
  handle(rpc.activateRpc, async ({ workspaceId }) => { await requireReady(); return engine.activate(workspaceId); });
  handle(rpc.sendRpc, async ({ workspaceId, batchId }) => { await requireReady(); return engine.sendPending(workspaceId, batchId); });
  handle(rpc.recoverRpc, async ({ workspaceId }) => { await requireReady(); return engine.startRecovery(workspaceId); });
  handle(rpc.enrollRpc, async ({ agentId, workspaceId, goal }, { paseo }) => {
    await requireReady();
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent?.workspaceId || !await mayEnroll(await store.snapshot(), agent, async id => (await paseo.agents.ref(id).refresh())?.agent)) throw new Error("Choose an available main agent in this workspace.");
    if (workspaceId && workspaceId !== agent.workspaceId) throw new Error("The chosen agent belongs to another workspace.");
    await callerWorkspaceId(agentId, paseo);
    const workspace = await paseo.workspaces.ref(agent.workspaceId).refresh();
    if (!workspace) throw new Error("Workspace is unavailable.");
    return store.mutate(state => {
      // enroll_workspace states a new goal: it follows the workspace again even while Paseo has it archived.
      const w = agentWorkspace(state, agentId, "write", agent.workspaceId!, "owner", true);
      if (w) {
        if (w.goal !== goal) changed(w);
        w.goal = goal; w.title = workspace.name; w.archived = false;
      } else {
        throw new Error("Workspace tracking is initializing. Read workspace_status and retry shortly.");
      }
      return w;
    });
  });
  handle(rpc.registerPrRpc, async ({ agentId, repo: givenRepo, number: givenNumber, url, stack, parentNumber, disposition, state: recorded, agentMerges }, { paseo }) => {
    // A pasted link names the PR: GitHub's and Graphite's PR pages, or a GitLab merge request on any host.
    const linked = url ? prOfUrl(url) : null;
    if (url && !linked) throw new Error("That link isn't a GitHub pull request or a GitLab merge request. Give its URL, or repo and number.");
    const repo = linked ? (linked.forge === "gitlab" ? linked.repo.toLowerCase() : linked.repo) : givenRepo;
    const number = linked?.number ?? givenNumber;
    if (!repo || !number) throw new Error("Give the PR's url, or its repo and number.");
    await requireReady();
    // a-hand-off-carries-its-task: a linked builder registers its PR in its task's workspace, as its owner.
    const link = await linkedCaller(agentId, paseo);
    const workspaceId = link ? link.workspaceId : await callerWorkspaceId(agentId, paseo);
    let registered = prKeyOf(repo, number);
    const result = await store.mutate(state => {
      const w = link ? linkedWorkspace(state, agentId, link) : agentWorkspace(state, agentId, "write", workspaceId, "pr");
      const { altered, key } = registerPr(w, agentId, { repo, number, stack, parentNumber, disposition, state: recorded, agentMerges });
      registered = key;
      if (altered) changed(w); return w;
    });
    void engine.nudge(result.id); return { ...result, registered };
  });
  handle(rpc.excludeStackRpc, async ({ agentId, stack, reason, obligationIds }, { paseo }) => {
    await requireReady();
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    const result = await store.mutate(state => {
      const w = agentWorkspace(state, agentId, "write", workspaceId);
      excludeStack(w, stack, reason, obligationIds, new Date().toISOString());
      return w;
    });
    void engine.nudge(result.id); return result;
  });
  handle(rpc.obligationRpc, async ({ agentId, workingAgentId, ...input }, { paseo }) => {
    await requireReady();
    // a-hand-off-carries-its-task: a linked builder updates only its own task (shared/task-links.ts linkedUpdate).
    const link = await linkedCaller(agentId, paseo);
    const workspaceId = link ? link.workspaceId : await callerWorkspaceId(agentId, paseo);
    // Coordination tips (docs/coordination.md): asked before the write, so the mutation stays synchronous.
    const tips = !link && await gate("coordination:note");
    // A named worker must be an agent Paseo knows (directory metadata; nothing is loaded).
    if (workingAgentId && workingAgentId !== agentId && !(gateway.directory.cached(workingAgentId) ?? (await gateway.directory.read({ fresh: "agents" })).agents.find(r => r.agent.id === workingAgentId)?.agent)) throw new Error("workingAgentId isn't an agent Paseo knows. Pass the id of the agent doing the task, or leave it out to record yourself.");
    const result = await store.mutate(state => {
      const w = link ? linkedWorkspace(state, agentId, link) : agentWorkspace(state, agentId, "write", workspaceId);
      const asked = link ? linkedUpdate({ ...input, workingAgentId }, w.obligations.find(o => o.id === link.taskId)!, id => { try { return resolveTask(w, id).id === link.taskId; } catch { return false; } }) : { ...input, workingAgentId };
      // A refusal is taught with one valid call (errors-teach-with-an-example), except one that lists the workspace's
      // tasks by id (an unknown id, a similar open task): its lines are the fix.
      let obligation: ReturnType<typeof updateObligation>;
      // Lanes and hot files before the write (coordination-lanes-follow-files): only with tips on, nothing otherwise.
      const before = tips ? lanesOf(w) : null;
      try { obligation = updateObligation(w, { ...asked, caller: agentId }); }
      catch (error) { throw listsTasks(error) ? error : new Error(teach("update_obligation", (error as Error).message)); }
      syncTaskQuestions(w, Date.now());
      // one-decision-one-card: say so when the blocked task is already asked (or answered) as a question.
      // The rules of the fields this call set (trigger, communication) come with its reply (agent-text-has-one-home).
      // A write that moves the lanes into a bigger band carries one coordination tip, once (coordination-tips-say-it-once),
      // and names a file it made hot (or, with the band tip, the hottest one).
      const after = before ? lanesOf(w) : null;
      const band = before && after ? bandNote(before.lanes.length, after.lanes.length) : null;
      const hot = before && after ? hotNote(before.hot, after.hot, !!band) : null;
      const note = [coverNote(w, obligation.id), ...agentText.fieldNotes(input), band, hot ? agentText.hotFileLine(hot.path, hotWhere(hot)) : null].filter(Boolean).join(" ");
      changed(w); return { ...w, updatedObligationId: obligation.id, ...(note ? { note } : {}) };
    });
    void engine.nudge(result.id); return result;
  });
  handle(rpc.askQuestionRpc, async ({ agentId, ...input }, { paseo }) => {
    await requireReady();
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    const mode = await questionMode();
    // A link to a card must name one this workspace shows (show it first).
    const shown = new Set((await cards.list(workspaceId)).cards.map(c => c.id));
    for (const l of input.links ?? []) if (l.card && !shown.has(l.card)) throw new Error(`No card ${l.card} in this workspace. Show it with show_card first, then link it: links:[{card:"${l.card}"}].`);
    return store.mutate(state => {
      const w = agentWorkspace(state, agentId, "write", workspaceId);
      const { supersedes, ...ask } = input;
      const { question, instruction, outcome, of } = askQuestion(w, agentId, ask, mode, Date.now(), { via: "ask", ...(supersedes ? { supersedes } : {}) });
      // A card a blocked task made for this decision closes now (one-decision-one-card), not on the next tick.
      if (outcome !== "duplicate") { syncTaskQuestions(w, Date.now()); changed(w); }
      return { workspaceId: w.id, question, mode, instruction, outcome, of };
    });
  });
  handle(rpc.recordAnswerRpc, async ({ agentId, id, choice, words }, { paseo }) => {
    await requireReady();
    // Invariant 280: "card" is the caller's own open card, in any workspace (the inbox holds it, not the workspace).
    if (id === "card") return { workspaceId: (await trackedMain(agentId))?.id ?? null, brief: await inbox.recordReply(agentId) };
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    return store.mutate(state => {
      const w = agentWorkspace(state, agentId, "write", workspaceId);
      return { workspaceId: w.id, question: recordAnswer(w, agentId, id, choice, words, Date.now()) };
    });
  });
  handle(rpc.withdrawQuestionRpc, async ({ agentId, id, reason }, { paseo }) => {
    await requireReady();
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    return store.mutate(state => {
      const w = agentWorkspace(state, agentId, "write", workspaceId);
      return { workspaceId: w.id, question: withdrawQuestion(w, agentId, id, reason, Date.now()) };
    });
  });
  // Cards (server/cards.ts): what an agent shows the developer in the workspace view. Main agents and contributors.
  /** The workspace's copy of its card list (`shownCards`): a change moves its updatedAt, so open views read the cards again. */
  const stampCards = async (workspaceId: string) => {
    const shown = (await cards.list(workspaceId)).cards.map(c => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, by: c.by, keep: c.keep }));
    await store.mutateWorkspace(workspaceId, w => {
      if (JSON.stringify(w.shownCards ?? []) === JSON.stringify(shown)) return;
      w.shownCards = shown; w.updatedAt = new Date().toISOString();
    }).catch(e => console.warn("[follow-up] couldn't note a workspace's cards:", e));
  };
  handle(rpc.showRpc, async ({ agentId, ...input }, { paseo }) => {
    await requireReady();
    // The Assistant's cards live in its chat only (docs/assistant-cards.md, Q2=A): kept under one reserved key for
    // read-back and the cap, never in a workspace view; blocks that read files are refused (its folder is home).
    if (overseer && (await overseer.state().catch(() => null))?.agentId === agentId) {
      const refused = assistantBlockRefusal(input);
      if (refused) throw new Error(refused);
      return { workspaceId: null, ...await cards.show(ASSISTANT_CARDS, { agentId, title: "Assistant", root: directory }, input) };
    }
    const workspaceId = await callerWorkspaceId(agentId, paseo);
    const w = agentWorkspace(await store.snapshot(), agentId, "write", workspaceId, "pr");
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent?.cwd) throw new Error("show_card: can't find your workspace's folder.");
    const out = await cards.show(w.id, { agentId, title: agent.title ?? null, root: agent.cwd }, input);
    // A read-back (the id alone) or a no-op remove writes nothing, so nothing moves.
    if (out.shown || out.removed) { await stampCards(w.id); feeds.workspaces(); }
    return { workspaceId: w.id, ...out };
  });
  /** The agent the card's freshness follows: running since its latest prompt, or idle. Null when Paseo doesn't list it. */
  const agentNow = (id: string): AgentNow => {
    const a = gateway.directory.cached(id) as { status?: string; lastUserMessageAt?: string | null; updatedAt?: string } | undefined;
    if (!a) return null;
    const running = ["running", "initializing"].includes(a.status ?? "");
    const since = Date.parse((running ? a.lastUserMessageAt : a.updatedAt) ?? "");
    return { running, since: Number.isFinite(since) ? since : null };
  };
  handle(rpc.cardsRpc, async ({ workspaceId }) => {
    await requireReady();
    const w = findWorkspace(await store.snapshot(), workspaceId);
    const list = await cards.list(w.id);
    const now = Date.now();
    // The open question pointing at a card ("Q12 · Ship the dark slides?"), from its links' card field.
    const asked = new Map<string, string>();
    for (const q of w.questions) if (!q.answer && !q.closed) for (const l of q.links ?? []) if (l.card && !asked.has(l.card)) asked.set(l.card, q.id);
    return {
      cards: list.cards.map(c => ({ ...c, freshness: freshness(c, agentNow(c.by), now), summary: cardSummary(c), contents: cardContents(c), question: asked.get(c.id) ?? null })),
      removed: list.removed.map(r => ({ id: r.id, title: r.title, removedAt: r.removedAt })),
    };
  });
  handle(rpc.cardMediaRpc, async ({ workspaceId, hash }) => { await requireReady(); return cards.media(findWorkspace(await store.snapshot(), workspaceId).id, hash); });
  handle(rpc.cardActRpc, async ({ workspaceId, id, action }) => {
    await requireReady();
    const w = findWorkspace(await store.snapshot(), workspaceId);
    let result: { ok: boolean; message: string };
    if (action === "remove") { const ok = await cards.remove(w.id, id); result = { ok, message: ok ? "Removed." : "That card is already gone." }; }
    else if (action === "undo") result = await cards.undo(w.id, id);
    else { const ok = await cards.keep(w.id, id, action === "keep"); result = { ok, message: ok ? (action === "keep" ? "Kept." : "No longer kept.") : "That card is gone." }; }
    await stampCards(w.id);
    feeds.workspaces();
    if (action === "remove") void cards.sweep().catch(() => undefined);
    return result;
  });
  // Linked items: the agent's own workspace (main or a contributor), and the developer's list for any workspace.
  const linkReceipt = (workspaceId: string, r: LinkResult) => r.ok
    ? { workspaceId, ok: true, key: r.key, pending: r.pending, message: r.pending ? r.message : `${r.created ? "Linked" : "Already linked"}: ${r.item.title ? `${r.key} · ${r.item.title}` : r.key}.` }
    : { workspaceId, ok: false, key: null, pending: false, message: r.reason };
  const linkedDerived = (w: Workspace) => ({ spec: w.spec?.url ? { url: w.spec.url, title: w.spec.title ?? null } : null, artifacts: w.artifacts ?? [] });
  handle(rpc.linkItemRpc, async ({ agentId, ref, why, title }, { paseo }) => {
    await requireReady();
    const w = agentWorkspace(await store.snapshot(), agentId, "write", await callerWorkspaceId(agentId, paseo), "pr");
    return linkReceipt(w.id, await linked.link(w.id, ref, { origin: "registered", by: agentId, why, title }));
  });
  handle(rpc.unlinkItemRpc, async ({ agentId, ref, reason }, { paseo }) => {
    await requireReady();
    const w = agentWorkspace(await store.snapshot(), agentId, "write", await callerWorkspaceId(agentId, paseo), "pr");
    const { removed, key } = await linked.unlink(w.id, ref, agentId, reason);
    return { workspaceId: w.id, ok: true, key, pending: false, message: removed ? `Unlinked ${key}. It stays out unless the developer adds it back.` : `${key} wasn't linked; it is now kept out.` };
  });
  handle(rpc.linkedItemsRpc, async ({ workspaceId }) => {
    await requireReady();
    const w = findWorkspace(await store.snapshot(), workspaceId);
    return linked.view(w.id, linkedDerived(w));
  });
  handle(rpc.linkedIndexRpc, async () => {
    await requireReady();
    // Archived workspaces stay searchable on Home, so their links do too.
    return { workspaces: await linked.searchIndex() };
  });
  handle(rpc.setLinkedItemsRpc, async (input, context) => {
    await requireReady();
    const by = actorBy(actorOf(context));
    const w = findWorkspace(await store.snapshot(), input.workspaceId);
    let message: string | null = null;
    if (input.action === "add") {
      const r = await linked.link(w.id, input.ref, { origin: "manual", by, title: input.title });
      if (!r.ok) throw new Error(r.reason);
      if (r.pending) message = r.message;
    } else if (input.action === "remove") {
      // The spec and published artifacts are derived: removing one records the exclusion, and the view leaves it out.
      await linked.unlink(w.id, input.ref, by, null);
    } else if (!await linked.undo(w.id, input.ref)) message = "Nothing to undo.";
    return { ...await linked.view(w.id, linkedDerived(w)), message };
  });
  handle(rpc.workspaceSpecRpc, async (input, context) => {
    await requireReady();
    const links = await linkedStore.read();
    return store.mutate(state => {
      const w = findWorkspace(state, input.workspaceId);
      if (!w.enable_tracking || w.archived) throw new Error("Follow-up isn't following this workspace. Turn it back on in Follow-up settings, under Workspace exceptions.");
      developerSetSpec(w, input, Date.now(), actorOf(context));
      fillWorkspaceTitles(w, localTitles(state.workspaces, links));
      return w;
    });
  });
  handle(rpc.dismissQuestionRpc, async ({ workspaceId, questionId, undo }, context) => { await requireReady(); return engine.dismiss(workspaceId, questionId, !!undo, actorOf(context)); });
  // dismissing-anything-in-needs-you-sends-the-agent-nothing: one path for every kind; only records change.
  handle(rpc.dismissRpc, async ({ workspaceId, key, agentId, issue, compass: note, alert, undo }, context) => {
    await requireReady();
    const actor = actorOf(context);
    if (agentId) return inbox.dismiss(agentId, !!undo, actor);
    if (note) return compass!.removeSuggestion(note, !!undo);
    if (alert === `follow-up/${INVITE_KEY}`) return sourceSetup!.removeInvite(!!undo);
    // Another plugin's row: Remove also tells the plugin when it asked to be told (`dismissRpc`); the note says which.
    if (alert) {
      const id = parseAlertId(alert); if (!id) throw new Error(`${alert} isn't an item id (<plugin>/<key>).`);
      const out = await alerts.dismissHome(id.source, id.key, !!undo);
      const secret = undo ? null : secretRequestIdOf(alert);
      const told = undo ? null : secret ? await secretRequests.decline(secret).catch(() => null) : await alerts.tellRemoved(id.source, id.key, null).catch(() => null);
      return told ? { ...out, note: told } : out;
    }
    // "Nobody's on it" is one row per issue: its Remove takes the queue's raise and every Compass ask on it.
    if (issue) {
      const asks = await compass?.removeIssue(issue, !!undo).catch(() => 0) ?? 0;
      try { return await linearQueue!.dismissRaise(issue, !!undo); }
      catch (error) { if (asks) return { name: issue.toUpperCase() }; throw error; }
    }
    const out = await store.mutateWorkspace(workspaceId!, w => {
      const r = undo ? undoDismissItem(w, key!, actor) : dismissItem(w, key!, actor, Date.now());
      w.updatedAt = new Date().toISOString();
      return r;
    });
    const plugin = !undo && key!.startsWith("alert:") ? parseAlertId(key!) : null;
    // A secret request's Remove declines it: no file, and the agent hears so (server/secret-requests.ts).
    const secret = plugin ? secretRequestIdOf(key!) : null;
    const told = secret ? await secretRequests.decline(secret).catch(() => null) : plugin ? await alerts.tellRemoved(plugin.source, plugin.key, workspaceId!).catch(() => null) : null;
    return told ? { ...out, note: told } : out;
  });
  handle(rpc.answerQuestionRpc, async ({ workspaceId, questionId, choice, words, action, images }, context) => {
    await requireReady();
    // Images go only with a send (Copy and Put in chat send nothing).
    return withImages(action === "send" || action === "resend" ? images : undefined, refs => engine.answer(workspaceId, questionId, choice, words, action, actorOf(context), refs));
  });
  handle(rpc.declareDoneRpc, async ({ agentId, summary }, { paseo }) => { await requireReady(); return engine.declareDone(agentId, summary, await callerWorkspaceId(agentId, paseo, false)); });
  handle(rpc.acknowledgeRpc, async ({ agentId, batchId, outcome, result, humanOnly, waitingOn }, { paseo }) => {
    await requireReady();
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    try {
      const w = await engine.acknowledge(agentId, batchId, outcome, result, await callerWorkspaceId(agentId, paseo), humanOnly, waitingOn);
      await agentHooks.acknowledged(w.id, agentId, outcome, result).catch(() => undefined);
      return w;
    }
    catch (error) {
      if (agent?.workspaceId) await store.mutate(state => {
        const w = state.workspaces.find(w => w.id === agent.workspaceId);
        const b = w?.batches.find(b => b.id === batchId && ["sending", "sent", "blocked", "uncertain"].includes(b.state));
        if (b) { b.acknowledgmentError = { agentId, at: new Date().toISOString(), error: error instanceof Error ? error.message : "Acknowledgment rejected" }; if (b.state === "blocked" && !b.settledAt) b.result = `Acknowledgment was refused for agent ${agentId}: ${b.acknowledgmentError.error}`; }
      });
      throw error;
    }
  });
  handle(rpc.controlRpc, async input => {
    await requireReady();
    const w = await controlAndSend(store, engine, input, Date.now(), clientTimeZone);
    // An added check reaches the next message on this nudge, not the next tick (invariant 222).
    if (input.repairCheck) void engine.nudge(w.id);
    return w;
  });
  handle(rpc.refreshRpc, async ({ workspaceId }) => {
    await requireReady();
    // While GitHub is off, Refresh checks it again first (one gh check, on the click), so turning it on shows at once.
    const recheck = githubSetup().off() ? githubSetup().check().then(() => undefined, () => undefined) : Promise.resolve();
    // Its read stamps go out when the tick lands, not a feed window later: the open view reads no workspace again for them.
    void recheck.then(() => engine.tick({ workspaceId })).then(() => feeds.readsNow(), () => undefined);
    return { ok: true };
  });
  handle(rpc.refineTasksRpc, async ({ workspaceId, tasks }) => {
    await requireReady();
    const result = await store.mutate(state => {
      const w = findWorkspace(state, workspaceId);
      if (!w.enable_tracking || w.archived) throw new Error("Follow-up isn't following this workspace. Turn it back on in Follow-up settings, under Workspace exceptions.");
      for (const edit of tasks) {
        const o = w.obligations.find(o => o.id === edit.id);
        if (!o || ["done", "waived", "working"].includes(o.status)) throw new Error("Task changed or is no longer editable. Refresh before refining it.");
        if (lifecycleOnly(edit) || edit.afterPrs.some(key => !w.prs.some(p => p.key === key))) throw new Error("Record concrete follow-up and owned PR dependencies.");
        if (o.title !== edit.title) o.previousTitles = [...(o.previousTitles ?? []), o.title];
        updateObligation(w, { ...edit, status: o.status, evidence: o.evidence });
      }
      changed(w); return w;
    });
    void engine.nudge(result.id); return result;
  });
  handle(rpc.taskTriggerRpc, async ({ workspaceId, obligationId, expectedRevision, trigger, afterPrs }) => {
    await requireReady();
    const result = await store.mutate(state => {
      const w = findWorkspace(state, workspaceId);
      if (!w.enable_tracking || w.archived) throw new Error("Follow-up isn't following this workspace. Turn it back on in Follow-up settings, under Workspace exceptions.");
      const o = w.obligations.find(o => o.id === obligationId);
      if (!o || o.revision !== expectedRevision || ["done", "waived", "working"].includes(o.status)) throw new Error("Task changed. Refresh it before saving the trigger.");
      if (w.batches.some(b => ["sending", "sent", "uncertain"].includes(b.state) && b.tasks.some(t => t.kind === "obligation" && t.target === o.id))) throw new Error("This task is assigned to the agent. Settle its batch before changing the trigger.");
      updateObligation(w, { id: o.id, title: o.title, status: o.status, evidence: o.evidence, afterPrs, trigger, enable_follow_up: !!trigger });
      changed(w); return w;
    });
    void engine.nudge(result.id); return result;
  });
  // a-developer-can-retire-one-task (#633): one task waived, the rest untouched; the nudge only re-reads, nothing is sent for it.
  handle(rpc.waiveTaskRpc, async ({ workspaceId, obligationId, expectedRevision, reason }, context) => {
    // An agent's confirmed waive_task is the agent's; a click in the app is the developer's (shared/actor.ts).
    const by = actorBy(actorOf(context));
    await requireReady();
    const result = await store.mutate(state => {
      const w = findWorkspace(state, workspaceId);
      if (!w.enable_tracking || w.archived) throw new Error("Follow-up isn't following this workspace. Turn it back on in Follow-up settings, under Workspace exceptions.");
      waiveTask(w, { obligationId, expectedRevision, reason, by });
      syncTaskQuestions(w, Date.now());
      changed(w); return w;
    });
    void engine.nudge(result.id); return result;
  });
  handle(rpc.browserStatusRpc, async () => { await requireReady(); return browser.status(); });
  // Send to Paseo's setup card and Settings section (invariant 260): read on demand, never on a timer.
  // Paseo's own plugin install (what `paseo plugin install` runs): Send to Paseo's and Works well with's Install.
  const installPlugin = (from: string) => withDaemon(async c => {
    const d = c as unknown as { installPluginSource?: (i: { source: string }) => Promise<unknown>; installDirectoryPlugin?: (path: string) => Promise<unknown> };
    // A harness's stub is a directory (paseo plugin install <dir>); everyone else's is the npm package.
    if (from.startsWith("/") && d.installDirectoryPlugin) { await d.installDirectoryPlugin(from); return; }
    if (!d.installPluginSource) throw new Error("This Paseo can't install plugins for Follow-up.");
    await d.installPluginSource({ source: from });
  });
  const sendToPaseo = new SendToPaseoSetup({
    listPlugins: fresh => pluginList.read(fresh ? { fresh: true } : { maxAgeMs: SEND_CACHE_MS }) as Promise<readonly PluginRow[] | null>,
    invoke: (id, method, input) => withDaemon(c => c.invokePluginRpc(id, method, input)),
    install: source => installPlugin(installSource(source)),
    enable: id => withDaemon(async c => { const d = c as unknown as { enablePlugin?: (id: string) => Promise<unknown> }; if (!d.enablePlugin) throw new Error("This Paseo can't turn plugins on for Follow-up."); await d.enablePlugin(id); }),
    serverId: serverIdFrom(paseoHome),
    log: line => console.warn(`[follow-up] ${line}`),
  });
  // The Telegram channel (docs/channels.md): one poller, running only while a bot is connected.
  // A paired developer's messages: collected, voice transcribed on the dictation engine, delivered once (docs/channels.md#inbound).
  // Built on first use (telegram-stays-off-start-up): a paired bot's first update, or saved inbound work at start. With
  // no bot, neither module loads and nothing is read.
  const telegramLog = (line: string) => console.warn(`[follow-up] ${line}`);
  const inboundFile = join(directory, "telegram", "inbound.json");
  let inboundKept: import("./server/telegram-inbound").TelegramInbound | null = null;
  let voicePoolKept: import("./server/telegram-voice").DecoderPool | null = null;
  let inboundMade: Promise<import("./server/telegram-inbound").TelegramInbound> | null = null;
  const telegramInbound = () => inboundMade ??= Promise.all([import("./server/telegram-inbound"), import("./server/telegram-voice")]).then(([{ TelegramInbound }, voice]) => {
    const voicePool = voicePoolKept = new voice.DecoderPool();
    const inbound = inboundKept = new TelegramInbound({
      directory: join(directory, "telegram"), log: telegramLog,
      bot: () => telegram.botId(),
      withApi: fn => telegram.withApi(api => fn(api)),
      // Every outgoing text: the token always cut out, the redaction rules while that setting is on (off by default).
      filter: text => telegram.outgoing(text),
      reactions: () => telegram.reactions(),
      transcribe: async fileId => {
        const done = await telegram.withApi(async api => voice.transcribeVoice(api.download((await api.getFile(fileId)).file_path ?? ""), { pool: voicePool, engine: voice.engineTranscriber(engineLink) }));
        if (!done) throw new Error("Telegram isn't connected.");
        return done;
      },
      // Through the message queue, like any message from the developer: to the Assistant (started first when it isn't
      // running, then sent like the rest) or a workspace's agent. A key goes once, live or settled, and the batch counts
      // as delivered only once the queue has it on disk (docs/channels.md#inbound).
      deliver: async (target, text, key) => {
        let agentId: string;
        if (target.kind === "agent") agentId = target.agentId;
        else {
          if (!overseer) throw new Error("The Assistant isn't ready yet.");
          if (!api) throw new Error("Follow-up isn't connected to Paseo yet.");
          agentId = (await overseer.begin(api as unknown as OverseerPaseo)).agentId!;
        }
        if (queue.get(`message:${agentId}:${key}`)) return;
        enqueueMessage(agentId, text, key, "developer");
        await queue.flush();
      },
      targets: async query => {
        const names = new Map((await paseoWorkspaces()).map(w => [w.id, w.name]));
        const live = (await store.snapshot()).workspaces.filter(w => w.enable_tracking && !w.archived && w.mainAgentId)
          .map(w => ({ agentId: w.mainAgentId!, label: names.get(w.id) || w.title || "Workspace" }));
        return query ? searchRows(live, c => [{ field: "name", text: c.label }], query) : live;
      },
    });
    if (stopped) inbound.stop(); else void inbound.start();
    return inbound;
  });
  const telegram = new TelegramChannel({ directory: join(directory, "telegram"), secretsDirectory: join(paseoHome, "secrets"), log: telegramLog,
    onMessage: async m => (await telegramInbound()).message(m), onPress: async p => (await telegramInbound()).press(p) });
  // Only once this worker is the one (ready waits for the previous worker's lock): two workers must never read the
  // same updates or flush the same inbound.json. Saved inbound work resumes at start; otherwise inbound waits for an update.
  void ready.then(() => {
    if (stopped || loadError) return;
    if (existsSync(inboundFile)) void telegramInbound();
    telegram.start();
  }, () => undefined);
  handle(rpc.telegramStatusRpc, async () => telegram.status());
  handle(rpc.telegramActRpc, async ({ action, secret_file, who, enable_redaction, enable_reactions, rules }) => {
    if (action === "connect") { if (!secret_file) throw new Error("Connect needs secret_file: the file Attach Secrets wrote for the bot token."); return telegram.connect(secret_file); }
    if (action === "redaction") return telegram.setRedaction({ enable_redaction, rules });
    if (action === "reactions") { if (enable_reactions === undefined) throw new Error("Reactions needs enable_reactions: true or false."); return telegram.setReactions(enable_reactions); }
    return action === "pair" ? telegram.pair() : action === "unpair" ? telegram.unpair(who) : telegram.disconnect();
  });
  // telegram_send (docs/channels.md#outbound): to a paired person (by name, else whoever wrote last, else the only
  // one), once per key. A reply to it goes back to the agent that sent it; the Assistant's to the Assistant.
  handle(rpc.telegramSendRpc, async ({ text, key, to }, context) => {
    const paired = await telegram.chats();
    if (!paired.length) throw new Error("Nobody is paired on Telegram yet. telegram_act { action: \"pair\" } makes a code.");
    const named = to ? paired.find(u => u.name === to || String(u.userId) === to) : null;
    if (to && !named) throw new Error(`No paired person is called ${to}. Paired: ${paired.map(u => u.name).join(", ")}.`);
    const inbound = await telegramInbound(); // someone is paired, so a bot is connected: inbound loads now if it hasn't
    const last = await inbound.lastChat();
    const chatId = named?.chatId ?? (paired.some(u => u.chatId === last) ? last! : paired.length === 1 ? paired[0].chatId : null);
    if (chatId === null) throw new Error(`Several people are paired; pass to: ${paired.map(u => u.name).join(", ")}.`);
    const actor = actorOf(context);
    const assistantId = overseer ? (await overseer.state()).agentId : null;
    const target: ChannelTarget = actor.kind === "agent" && actor.agentId !== assistantId ? { kind: "agent", agentId: actor.agentId, label: actor.title || "Agent" } : { kind: "assistant" };
    return inbound.reply(chatId, text, `${actorBy(actor)}:${key}`, target);
  });
  handle(rpc.sendToPaseoRpc, async ({ fresh }) => sendToPaseo.view(!!fresh));
  handle(rpc.setUpSendToPaseoRpc, async ({ action }) => action === "install" ? sendToPaseo.install() : sendToPaseo.enable());
  // Works well with (shared/works-well.ts): read on demand, never on a timer; Install through Paseo's own plugin install.
  const worksWell = new WorksWell({
    listPlugins: fresh => pluginList.read(fresh ? { fresh: true } : { maxAgeMs: WORKS_CACHE_MS }) as Promise<readonly PluginRow[] | null>,
    install: installPlugin,
    log: line => console.warn(`[follow-up] ${line}`),
  });
  handle(rpc.worksWellRpc, async ({ fresh }) => worksWell.view(!!fresh));
  handle(rpc.installRecommendedRpc, async ({ pluginId }) => worksWell.install(pluginId));
  handle(rpc.browserExchangeRpc, async ({ clientId, ready: browserReady, acceptJobs, results, repositories }) => { await requireReady(); return { ...browser.exchange(clientId, browserReady, results, acceptJobs, repositories), repositories: browserRepositories(await store.snapshot()) }; });
  handle(rpc.prControlStatusRpc, async ({ workspaceId, prKey }) => { await requireReady(); return actions.status(workspaceId, prKey); });
  // GitHub off (works-without-github): GitHub's own actions answer in one line at once, without waiting on the worker.
  // works-without-github: a GitHub action answers from the last known state and never waits on a gh check before it
  // replies (an-ack-never-waits-on-the-disk); an unknown state goes on, and the action's own gate decides later.
  const githubOffNow = () => github.offNow();
  // A GitLab merge request never waits on GitHub's state (`repo` given: only a GitHub one is gated).
  const githubFirst = async (what: string, repo?: string) => { if (repo && forgeOf(repo) === "gitlab") return; const off = githubOffNow(); if (off) throw new GithubOffError(off, what); };
  handle(rpc.preparePrActionRpc, async ({ workspaceId, prKey, kind }) => { await githubFirst(kind === "merge" ? "Merging" : "Merge when ready", repoOfKey(prKey)); await requireReady(); return actions.prepare(workspaceId, prKey, kind); });
  handle(rpc.confirmPrActionRpc, async ({ planId, scope }) => { await githubFirst("Merging", actions.planRepo(planId) ?? undefined); await requireReady(); const result = await actions.confirm(planId, scope); void engine.nudge(); return result; });
  handle(rpc.checkPrActionRpc, async ({ workspaceId, actionId }) => { await requireReady(); return actions.check(workspaceId, actionId); });
  handle(rpc.requestReviewersRpc, async ({ workspaceId, prKey, reviewers, remember }) => {
    // Remember still saves while GitHub is off: the developer's choice, for when it's on.
    if (githubOffNow() && forgeOf(repoOfKey(prKey)) !== "gitlab") { if (reviewers && remember) await reviewerStore.save(repoOfKey(prKey), reviewers); await githubFirst("Adding reviewers"); }
    await requireReady();
    // "Remember these reviewers for <repo>" saves first: it's the developer's choice whatever GitHub answers.
    if (reviewers && remember) await reviewerStore.save(repoOfKey(prKey), reviewers);
    const result = await actions.requestReviewers(workspaceId, prKey, reviewers?.map(r => r.login)); void engine.nudge(workspaceId); return result;
  });
  // Rerun failed checks (invariant 476): the one server path, from the tracked PR's stored snapshot.
  handle(rpc.rerunChecksRpc, async ({ workspaceId, prKey }) => {
    await githubFirst("Rerunning checks", repoOfKey(prKey)); await requireReady();
    const result = await actions.rerunChecks(await actions.rerunTarget(workspaceId, prKey));
    // The next pass reads its checks at the running cadence (they're queued on GitHub now).
    if (result.state === "submitted") void engine.nudge(workspaceId);
    return result;
  });
  const reviewerSettings = async () => {
    const config = await reviewerStore.read();
    const seen = new Set(Object.keys(config.repos));
    for (const w of (await store.snapshot()).workspaces) for (const p of w.prs) seen.add(repoKey(p.repo));
    // Who was last asked per repository (invariant 395), so Home's Add reviewers names who the page names.
    return { config, lastAsked: lastAsked(), repos: [...seen].sort(), noReview: noReviewRepos(prWorkflow.current()), review: { ...configReviewRules(prWorkflow.current()), logins: [...reviewRules().logins] } };
  };
  const prWorkflowRepos = async () => {
    const repos = new Set((await reviewerSettings()).repos);
    for (const p of await gateway.directory.projects(60_000).catch(() => [])) { const repo = await gitProjectRepo({ kind: p.projectKind, key: p.projectKey, path: p.projectRootPath }); if (repo) repos.add(repoKey(repo)); }
    for (const repo of Object.keys(prWorkflow.current().repos)) repos.add(repo);
    return repos;
  };
  // Each repository's merge settings as GitHub reported them with its newest observed PR (no extra request).
  const repoMerges = async () => {
    const newest = new Map<string, { at: string; value: NonNullable<NonNullable<Workspace["prs"][number]["snapshot"]>["repoMerge"]> }>();
    for (const w of (await store.snapshot()).workspaces) for (const p of w.prs) {
      const s = p.snapshot; if (!s?.repoMerge) continue;
      const key = repoKey(p.repo); const seen = newest.get(key);
      if (!seen || s.observedAt > seen.at) newest.set(key, { at: s.observedAt, value: s.repoMerge });
    }
    return newest;
  };
  // Whether the developer can merge in each repository, from its newest fully read PR (Github.observe reads viewerPermission).
  const repoAccess = async () => {
    const newest = new Map<string, { at: string; canMerge: boolean }>();
    for (const w of (await store.snapshot()).workspaces) for (const p of w.prs) {
      const s = p.snapshot; if (!s?.complete) continue;
      const key = repoKey(p.repo); const seen = newest.get(key);
      if (!seen || s.observedAt > seen.at) newest.set(key, { at: s.observedAt, canMerge: !s.maintainersMerge });
    }
    return newest;
  };
  // The merge queue each repository resolved to on its newest read (invariant 829): a tracked PR's, else the page's.
  const repoQueues = async () => {
    const newest = new Map<string, { at: string; value: RepoQueue }>();
    for (const w of (await store.snapshot()).workspaces) for (const p of w.prs) {
      const s = p.snapshot; if (!s?.queue) continue;
      const key = repoKey(p.repo); const seen = newest.get(key);
      if (!seen || s.observedAt > seen.at) newest.set(key, { at: s.observedAt, value: s.queue });
    }
    for (const p of prInboxKept?.lastPrs() ?? []) if (p.queue && !newest.has(repoKey(p.repo))) newest.set(repoKey(p.repo), { at: "", value: p.queue });
    return newest;
  };
  const prWorkflowView = async (fresh = false) => { const [merges, access, queues] = await Promise.all([repoMerges(), repoAccess(), repoQueues()]); return prWorkflow.view(await prWorkflowRepos(), fresh, repo => merges.get(repo)?.value ?? null, repo => access.get(repo)?.canMerge ?? null, repo => queues.get(repo)?.value ?? null); };
  handle(rpc.prWorkflowRpc, async ({ refresh }) => {
    await requireReady();
    const view = await prWorkflowView(!!refresh);
    if (refresh) prWorkflow.onChanged();
    return view;
  });
  handle(rpc.setPrWorkflowRpc, async input => {
    await requireReady();
    // One function applies a Settings control and a confirmed set_pr_workflow alike (shared/workflows.ts).
    await prWorkflow.mutate(config => applyChange(config, input, reviewRules().logins));
    // A changed workflow changes readiness and merge: check the PRs again now rather than on the next poll.
    void engine.nudge();
    // A changed merge queue setting (invariant 829) shows at once: the stored snapshots of that repository's PRs take the
    // queue the rule now gives from what their last read found, and those PRs' next read is a full one (a probe can't
    // apply a setting). No extra tick: only the timer and Refresh tick (a-turn-end-never-reads-other-workspaces-prs).
    if (input.mergeQueue !== undefined && input.repo) {
      const key = repoKey(input.repo);
      const setting = prWorkflow.queueSetting(input.repo);
      github.fullReadNext(key);
      await store.mutate(state => {
        for (const w of state.workspaces) for (const p of w.prs) {
          const snap = p.snapshot; if (!snap || repoKey(p.repo) !== key) continue;
          const queue = requeue(snap, setting);
          if (JSON.stringify(queue) !== JSON.stringify(snap.queue)) p.snapshot = { ...snap, queue };
        }
      });
    }
    return prWorkflowView();
  });
  // PR statistics: reads load a repository's records for that read only; writes save stats.json behind the reply.
  handle(rpc.prStatsRpc, async input => { await requireReady(); return prStats.read(input); });
  // The repositories Follow-up knows from what it already holds (tracked PRs, workspaces, Shipping PRs), never a Paseo read:
  // Settings answers while Paseo or GitHub hang (an-ack-never-waits-on-the-disk's sibling, tests/rpc-ack.test.ts).
  const statsRepos = async () => new Set([...knownRepos(await store.snapshot()), ...Object.keys(prWorkflow.current().repos)]);
  handle(rpc.prStatsSettingsRpc, async ({ repo, estimate }) => { await requireReady(); return prStats.view(await statsRepos(), { repo, estimate }); });
  handle(rpc.setPrStatsRpc, async input => {
    await requireReady();
    const before = input.repo ? (await prStats.settings()).repos[input.repo] : undefined;
    await prStats.set(input);
    if (input.repo && input.enable === true && !before?.enable_stats) {
      // The first sync starts on this tick's hook; the estimate (1 point) is kept for the page's "~ N of M PRs".
      const repo = input.repo;
      void prStats.estimate(repo).then(e => prStats.noteEstimate(repo, e)).catch(() => undefined).finally(() => prStats.tick());
    }
    return prStats.view(await statsRepos());
  });
  // The Pull requests page (docs/prs.md#the-pull-requests-page). Loaded on its first ask or the worker's first warm
  // read (invariant 398); its switch is asked before every read, and off it never loads.
  let prInboxMade: Promise<import("./server/pr-inbox").PrInbox> | null = null;
  let avatarsMade: Promise<import("./server/avatars").Avatars> | null = null;
  // The page's read marks and sections land their last write at stop (made only once the page was used).
  const prInboxFile = { flush: async () => { await (await prInboxMade)?.flush(); await (await prReviewsMade)?.flush(); } };
  // The screenshot harness's fake GitHub (FOLLOW_UP_GITHUB_API on loopback only) serves the signed description images
  // too, at /_signed/<host>/<path>, so the pane's thumbnails and the review's boxes render (docs/testing.md); a real host
  // fetches GitHub's signed link as always.
  const harnessImages = (): typeof fetch | undefined => {
    const base = process.env.FOLLOW_UP_GITHUB_API; if (!base) return undefined;
    let b: URL; try { b = new URL(base); } catch { return undefined; }
    if (b.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(b.hostname)) return undefined;
    return ((url: string | URL | Request, init?: RequestInit) => { const u = new URL(String(url)); return fetch(`${base.replace(/\/$/, "")}/_signed/${u.hostname}${u.pathname}`, init); }) as typeof fetch;
  };
  const prInbox = () => prInboxMade ??= import("./server/pr-inbox").then(({ PrInbox }) => prInboxKept = new PrInbox({
    dir: directory, api: githubApi(), repoApi: githubApi(), on: () => gate("prs:read"), fetchImage: harnessImages(),
    // Unsent review comments (invariant 385): read only once the page reads, from the drafts file.
    reviews: { counts: async () => (await prReviews()).counts(), prune: async closed => (await prReviews()).prune(closed) },
    // GitHub is listed while signed in. Never waits on gh (an-ack-never-waits-on-the-disk): the last-known answer,
    // unknown reads listable (invariant 7), and a first check starts in the background. A host with neither GitHub nor
    // a GitLab host isn't offered the page.
    reviewComments: repo => prWorkflow.reviewComments(repo),
    // The pane's Linked reads linked.json as it is (invariant 376): no Linear read of its own.
    linkedFile: () => linkedStore.read(),
    listable: () => { githubSetup().current().catch(() => undefined); return githubSetup().off() === null; },
    // Invariant 347: the GitLab hosts the developer works on are those of the repositories Follow-up follows (tracked
    // PRs and workspaces). The reader loads on the first list (invariant 335), so a GitHub-only host never loads it.
    gitlab: {
      hosts: async () => {
        const repos = (await store.snapshot()).workspaces.filter(w => !w.archived).flatMap(w => [w.repo ?? "", ...w.prs.map(p => p.repo)]);
        return [...new Set(repos.filter(r => r && forgeOf(r) === "gitlab").map(r => gitlabParts(r).host))].sort();
      },
      list: async (host, since) => { const m = await import("./server/gitlab"); return m.listMine(m.glabApi(), host, since); },
      description: async key => { const m = await import("./server/gitlab"); return m.mrDescription(m.glabApi(), key); },
      // Invariant 411: a description image that is the project's upload, read through the one GitLab module (its pace).
      image: async (host, api, max) => (await github.gitlabWriter()).bytesNow(host, api, max),
    },
    // Add reviewers' third source (invariant 395): who Follow-up last asked per repository, from the state it holds.
    lastAsked: () => lastAsked(),
    workspaceOf: async key => (await store.snapshot()).workspaces.find(w => w.enable_tracking && !w.archived && w.prs.some(p => p.key === key))?.id ?? null,
    workspaceTitle: async id => (await store.snapshot()).workspaces.find(w => w.id === id)?.title ?? null,
    // Send fix (invariant 397): the tracked PR's queued repair, and the send Send now and send_repairs make.
    repairOf: async (workspaceId, key) => { const w = (await store.snapshot()).workspaces.find(x => x.id === workspaceId); return w ? repairOf(w, key) : null; },
    // Add to repairs from the pane (invariant 222): the tracked PR's failing optional checks and the ones already added.
    optionalChecks: async (workspaceId, key) => {
      const p = (await store.snapshot()).workspaces.find(x => x.id === workspaceId)?.prs.find(x => x.key === key);
      const failed = p?.snapshot?.state === "OPEN" ? (p.snapshot.otherFailedChecks ?? []).slice(0, 50) : [];
      return failed.length ? { failed, added: (p!.repairChecks ?? []).filter(c => failed.includes(c)) } : null;
    },
    // A tracked PR's failed checks from its workspace's stored read: a GitLab row's only source of them (invariant 476).
    trackedChecks: async (workspaceId, key) => {
      const p = (await store.snapshot()).workspaces.find(x => x.id === workspaceId)?.prs.find(x => x.key === key);
      const s = p?.snapshot;
      if (!s || s.state !== "OPEN" || !s.head) return null;
      return { head: s.head, failed: [...s.failedChecks ?? [], ...s.otherFailedChecks ?? []].slice(0, 50), cancelled: (s.cancelledChecks ?? []).slice(0, 50) };
    },
    // Rerun failed checks (invariant 476): the page's row, pane, batch bar and pr_batch reach the same action.
    rerunChecks: t => actions.rerunChecks(t),
    // The page's merge queue per repository (invariant 829): the developer's setting, else what the read found, a
    // Graphite label only where the repository ships through Graphite.
    queueFor: async (repo, found) => {
      const setting = prWorkflow.queueSetting(repo);
      if (setting) return resolveQueue({ setting, githubQueue: found.kind === "github", graphite: false });
      if (found.kind !== "graphite") return found;
      return await prWorkflow.workflow(repo).catch(() => "github") === "graphite" ? found : NO_QUEUE;
    },
    sendFix: async workspaceId => {
      await requireReady();
      const w = findWorkspace(await store.snapshot(), workspaceId);
      const batchId = pendingRepair(w);
      if (!batchId) return { state: "failed" as const, result: "No repairs are waiting to send in this workspace." };
      const after = await engine.sendPending(workspaceId, batchId);
      const b = after.batches.find(x => x.id === batchId);
      // Queued for the main agent: it goes once the agent is free (invariant 56), as Send now's does.
      return { state: "submitted" as const, result: `${b ? sendItems(b.tasks) : "The fix"} on the way to ${after.mainAgentTitle?.trim() || "the main agent"}.` };
    },
    // Invariant 327: a tracked PR's merge, auto-merge and reviewers go through its workspace, so its panel, Home and
    // Needs you move with it; anything else goes through the page's own inventory, read fresh first.
    act: async (action, chain, heads, workspace, reviewers) => {
      const target = chain.at(-1)!;
      if (workspace && (action === "merge" || action === "auto_merge" || action === "auto_merge_off")) {
        const plan = await actions.prepare(workspace, target.key, action === "merge" ? "merge" : action === "auto_merge" ? "enable_mwr" : "disable_mwr");
        const blocked = [...plan.blockers, ...plan.prs.flatMap(p => p.blockers.map(b => `${refOf(p.repo, p.number)}: ${b}`))];
        // Refused only because an earlier request is still unconfirmed: said as that (Check, never a blind Retry).
        if (blocked.length) return { state: plan.pending ? "uncertain" as const : "failed" as const, result: blocked[0]! };
        return actions.confirm(plan.id, action === "merge" && plan.prs.length > 1 ? "downstack" : "target");
      }
      if (workspace && action === "add_reviewers") return actions.requestReviewers(workspace, target.key, reviewers);
      return actions.inboxAct(action, chain, heads, reviewers);
    },
  }));
  // Invariant 398 (`the-pr-page-opens-on-its-last-list`): with the page on, the worker keeps its list warm every 10
  // minutes (BADGE_MS) whether or not the page was opened, so it opens on its last list at once; the first warm waits
  // PRS_WARM_DELAY_MS after start-up, outside the cold-start peak (the page reads its saved copy from disk meanwhile).
  // Off, nothing loads or reads. Background work: it waits while the governor holds background work (invariant 2).
  const PRS_WARM_MS = 10 * 60_000, PRS_WARM_DELAY_MS = 60_000;
  let prsWarmTimer: ReturnType<typeof setTimeout> | null = null;
  const warmPrs = async () => {
    if (!oneHost()) { /* the Assistant's host keeps the PR page warm (invariant 478) */ }
    else if (!stopped && !loadError && governor.allowsBackground() && await gate("prs:read")) await jobRuns().track("open-prs", async () => (await prInbox()).warm(), () => Date.now() + PRS_WARM_MS).catch(() => undefined);
    else if (!governor.allowsBackground()) jobRuns().hold("open-prs", "memory", Date.now() + PRS_WARM_MS);
    if (!stopped) prsWarmTimer = setTimeout(() => void warmPrs(), PRS_WARM_MS);
  };
  void ready.then(() => { if (!stopped) prsWarmTimer = setTimeout(() => void warmPrs(), PRS_WARM_DELAY_MS); }, () => undefined);
  // A review written on a PR's description (invariants 384, 385): per-host drafts, sent as one GitHub review.
  let prReviewsMade: Promise<import("./server/pr-review").PrReviews> | null = null;
  const prReviews = () => prReviewsMade ??= import("./server/pr-review").then(async ({ PrReviews }) => {
    const repoApi = githubApi();
    return new PrReviews({ dir: directory, graphql: (repo, query, variables) => repoApi.graphql(repo, query, variables), reviewComments: repo => prWorkflow.reviewComments(repo),
      kept: key => prInboxKept?.kept(key) ?? null, sent: (key, event) => prInboxKept?.reviewSent(key, event),
      // Invariant 410: a GitLab review goes through the same GitLab module as every other GitLab write (one pace per
      // host), loaded on the first GitLab review only (invariant 335).
      gitlab: () => gitlabReviewMade ??= Promise.all([import("./server/gitlab-review"), github.gitlabWriter()]).then(([m, lab]) => new m.GitlabReview(lab)) });
  });
  let gitlabReviewMade: Promise<import("./server/gitlab-review").GitlabReview> | null = null;
  let prInboxKept: import("./server/pr-inbox").PrInbox | null = null;
  let issueTriageMade: Promise<import("./server/issue-triage").IssueTriage> | null = null;
  handle(rpc.prInboxRpc, async ({ fresh, wait }) => { await requireReady(); return (await prInbox()).read({ fresh, wait }); });
  handle(rpc.prInboxBadgeRpc, async () => { await requireReady(); return (await prInbox()).badge(); });
  handle(rpc.prDetailRpc, async ({ key, after, filesAfter, head }) => { await requireReady(); const p = await prInbox(); return after ? { key, body: "", ...await p.threadsPage(key, after) } : filesAfter ? { key, body: "", images: {}, ...await p.filesPage(key, filesAfter) } : { ...await p.detail(key, { head }), review: await (await prReviews()).view(key) }; });
  handle(rpc.prReviewRpc, async ({ key }) => { await requireReady(); await prInbox(); return (await prReviews()).view(key); });
  handle(rpc.prReviewPlanRpc, async (input, context) => { await requireReady(); await prInbox(); return (await prReviews()).plan(input, actorOf(context)); });
  handle(rpc.prReviewActRpc, async (input, context) => { await requireReady(); await prInbox(); return (await prReviews()).act(input, actorOf(context)); });
  handle(rpc.prPatchRpc, async ({ key, path }) => { await requireReady(); return (await prInbox()).patch(key, path); });
  handle(rpc.prThreadPlanRpc, async ({ key, thread, action, body }, context) => { await requireReady(); return (await prInbox()).threadPlan(key, thread, action, body, actorOf(context)); });
  handle(rpc.prThreadRpc, async ({ key, thread, action, body }, context) => { await requireReady(); return { thread: await (await prInbox()).threadAct(key, thread, action, body, actorOf(context)) }; });
  handle(rpc.prImageRpc, async ({ url }) => (await prInbox()).image(url));
  // Faces (invariant 393): the worker reads each person's forge picture once into a bounded memory cache; null keeps initials.
  handle(rpc.avatarsRpc, async ({ keys }) => ({ avatars: await (avatarsMade ??= import("./server/avatars").then(({ Avatars }) => new Avatars({
    gitlabAvatarUrl: async (host, login) => {
      const m = await import("./server/gitlab");
      const users = await m.glabApi()(host, `users?username=${encodeURIComponent(login)}`);
      const url = Array.isArray(users) ? (users[0] as { avatar_url?: unknown } | undefined)?.avatar_url : null;
      return typeof url === "string" ? url : null;
    },
  }))).then(a => a.read(keys)) }));
  handle(rpc.prSeenRpc, async ({ key, updatedAt }) => (await prInbox()).markSeen(key, updatedAt));
  // Issue triage (the Pull requests page's Issues view, docs/prs.md#issues): read only while the view is on screen.
  const issueTriage = () => issueTriageMade ??= import("./server/issue-triage").then(({ IssueTriage }) => new IssueTriage({
    dir: directory, api: githubApi(),
    // Off by default; every read and write asks first (invariant 1012).
    on: () => gate("issues:read"),
    settings: async () => triageSettingsOf((await inboxSettings()).issue_triage),
    signedIn: () => { githubSetup().current().catch(() => undefined); return githubSetup().off() === null; },
    repos: async () => {
      const fromPrs = (prInboxKept?.lastPrs() ?? []).map(p => p.repo);
      const tracked = (await store.snapshot()).workspaces.filter(w => !w.archived).flatMap(w => [w.repo ?? "", ...w.prs.map(p => p.repo)]);
      return [...new Set([...fromPrs, ...tracked].filter(r => r && forgeOf(r) === "github"))].sort();
    },
    workspaceOf: async key => { const h = (await issueHolders()).get(key.toUpperCase()); return h ? { id: h.workspaceId, title: h.title } : null; },
  }));
  handle(rpc.issueTriageRpc, async ({ repo, fresh }) => {
    await requireReady();
    // Off: the view says so without loading the module or asking GitHub anything (invariant 1012).
    if (!await gate("issues:read")) return { off: true, settings: TRIAGE_DEFAULTS, repo: null, repos: [], queue: [], decided: [], at: null, reading: false, error: null, total: null };
    return (await issueTriage()).read(repo ?? null, !!fresh);
  });
  // decide_issue (planned, audited): the same path with by "agent"; off refuses before the worker module loads.
  handle(rpc.issueDecideRpc, async ({ undo, by, ...input }) => {
    await requireReady(); if (!await gate("issues:read")) throw new Error(featureOffMessage("issues"));
    const t = await issueTriage(); return undo ? t.undo(input) : t.decide({ ...input, by: by ?? "developer" });
  });
  handle(rpc.issueDecidePlanRpc, async input => {
    await requireReady(); if (!await gate("issues:read")) throw new Error(featureOffMessage("issues"));
    return (await issueTriage()).plan(input);
  });
  handle(rpc.prSectionsRpc, async () => (await prInbox()).sections());
  handle(rpc.setPrSectionsRpc, async input => (await prInbox()).setSections(input));
  handle(rpc.prBatchPlanRpc, async ({ action, keys, reviewers }) => { await requireReady(); return (await prInbox()).plan(action, keys, reviewers); });
  handle(rpc.prBatchRpc, async ({ action, keys, reviewers, card, ack }) => {
    await requireReady();
    // A press on one of the Assistant's cards: kept for its next turn with GitHub's answers (docs/assistant-cards.md).
    // Queued (ack), it is recorded once its writes ran, so the line never says "running"; refused PRs go with it.
    const record = (results: { key: string; state: string; result: string }[], refused: { key: string; why: string }[]) => {
      if (card && overseer) void overseer.recordCardClick({ card, at: new Date().toISOString(), action, keys, ...(reviewers?.length ? { reviewers } : {}), results: [...results.map(r => ({ key: r.key, state: r.state, result: r.result })), ...refused.map(r => ({ key: r.key, state: "refused", result: r.why }))] }).catch(() => undefined);
    };
    let refused: { key: string; why: string }[] = [];
    const out = await (await prInbox()).batch(action, keys, reviewers, { ack, ...(ack && card ? { onSettled: results => record(results, refused) } : {}) });
    refused = out.refused;
    if (!ack) record(out.results, out.refused);
    else if (!out.results.length) record([], out.refused);
    return out;
  });
  handle(rpc.reviewerSettingsRpc, async () => { await requireReady(); return reviewerSettings(); });
  handle(rpc.saveReviewersRpc, async ({ repo, reviewers }) => { await requireReady(); await reviewerStore.save(repo, reviewers); return reviewerSettings(); });
  handle(rpc.forgeHostsRpc, async () => ({ gitea: giteaHosts() }));
  handle(rpc.reviewerSuggestionsRpc, async ({ repo }) => { const off = isGiteaRepo(repo) ? null : githubOffNow(); if (off) return { suggestions: [], error: `${githubOffText(off, "Suggesting reviewers")} Until then, type a login or org/team.` }; await requireReady(); return reviewerSuggestions.suggest(repo); });

  const priorityStore = new PriorityStore(directory);
  // Paseo's workspace descriptors for the Overseer (name, project, branch), from the shared directory.
  let lastFreshDescriptors = 0;
  type Descriptor = { id: string; name?: string | null; title?: string | null; projectId?: string | null; projectDisplayName?: string | null; projectCustomName?: string | null; activityAt?: string | null; archivingAt?: string | null; labels?: string[] | null; background?: boolean | null; gitRuntime?: { currentBranch?: string | null } | null; githubRuntime?: { pullRequest?: { number?: number; title?: string } | null } | null };
  const paseoWorkspaces = async (fresh = false) => {
    // The shared directory: the Overseer's own tool calls may ask for a fresh read, at most every 10 s.
    if (fresh && Date.now() - lastFreshDescriptors > 10_000) { lastFreshDescriptors = Date.now(); gateway.directory.markDirty(); }
    const rows = (await gateway.directory.read()).workspaces as Descriptor[];
    return rows.filter(w => !w.archivingAt).map(w => ({ id: w.id, name: w.title || w.name || "Workspace", project: w.projectCustomName || w.projectDisplayName || null, projectId: w.projectId ?? null, activityAt: w.activityAt ?? null,
      branch: w.gitRuntime?.currentBranch ?? null, pr: w.githubRuntime?.pullRequest?.title ? { number: w.githubRuntime.pullRequest.number ?? null, title: w.githubRuntime.pullRequest.title } : null,
      // Display's filters and Show background read these (shared/filters.ts, arrangeHome), as the client's lists do.
      labels: w.labels ?? [], background: !!w.background }));
  };
  // Display's filters as the worker reads them: the saved home_view and each workspace's facts, from the directory's cached list.
  const filtersNow = async () => {
    const [settings, list] = await Promise.all([inboxSettings(), paseoWorkspaces()]);
    const byId = new Map(list.map(w => [w.id, w]));
    return { view: parseHomeView((settings as { home_view?: unknown }).home_view), facts: (id: string) => byId.get(id) };
  };
  const overseerOn = () => gate("overseer:run");
  overseer = new Overseer({ directory, store, inbox,
    fleet: { elsewhere: () => oneHost() ? null : fleet.record()?.assistantLabel || fleet.record()?.assistantHost || null, merged: rows => fleet.merged(rows), hostOfAgent: id => fleet.hostOfAgent(id) as never, queue: (host, agentId, text, by) => fleet.queue(host, agentId, text, by), record: () => fleet.record(), queueDispatch: (host, input, text) => fleet.queueDispatch(host, input, text) }, titles: renameDaemon(withDaemon as never, () => gateway.directory.markDirty()), renameAgent: (agentId, name) => withDaemon(c => c.updateAgent(agentId, { name })), enqueue: enqueueMessage, sources: senderSources, priorities: priorityStore, workspaces: paseoWorkspaces, enabled: overseerOn, linearTeams: async () => knownTeams(await linkedStore.read()), catalog: () => providerCatalog.read(), paseoHome, tight: async () => !governor.allowsBackground(),
    windowMs: async () => activeWindowMs(await store.snapshot()), agent: () => agentSettings.role("overseer"),
    // Compass's digest block (compass-without-the-overseer): built only with the digest, only when a note is live.
    filters: async () => filterOf((await filtersNow()).view)?.name ?? null,
    compass: async () => {
      const notes = await gate("compass:show") ? await compass?.digest() ?? [] : [];
      if (!notes.length) return [];
      const read = (await morningBrief?.planView().catch(() => null))?.read ?? null;
      const plan = read ? `This week's plan: ${read.title ?? "untitled"}, ${read.items} items${read.withoutIssue ? `, ${read.withoutIssue} without an issue` : ""}` : null;
      return plan ? [plan, ...notes] : notes;
    },
    // Harness override only (isolated test daemons): "provider/model" wins over Settings -> Agents.
    provider: process.env.FOLLOW_UP_OVERSEER_PROVIDER || undefined,
    // Starts the run and answers at once (a tool call shares the plugin RPC timeout); the current ranking comes along.
    rerank: async () => {
      if (!ranker) throw new Error("The ranker isn't ready yet.");
      const { started } = ranker.start({ trigger: "overseer" });
      const titles = new Map((await overseer!.workstreams()).map(w => [w.workspaceId, w.title]));
      const current = (await priorityStore.read()).filter(p => p.by === "ranker").slice(0, 5).map(p => ({ title: titles.get(p.workspaceId) ?? p.workspaceId, score: p.score, reason: p.reason }));
      return { started, current, next: `${started ? "Re-ranking started" : "A ranking is already running"}; it takes about a minute and Home updates by itself. Tell the developer that in one line, with the current top two or three if they asked what to work on.` };
    } });
  const overseerStatus = async () => {
    const [s, info] = await Promise.all([overseer!.state(), overseer!.agentInfo()]);
    // Labels from the last catalog Settings read (never fetched here: this is polled), so both surfaces say the same.
    const catalog = providerCatalog.peek();
    const runningModel = info.running?.model.replace(/^[^/]+\//, "") ?? "";
    const running = info.running ? { ...resolveRole(null, "overseer"), provider: info.running.provider, model: runningModel || null } : null;
    const model = running ? (runningModel ? roleSummary(running, labelsFor(running, catalog)) : `${providerName(running.provider, labelsFor(running, catalog).provider)} · Opus`) : null;
    const role = await agentSettings.role("overseer");
    const configured = roleSummary(role, labelsFor(role, catalog));
    return { enabled: await overseerOn(), agentId: s.agentId, workspaceId: s.workspaceId, startedAt: s.startedAt, generation: s.generation, error: s.error,
      model, restartWith: info.restart ? configured : null, configured };
  };
  handle(rpc.overseerStatusRpc, async () => { await requireReady(); return overseerStatus(); });
  handle(rpc.overseerStartRpc, async (_input, { paseo }) => { await requireReady(); seen(paseo); await overseer!.start(paseo as unknown as OverseerPaseo); return overseerStatus(); });
  // The Overseer's ask goes straight to it (Overseer.ask, not the queue): its images are sent from memory, never stored.
  handle(rpc.overseerAskRpc, async ({ text, images }, { paseo }) => { await requireReady(); seen(paseo); await overseer!.ask(paseo as unknown as OverseerPaseo, text, images?.map(i => ({ data: i.data, mimeType: i.mimeType }))); return overseerStatus(); });
  // An attached image's thumbnail in agent text: a Paseo attachment path only, read-only (readAttachmentImage).
  handle(rpc.attachmentImageRpc, async ({ src }) => readAttachmentImage(src));
  handle(rpc.imageSupportRpc, async ({ target }) => {
    await requireReady();
    const agentOf = (id: string | null | undefined) => id ? gateway.directory.cached(id) ?? null : null;
    if (target.kind === "provider") return imageSupport({ provider: target.provider });
    if (target.kind === "agent") return imageSupport(agentOf(target.agentId));
    if (target.kind === "workspace") {
      const w = (await store.snapshot()).workspaces.find(x => x.id === target.workspaceId);
      const main = agentOf(w?.mainAgentId) ?? ((await gateway.directory.read().catch(() => null))?.agents ?? []).map(r => r.agent).find(a => a.workspaceId === target.workspaceId && !a.archivedAt) ?? null;
      return imageSupport(main);
    }
    const s = await overseer!.state();
    const running = agentOf(s.agentId);
    if (running) return imageSupport(running);
    return imageSupport({ provider: (await overseer!.agentInfo()).configured.provider });
  });
  // Your questions and Catch up's More context: the question is recorded and answered at once, and goes through the
  // message queue (invariant 36) to an agent that has context_reply (an-ask-goes-only-to-an-agent-that-can-answer-it):
  // about a card, the card's workspace's main agent; a free question, the agent named (/ask's chat) or the main agent.
  // Asking may wake it: the developer asked, the one exception to never-wake (invariant 1).
  const askAgent = async (input: { workspaceId?: string | null; agentId?: string | null; cardKey?: string | null; card?: string; target?: "agent" | "overseer"; ask: string; via?: ContextVia; parentId?: string | null }, by: string, caller: string | null, images: ImageUpload[] | undefined) => {
    // The worker's own snapshot, never a daemon read (an-ack-never-waits).
    const state = await store.snapshot();
    let to: { agentId: string; workspaceId: string | null };
    if (input.cardKey) {
      const w = input.workspaceId ? state.workspaces.find(x => x.id === input.workspaceId) : undefined;
      const r = contextRecipient(w, caller);
      if ("error" in r) throw new Error(r.error);
      to = { agentId: r.agentId, workspaceId: input.workspaceId ?? null };
    } else {
      const r = questionRecipient(state.workspaces, input, caller);
      if ("error" in r) throw new Error(r.error);
      to = r;
    }
    const parent = input.parentId ? await contextRequests.get(input.parentId) : null;
    return withImages(images, async refs => {
      const out = await contextRequests.ask({ workspaceId: to.workspaceId, agentId: input.agentId ?? to.agentId, cardKey: input.cardKey ?? null, card: input.card ?? "", target: "agent", ask: input.ask,
        via: caller ? "tool" : input.via ?? (input.cardKey ? "more" : "field"), parentId: input.parentId ?? null }, by, to.agentId);
      if (out.fresh) enqueueMessage(to.agentId, out.request.cardKey ? agentContextPrompt(out.request) : agentQuestionPrompt(out.request, parent), out.request.id, by, refs);
      return out;
    });
  };
  handle(rpc.contextAskRpc, async (input, context) => {
    await requireReady();
    const actor = actorOf(context);
    const { images, ...ask } = input;
    const out = await askAgent(ask, actorBy(actor), actor.kind === "agent" ? actor.agentId : null, images);
    return input.target === "overseer" ? { ...out, note: "More context always asks the card's own main agent, which can answer on the card; the Assistant can't, so target is ignored." } : out;
  });
  // What happens to a question after it is asked (Your questions): every act is the developer's click or an agent's
  // confirmed question_action, by the same path; an agent's never reads the answer for the developer.
  handle(rpc.questionActionRpc, async ({ id, action, text, images }, context) => {
    await requireReady();
    const actor = actorOf(context);
    const by = actorBy(actor);
    const r = await contextRequests.get(id);
    if (!r) throw new Error(`No question ${id}. It may have expired (questions are kept 30 days).`);
    // Agents act on others, not themselves (invariant 4): the asked agent answers with context_reply, nothing more.
    if (actor.kind === "agent" && actor.agentId === r.askedOf) throw new Error("This question was asked of you: answer it with context_reply; what happens to it next is the developer's call.");
    // The developer's chat was on screen when a chat question's answer landed (client/chat-seen.tsx): read.
    if (action === "seen") {
      if (actor.kind === "agent") throw new Error("Only the developer's screen reads an answer as seen.");
      return { request: await contextRequests.seen(id) };
    }
    if (action === "read" || action === "done") return { request: await contextRequests.done(id, by) };
    if (action === "withdraw") {
      const request = await contextRequests.withdraw(id, by);
      // A message still queued is dropped; one already out stays (its answer, if any, is in the chat).
      if (r.askedOf) await queue.cancel(`message:${r.askedOf}:${id}`, "The question was withdrawn.").catch(() => undefined);
      return { request };
    }
    if (action === "reply") {
      if (!text) throw new Error("Reply needs text: the follow-up question.");
      if (r.state === "asking") throw new Error("This question is still asking; wait for its answer, or withdraw it.");
      const out = await askAgent({ workspaceId: r.workspaceId, agentId: r.askedOf, ask: text, via: r.via === "slash" ? "slash" : "field", parentId: r.id }, by, actor.kind === "agent" ? actor.agentId : null, images);
      const request = by === "developer" ? (await contextRequests.read(id)) ?? r : r;
      return { request, reply: out.request };
    }
    // Make a task: update_obligation's server path, owned by the agent that answered, the Q&A as its note.
    if (r.task) return { request: r, taskId: r.task.id };
    if (r.state === "asking" || r.state === "withdrawn") throw new Error("Make a task needs an answer first.");
    if (!r.workspaceId || !r.askedOf) throw new Error("This question has no workspace to hold a task.");
    const { title, note } = questionTask(r);
    const result = await store.mutate(state => {
      const w = state.workspaces.find(x => x.id === r.workspaceId && x.enable_tracking);
      if (!w) throw new Error("Follow-up no longer tracks this question's workspace, so it can't hold a task.");
      const obligation = updateObligation(w, { title, status: "pending", note, caller: r.askedOf!, new: true });
      syncTaskQuestions(w, Date.now());
      changed(w); return { workspaceId: w.id, taskId: obligation.id };
    });
    void engine.nudge(result.workspaceId);
    return { request: await contextRequests.tasked(id, result.taskId, by), taskId: result.taskId };
  });
  // Built when read (a-derived-view-is-built-when-read), from state the worker holds: no daemon request but the
  // directory's cached workspace list.
  handle(rpc.catchUpDeckRpc, async () => {
    await requireReady();
    const [state, list, paseoList, priorities, settings, context] = await Promise.all([store.snapshot(), inbox.list(), paseoWorkspaces(), priorityStore.read(), inboxSettings(), contextRequests.list()]);
    const tracked = state.workspaces.filter(w => w.enable_tracking);
    const byId = new Map(tracked.map(w => [w.id, w]));
    const model = buildHome({ rows: list.rows, tracked, paseo: paseoList, now: Date.now(), sort: (settings as { home_sort?: SortMode }).home_sort, priorities, questions: context });
    // The deck Home deals (invariant 249): Display's arrangement, so under a filter only what it keeps, and how many wait outside.
    const view = parseHomeView((settings as { home_view?: unknown }).home_view);
    const byPaseo = new Map(paseoList.map(w => [w.id, w]));
    const arranged = arrangeHome(model, view, id => byPaseo.get(id));
    const unread = questionsByWorkspace(context);
    const cards = deckCards({ model: { groups: arranged.byGroup }, ...needsSource(list.rows, id => byId.get(id), Date.now(), id => unread.get(id)?.unread ?? []) });
    return { filter: filterOf(view), outsideFilter: arranged.outsideFilter, cards: cards.map(c => {
      const r = contextFor(context, { workspaceId: c.s.workspaceId, cardKey: c.key });
      return { key: c.key, kind: c.kind, workspaceId: c.s.workspaceId, agentId: c.s.agentId, title: c.s.title, line: c.s.line, questionId: c.questionId ?? null,
        item: c.item && "title" in c.item ? String((c.item as { title?: unknown }).title ?? "") || null : null, context: r ? { id: r.id, state: r.state, target: r.target } : null };
    }) };
  });
  // The daily message (invariant 323): the file the row, the card and daily_message read; opened marks it host-wide.
  // An agent (daily_message) reads the headline and title as the app draws them (#884, invariant 904): the stored words
  // plus what waits on the developer now (`liveDay`, the pill's number from `needsNow`). The app reads the stored words
  // and adds its own count, every host's (invariant 402), where it draws them.
  handle(rpc.dailyMessageRpc, async (_input, context) => {
    await requireReady();
    const [file, clock] = await Promise.all([dailyMessageStore.read(), briefClock()]);
    const signal = daySignal(file.message, file.seenAt, Date.now(), clock.timeZone);
    const needs = actorOf(context).kind === "agent" && file.message ? await homeNeedsNow() : 0;
    return { message: file.message && liveDay(file.message, needs), signal: signal && { ...signal, line: withNeeds(signal.line, needs) }, seenAt: file.seenAt, timeZone: clock.timeZone, running: !!dailyMessages?.isRunning(), lastRegenAt: file.lastRegenAt };
  });
  // The Needs-you number the pill shows (useHomeCounts: Display's arrangement, raised issues in Needs you), built when read.
  const homeNeedsNow = async (): Promise<number> => {
    const [state, list, paseoList, priorities, settings, context, queue] = await Promise.all([store.snapshot(), inbox.list(), paseoWorkspaces(), priorityStore.read(), inboxSettings(), contextRequests.list(), nobodyOnIt().catch(() => undefined)]);
    const raised = raisedLeads(countedAlerts(await homeAlerts().catch(() => [])), queue?.needs ?? []);
    const model = buildHome({ rows: list.rows, tracked: state.workspaces.filter(w => w.enable_tracking), paseo: paseoList, now: Date.now(), sort: (settings as { home_sort?: SortMode }).home_sort, priorities, questions: context, raised: raised.length });
    const byPaseo = new Map(paseoList.map(w => [w.id, w]));
    return needsNow(model, parseHomeView((settings as { home_view?: unknown }).home_view), id => byPaseo.get(id));
  };
  // The row's signal on the home feed: today's title, the dot, and whether a build runs (its key moves with each).
  const daySignalNow = async () => {
    const [file, clock] = await Promise.all([dailyMessageStore.read(), briefClock()]);
    const s = daySignal(file.message, file.seenAt, Date.now(), clock.timeZone);
    const running = !!dailyMessages?.isRunning();
    return s ? { ...s, running, key: `${file.message!.createdAt}|${file.seenAt ?? ""}|${running}` } : running ? { line: "", dot: false, running, key: "running" } : null;
  };
  handle(rpc.dailyMessageSeenRpc, async () => { await requireReady(); return dailyMessages!.seen(); });
  handle(rpc.regenerateDayRpc, async (_input, context) => { await requireReady(); return dailyMessages!.regenerate(actorOf(context).kind === "agent" ? "agent" : "developer"); });
  handle(rpc.contextListRpc, async ({ workspaceId, state, query }) => {
    const all = await contextRequests.list(workspaceId ? { workspaceId } : {});
    return { requests: state || query ? questionHistory(all, { filter: state, query }).reverse() : all };
  });
  // Paseo 0.17's own PR watch (subscribe_change_request): named only for PRs Follow-up can't see. No feature flag says
  // it's there; server_info's version does, read from the connection's last hello (no request).
  const hostVersion = async () => { try { return String(((await withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.())) as { version?: unknown } | null)?.version ?? ""); } catch { return ""; } };
  handle(rpc.waitForChecksRpc, async (input, { paseo }) => {
    if (!input.cancel) { const off = githubOffNow(); if (off) return githubOffChecksAnswer(off, input.prs); }
    await requireReady();
    return waitForChecksAnswer(input, {
      state: () => store.snapshot(), watches: checkWatches, nudge: id => engine.nudge(id), hostVersion, githubOff: () => github.off(),
      register: (repo, number) => handlers.get(rpc.registerPrRpc.name)!.run({ agentId: input.agentId, repo, number, stack: prKeyOf(repo, number) }, { paseo } as PluginHandlerContext) as Promise<unknown>,
    });
  });
  // note_question: only a tracked workspace's main agent or contributor has a board to put it on (questionRecipient's
  // rule, without the "never the caller": here the caller is the one asked).
  handle(rpc.noteQuestionRpc, async ({ agentId, question, answer }) => {
    await requireReady();
    const w = (await store.snapshot()).workspaces.find(x => x.enable_tracking && !x.archived && (x.mainAgentId === agentId || x.contributorAgentIds?.includes(agentId)));
    if (!w) throw new Error("Follow-up doesn't track this workspace, so there is no Your questions to put it on. Just answer in chat.");
    const { request, already } = await contextRequests.note({ workspaceId: w.id, agentId, question, ...(answer ? { answer } : {}) });
    // One call (note-question-takes-the-answer): with the answer it is settled now; without, the reply says how to hand it in.
    return request.state === "answered" && answer ? { requestId: request.id, already, answered: true } : { requestId: request.id, already, next: noteQuestionNext(request.id) };
  });
  handle(rpc.contextReplyRpc, async ({ agentId, requestId, text }) => {
    await requireReady();
    await contextRequests.reply(requestId, agentId, text);
    return { ok: true };
  });
  handle(rpc.overseerRestartRpc, async (_input, { paseo }) => { await requireReady(); seen(paseo); await overseer!.restart(paseo as unknown as OverseerPaseo); return overseerStatus(); });
  // The provider catalog for Settings -> Agents: read only when that screen asks, cached ten minutes.
  const providerCatalog = new ProviderCatalog(async () => {
    const paseo = api;
    if (!paseo) throw new Error("Paseo isn't connected yet");
    // Paseo discovers providers lazily: on the first read they're still loading, so wait a little for them.
    const snapshot = await paseo.providers.snapshot() as unknown as { entries?: { status?: string }[] };
    if (!snapshot.entries?.some(e => e.status === "loading")) return snapshot as Awaited<ReturnType<CatalogSource>>;
    return await paseo.providers.waitForReady({ timeoutMs: 8000 }).catch(() => snapshot) as unknown as Awaited<ReturnType<CatalogSource>>;
  });
  // A helper left on its default runs on a provider Paseo has (shared/job-rows.ts runnableRole): the last catalog read.
  // Reading a role never waits on Paseo (an-ack-never-waits-on-the-disk's rule for RPCs: overseer-status, Compass): with
  // no catalog yet it starts one read in the background (cached ten minutes) and keeps the default meanwhile. Never polled.
  agentSettings.catalog = async () => { const last = providerCatalog.peek(); if (!last && api) void providerCatalog.read().catch(() => undefined); return last; };
  // What the last session on each provider said it takes (Paseo 0.21+), for Settings -> Agents and agent_settings.
  const seenCapabilities = new SessionCapabilities(join(directory, "provider-capabilities.json"));
  /** A provider's name as Paseo's catalog shows it ("Pi"), from the last read; its id before one. */
  const providerLabel = (provider: string) => providerCatalog.peek()?.providers.find(p => p.id === provider)?.label ?? provider;
  const agentSettingsView = async (catalog: boolean, fresh = false): Promise<AgentSettingsView> => {
    // The catalog first, so the roles show what runs (a default on a provider Paseo lacks moves: runnableRole).
    const cat = catalog ? await providerCatalog.read(fresh) : null;
    const [{ invalid }, roles] = await Promise.all([agentSettings.load(), agentSettings.all()]);
    // Which providers read Follow-up's instructions from a tool: what their last session said (Paseo 0.21+), else
    // Paseo's config (a generic ACP agent has the developer's own id). And what their Paseo tool policy blocks.
    const config = cat ? await paseoConfig() as Parameters<typeof isAcp>[1] : null;
    const shown = cat ? { ...cat, providers: cat.providers.map(p => ({ ...p, ...seenCapabilities.row(p.id, config), base: baseProvider(p.id) })) } : null;
    // The same lines Settings draws under the rows, for the agent_settings tool (agent parity).
    const notes = shown ? providerNotes(shown.providers, roles.about.provider) : undefined;
    // Providers whose last session got none of Follow-up's tools, with why: Home's notice, and agents (agent parity).
    return { notes, toolsOff: seenCapabilities.toolsOff(providerLabel), roles: Object.values(roles).map(r => ({ ...r, summary: roleSummary(r, labelsFor(r, cat)) })), invalid, catalog: shown, wait: await currentWait(), outsideRuns: await outsideRuns.status(), agentMessagesPerHour: await agentSettings.agentMessagesPerHour() };
  };
  // What's new and Settings -> General. Follow-up's own install comes from Paseo's plugin list, read once per worker.
  const versions = new VersionsStore(directory);
  const updatesStore = new UpdatesStore(directory);
  let self: Promise<SelfInstall & { name: string | null; notes: ReleaseNote[]; releases: string | null }> | null = null;
  const selfInstall = () => self ??= pluginList.read().then(rows => describeSelf((rows ?? []) as unknown as Parameters<typeof describeSelf>[0])).then(async row => {
    const pkg = row.path ? await readPackage(row.path) : { version: null, name: null, notes: [], releases: null };
    const version = pkg.version ?? row.version;
    if (!version) throw new Error("Paseo's plugin list doesn't show Follow-up's version yet.");
    // Fresh or existing comes from setup's own record, decided once before anything else wrote state.
    const existing = await onboarding.init().then(f => f.install === "existing", () => true);
    await versions.started(version, existing).catch(() => undefined);
    return { ...row, version, name: pkg.name, notes: pkg.notes, releases: pkg.releases };
  }).catch(error => { self = null; throw error; });
  // Record the version at start (in the background), so "Updated to X 2h ago" counts from the reload, not first view.
  void ready.then(() => selfInstall()).catch(() => undefined);
  const releaseNotesView = async (): Promise<ReleaseNotesView> => {
    const [me, file, updates] = await Promise.all([selfInstall(), versions.read(), updatesStore.read()]);
    return demoOverride(directory, "release-notes", releaseNotesViewSchema, { version: me.version, name: me.name ?? PLUGIN_NAME, installKind: me.installKind, previous: file.previous ?? null, updatedAt: file.startedAt ?? null, hostSeen: file.hostSeen ?? null, enable_whats_new: updates.enable_whats_new !== false, notes: me.notes, releases: me.releases });
  };
  handle(rpc.releaseNotesRpc, async () => releaseNotesView());
  handle(rpc.whatsNewSeenRpc, async ({ version }) => { await versions.seen(version); return releaseNotesView(); });
  // Settings -> General: see server/updater.ts. The registry snapshot lives in registry.json; installs run detached.
  const registry = new RegistryChecker({ packageName: "paseo-follow-up", fetch: (url, init) => fetch(url, init),
    load: () => readFile(join(directory, "registry.json"), "utf8").then(t => JSON.parse(t) as RegistrySnapshot, () => null),
    save: snap => writeFileAtomic(join(directory, "registry.json"), JSON.stringify(snap)) });
  const watchdogLock = join(directory, "update-watchdog.lock");
  // Only the isolated update harness sets this: short quiet window and probation, so a rollback shows in minutes.
  const fastUpdates = process.env.FOLLOW_UP_UPDATES_FAST === "1";
  const lockAlive = async (path: string) => {
    const lock = await readFile(path, "utf8").then(t => JSON.parse(t) as { pid?: number }, () => null);
    if (!lock?.pid) return false;
    try { process.kill(lock.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  };
  const installerAlive = () => lockAlive(watchdogLock);
  const busyNow = async (fresh: boolean) => {
    const busy: Busy[] = [];
    const rows = await gateway.directory.read(fresh ? { fresh: "agents" } : {});
    const agents = busyAgents(rows.agents.map(({ agent }) => ({ status: agent.status, archivedAt: agent.archivedAt, hasFollowTools: true })));
    if (agents) busy.push({ kind: "agent", count: agents });
    if (ranker?.isRunning()) busy.push({ kind: "ranker" });
    else if (aiJobs.active > 0) busy.push({ kind: "about" });
    const state = await store.snapshot();
    const prActions = state.workspaces.reduce((n, w) => n + w.prActions.filter(a => a.state === "sending").length, 0);
    const repairs = state.workspaces.reduce((n, w) => n + w.batches.filter(b => b.state === "sending").length, 0);
    if (prActions) busy.push({ kind: "pr-action", count: prActions });
    if (repairs) busy.push({ kind: "repair", count: repairs });
    return busy;
  };
  const watchdogTiming = fastUpdates ? { timing: { probationMs: 60_000, loadTimeoutMs: 45_000, watchEveryMs: 5_000 } } : {};
  /** Writes the installer and starts it detached, with its job in the environment (it carries the daemon password). */
  const startWatchdog = async (job: Record<string, unknown>, to: string) => {
    const script = join(directory, "update-watchdog.mjs");
    await writeFile(script, watchdogSource, { mode: 0o600 });
    const env = { ...process.env, FOLLOW_UP_UPDATE_JOB: JSON.stringify({ ...job, directory, clientEntry: clientEntry(), daemon: await daemonOptions(), auth: { home: paseoHome, ...await daemonPasswords() }, ...watchdogTiming }) };
    const child = spawn(process.execPath, [script], { detached: true, stdio: "ignore", env });
    child.unref();
    await writeFile(watchdogLock, JSON.stringify({ pid: child.pid, to }), { mode: 0o600 });
  };
  const updater = new Updater({
    directory, read: () => updatesStore.read(), defaultMode: () => onboarding.init().then(f => f.install === "fresh" ? "auto" as const : "notify" as const, () => "notify" as const), write: next => updatesStore.write(next), self: () => selfInstall(), registry,
    changelog: (tarball, integrity) => tarballChangelog({ fetch: (url, init) => fetch(url, init), tarball, integrity }),
    provenance: version => checkProvenance({ fetch: (url, init) => fetch(url, init), registry: registryUrl(), name: "paseo-follow-up", version }),
    busy: busyNow,
    installerAlive,
    onChecked: r => r.ok ? jobRuns().ok("updates", r.nextAt) : jobRuns().fail("updates", r.error, r.nextAt),
    spawn: async job => {
      if (await installerAlive()) return false;
      // A registry install switches to npm (invariant 468): the installer needs the package and where its settings live.
      const switching = job.registry !== undefined ? { packageName: "paseo-follow-up", settingsRoot: join(paseoHome, "plugin-settings") } : {};
      await startWatchdog({ ...job, ...switching, pluginId: (await selfInstall()).id ?? PLUGIN_ID }, job.to);
      return true;
    },
    log: message => console.warn(message),
    timing: fastUpdates ? { quietMs: 90_000, probationMs: 60_000 } : undefined,
  });
  // 2.0's one-time move from 1.x's plugin id (server/plugin-move.ts; the move itself runs in update-watchdog.mjs).
  const pluginMove = new PluginMove({
    directory, self: () => selfInstall(), busy: busyNow,
    // A 1.x installer (#61) on probation for this version holds the old directory's lock; moving now would look to it
    // like Follow-up vanished, and it would roll back.
    installerAlive: async () => await installerAlive() || await lockAlive(join(dataDirs(paseoHome).legacy, "update-watchdog.lock")),
    spawn: async job => {
      if (await installerAlive()) return false;
      await startWatchdog({ kind: "move", ...job, packageName: "paseo-follow-up", settingsRoot: join(paseoHome, "plugin-settings") }, job.version);
      return true;
    },
    quietMs: fastUpdates ? 90_000 : undefined,
  });
  // A worker that couldn't start never moves: under probation it is rolled back, and a later good start moves.
  const evaluateMove = () => stopped || loadError ? Promise.resolve() : pluginMove.evaluate().catch(() => undefined);
  // the-hosts-card-updates-every-host-to-one-version (invariant 493): what the app last saw of every host, for
  // updates_status's `hosts` and the card's "when last seen"; null with one host.
  const hostsSeen = new HostsSeenStore(directory);
  void hostsSeen.load();
  const updatesView = async (): Promise<UpdatesView> => demoOverride(directory, "updates", updatesViewSchema, { ...await updater.view(), move: await pluginMove.view().catch(() => null), hosts: await hostsSeen.read().catch(() => null) });
  // The new worker reports in for the installer's probation once it is ready, with the reason if it couldn't start.
  void ready.then(async () => {
    const me = await selfInstall();
    const fields = { version: me.version, at: Date.now(), error: loadError ? String(loadError).slice(0, 300) : null };
    const beat = JSON.stringify(fields);
    await writeHeartbeat(join(directory, "heartbeat.json"), fields);
    // A 1.x installer on probation reads the old directory's heartbeat; can go in the release after 2.0.0.
    try { writeLegacyHeartbeat(paseoHome, beat); } catch { /* no 1.x directory, or not writable: nothing watches it */ }
    if (!stopped) await updater.start();
    await evaluateMove();
  }).catch(() => undefined);
  handle(rpc.updatesRpc, async ({ check }) => {
    if (check) await updater.check(check).catch(() => undefined);
    return updatesView();
  });
  handle(rpc.setUpdatesRpc, async ({ mode, channel, enable_whats_new }) => { await updater.setSettings({ mode, channel, enable_whats_new }); return updatesView(); });
  handle(rpc.hostsSeenRpc, async input => { await hostsSeen.set(input); return { ok: true }; });
  handle(rpc.installUpdateRpc, async ({ version, anyway }) => { await updater.install(version, !!anyway); return updatesView(); });
  handle(rpc.retryMoveRpc, async () => { await pluginMove.retry(); return updatesView(); });
  handle(rpc.dismissUpdateNoticeRpc, async ({ id }) => { await updater.dismiss(id); return updatesView(); });
  handle(rpc.agentSettingsRpc, async ({ catalog, fresh }, { paseo }) => { await requireReady(); seen(paseo); return agentSettingsView(!!catalog, !!fresh); });
  handle(rpc.setAgentSettingRpc, async ({ role, entry, agent_messages_per_hour: perHour }, { paseo }) => {
    await requireReady(); seen(paseo);
    if (role && entry !== undefined) await agentSettings.save(role, entry);
    if (perHour !== undefined) await agentSettings.setAgentMessagesPerHour(perHour);
    return agentSettingsView(true);
  });
  // The developer's timezone, reported by their Follow-up client: an agent's "tonight"/"tomorrow" snooze resolves in it,
  // not on this host's clock (often UTC). Kept across restarts; the last client to report wins.
  // A part of the workspace view a client's boundary left out (invariant 266): appended to client-drops.jsonl, capped.
  // Replies at once; the version read waits on the daemon, so the write runs after.
  handle(rpc.clientDropRpc, async drop => {
    void selfInstall().then(m => m.version, () => null).then(version => recordDrop(join(directory, "client-drops.jsonl"), drop, version)).catch(() => undefined);
    return { ok: true };
  });
  handle(rpc.clientTimeZoneRpc, async ({ timeZone }) => {
    if (!isTimeZone(timeZone)) return { ok: false };
    if (timeZone !== clientTimeZone) { clientTimeZone = timeZone; await writeFile(timeZonePath, JSON.stringify({ timeZone }), { mode: 0o600 }).catch(() => undefined); }
    return { ok: true };
  });
  // "Show Progress runs": off drops every Progress item at the next tick (the reader returns nothing), on reads again.
  // The big features' switches (invariant 242): one read and one write for Settings, the usage page and set_feature.
  handle(rpc.featuresRpc, async () => ({ features: await features.states() }));
  handle(rpc.setFeatureRpc, async ({ id, on }, { paseo }) => { await requireReady(); seen(paseo); return { features: await features.set(id, on) }; });
  features.onSet((id, on) => {
    // Progress runs: the engine's reader holds its own copy of the switch.
    if (id === "progress") { outsideRuns.enabled = on; void engine.nudge(); }
    if (id === "compass") void sourceSetup?.switchSet().catch(() => undefined);
    if (id === "task-links") { taskLinksOn = on; void store.snapshot().then(writeScopes).catch(() => undefined); }
    void writeBriefState().catch(() => undefined);
    feeds.home();
  });
  handle(rpc.setOutsideRunsRpc, async ({ progress }, { paseo }) => { await requireReady(); seen(paseo); await agentSettings.setOutsideRuns(progress); outsideRuns.enabled = progress; void engine.nudge(); return agentSettingsView(true); });
  handle(rpc.setWaitRpc, async ({ enable_wait }, { paseo }) => { await requireReady(); seen(paseo); await agentSettings.setWait(enable_wait); return agentSettingsView(true); });
  handle(rpc.overseerActRpc, async ({ agentId, tool, args }, { paseo }) => {
    await requireReady(); seen(paseo);
    if (!(OVERSEER_TOOLS as readonly string[]).includes(tool)) throw new Error(`Unknown Assistant tool ${tool}.`);
    return overseer!.act(paseo as unknown as OverseerPaseo, agentId, tool as OverseerTool, args);
  });
  // New (server/dispatch.ts, docs/dispatch.md): start work from a Linear issue, a GitHub issue or PR, a link or the
  // developer's words. Linear is read through mcpproxy only when New asks (new-reads-nothing-while-closed).
  const linearIssues = new LinearIssues(undefined, Date.now);
  const baseCache = new Map<string, { at: number; value: Promise<string | null> }>();
  const dispatchProjects = async (): Promise<DispatchProject[]> => {
    const rows = await gateway.directory.projects(60_000);
    // a-source-names-its-own-repo-and-holder: the repository is the project's remote key, else its checkout's origin.
    return Promise.all(rows.map(async p => ({ id: p.projectId, name: p.projectCustomName || p.projectDisplayName, repo: await gitProjectRepo({ kind: p.projectKind, key: p.projectKey, path: p.projectRootPath }), worktree: p.projectKind === "git", path: p.projectRootPath })));
  };
  const linkedOf = async () => Object.entries((await linkedStore.read()).workspaces);
  // a-taken-issue-is-not-a-suggestion: the one "which live workspace has this issue" map (shared/issue-workspace.ts):
  // a link or a tracked PR whose branch or title names the key. Built per read from state already in hand.
  const issueHolders = async () => {
    const [state, linked] = await Promise.all([store.snapshot(), linkedOf()]);
    const latest = (w: (typeof state.workspaces)[number]) => [w.mainWorkAt ?? "", ...w.batches.map(b => b.activityAt ?? b.sentAt ?? b.createdAt)].reduce((a, b) => b > a ? b : a, "");
    return issueWorkspaces({
      workspaces: state.workspaces.map(w => ({ id: w.id, title: w.title, archived: w.archived, enable_tracking: w.enable_tracking, activityAt: latest(w), prs: w.prs })),
      // Every linked item's key (a-source-names-its-own-repo-and-holder): a GitHub issue or a link is held like a Linear key.
      links: linked.map(([id, l]) => [id, l.items.flatMap(i => i.key ? [i.key] : [])] as const),
    });
  };
  // New's view of it: each holder with the project it's in (Paseo's directory, cached), for resolveWhere.
  const takenIssues = async () => {
    const [holders, rows] = await Promise.all([issueHolders(), gateway.directory.read().catch(() => null)]);
    const projectOf = new Map((rows?.workspaces ?? []).map(w => [w.id, (w as { projectId?: string | null }).projectId ?? null]));
    return new Map([...holders].map(([key, h]) => [key, { ...h, projectId: projectOf.get(h.workspaceId) ?? null }]));
  };
  const dispatchStore = new DispatchStore(directory);
  const dispatcher = new DispatchService({
    featureGate: id => gate(id),
    store: dispatchStore,
    // Compass's suggestions for New's My issues and `{why}` (compass is set before New is ever opened).
    compass: async () => compass && await gate("compass:show") ? compass.suggestions() : [],
    images: imageStore,
    linear: linearIssues,
    github: async (kind, repo, number) => {
      const j = await withGithub({ path: "linked" }, () => githubApi().rest(repo, `repos/${repo}/${kind === "pr" ? "pulls" : "issues"}/${number}`)) as { title?: unknown; body?: unknown; state?: unknown; merged_at?: unknown } | null;
      if (!j || typeof j.title !== "string") return null;
      return { title: j.title, body: typeof j.body === "string" ? j.body : null, state: j.merged_at ? "merged" : typeof j.state === "string" ? j.state : null };
    },
    projects: dispatchProjects,
    // Team -> project -> workspaces that took an issue of that team (linked, or named by the record itself): where the
    // developer already starts that team's work (learnedTeams, D-P3-4).
    learned: async () => {
      const [rows, file, state] = await Promise.all([gateway.directory.read().catch(() => null), linkedStore.read(), store.snapshot()]);
      const projectOf = new Map((rows?.workspaces ?? []).map(w => [w.id, (w as { projectId?: string | null }).projectId ?? null]));
      return learnedTeams({
        linked: Object.entries(file.workspaces).map(([id, l]) => [id, l.items.filter(i => i.kind === "linear").map(i => i.key)] as const),
        records: state.workspaces.map(w => [w.id, workspaceRefs(w).map(r => r.raw)] as const),
        projectOf: id => projectOf.get(id), rejected: file.rejected,
      });
    },
    existing: async source => {
      const state = await store.snapshot();
      const live = (id: string) => state.workspaces.find(w => w.id === id && !w.archived) ?? null;
      // The project it's in (Paseo's directory, cached): a source already being worked on goes there (resolveWhere).
      const projectOf = async (id: string) => (await gateway.directory.read().catch(() => null))?.workspaces.find(w => w.id === id)?.projectId ?? null;
      const owner = source.kind === "pr" && source.repo && source.number ? prOwner(state, source.repo, source.number) : null;
      const w = owner ? live(owner.workspaceId) : null;
      const tracked = w ? { workspaceId: w.id, title: w.title, state: "tracked" as const, via: "pr" as const, projectId: await projectOf(w.id) } : null;
      return sourceHolder(source, await takenIssues(), () => tracked);
    },
    taken: takenIssues,
    // The repository's default branch (origin/HEAD), read from the checkout once an hour.
    defaultBase: async projectId => {
      const hit = baseCache.get(projectId);
      if (hit && Date.now() - hit.at < 3_600_000) return hit.value;
      const value = (async () => {
        const project = (await dispatchProjects()).find(p => p.id === projectId);
        if (!project?.worktree) return null;
        const out = await new Promise<string>((resolve, reject) => execFile("git", ["-C", project.path, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { timeout: 5_000 }, (error, stdout) => error ? reject(error) : resolve(String(stdout))));
        return out.trim().replace(/^origin\//, "") || null;
      })().catch(() => null);
      baseCache.set(projectId, { at: Date.now(), value });
      return value;
    },
    catalog: () => providerCatalog.read(),
    // The action's own agent, else New's default: Settings -> Agents -> New work, which is the Overseer's agent until
    // someone picks one ("Same as the Overseer").
    agent: async action => {
      const own = await agentSettings.role("dispatch").catch(() => null);
      const role = !own || own.same ? await agentSettings.role("overseer").catch(() => null) : own;
      const provider = action.agent?.provider ?? role?.provider?.split("/")[0] ?? "claude";
      const model = action.agent?.model ?? (action.agent?.provider ? null : role?.model ?? null);
      const mode = action.agent?.mode ?? (action.agent?.provider ? null : role?.mode) ?? (provider === "claude" ? "bypassPermissions" : null);
      const thinking = action.agent?.thinking ?? (action.agent?.provider ? null : role?.thinking ?? null);
      const selection = model ? `${provider}/${model}` : api ? await providerModel(api as unknown as OverseerPaseo, provider) : provider;
      return {
        config: { provider: selection, ...(mode ? { modeId: mode } : {}), ...(thinking ? { thinkingOptionId: thinking } : {}) },
        label: model ? `${provider} ${model}` : provider.charAt(0).toUpperCase() + provider.slice(1),
        picked: { provider, ...(model ? { model } : {}), ...(mode ? { mode } : {}), ...(thinking ? { thinking } : {}) }, isDefault: !action.agent,
      };
    },
    multiplicity: () => hostMultiplicity(),
    paseo: async () => api ? {
      workspaces: {
        create: o => (api!.workspaces as unknown as DispatchPaseo["workspaces"]).create(o),
        archive: id => (api!.workspaces as unknown as { ref(id: string): { archive(): Promise<unknown> } }).ref(id).archive(),
      },
    } : null,
    // The Overseer's own dispatch needs the developer's ask or approval, as start_workspace always did.
    gate: async (actor, key) => {
      if (actor.kind !== "agent" || !overseer) return null;
      const s = await overseer.state().catch(() => null);
      if (!s?.agentId || s.agentId !== actor.agentId || !api) return null;
      return overseer.newWorkspaceGate(api as unknown as OverseerPaseo, key);
    },
    afterCreate: async (record, source) => {
      if (!record.workspaceId) return;
      const ref = source.kind === "linear" ? source.key : source.url;
      if (ref) await linked.link(record.workspaceId, ref, { origin: "manual", by: record.by, title: source.title || null }).catch(() => undefined);
    },
    onChange: () => feeds.home(),
    log: line => console.warn(`[follow-up] ${line}`),
  });
  void ready.then(async () => {
    if (stopped || loadError) return;
    await dispatcher.start();
    // Pasted images no queue item or waiting dispatch references (a crash between saving and queueing) are removed.
    const removed = await imageStore.sweep([...queue.imageIds(), ...await dispatcher.imageIds()]);
    if (removed) console.warn(`[follow-up] removed ${removed} pasted image${removed === 1 ? "" : "s"} nothing referenced`);
    // Cards: an agent's spec link (set_spec, retired) becomes its `spec` card once; cards of workspaces gone from state go
    // with them, and copied media nothing references is removed.
    const state = await store.snapshot();
    const moved = await cards.migrateSpecs(state.workspaces.filter(w => w.spec?.source === "agent" && w.spec.url).map(w => ({ workspaceId: w.id, url: w.spec!.url!, title: w.spec!.title ?? null, by: w.spec!.by ?? null, at: w.spec!.at })));
    if (moved) console.warn(`[follow-up] moved ${moved} agent spec link${moved === 1 ? "" : "s"} into spec cards`);
    await cards.forget(new Set([...state.workspaces.map(w => w.id), ASSISTANT_CARDS]));
    await cards.sweep();
    // The workspace's copy of its card list, for cards shown before it existed (or a migrated spec card).
    for (const w of state.workspaces) if (w.shownCards?.length || (await cards.list(w.id)).cards.length) await stampCards(w.id);
  }).catch(() => undefined);
  // Settings -> Morning brief (server/morning-brief.ts): the queue's settings, the brief's clock and this week's plan
  // link. The plan reader is the ranker's (built below); the skill registry is imported once.
  // One store for the brief's settings and its sources (morning-brief.json).
  const morningBriefStore = new MorningBriefStore(directory);
  // The chat search follows the brief's Chat switch: a chat source turned off isn't searched.
  const chatAllowed = async () => {
    const g = await briefSources!.gate("chat");
    if (!g.on) throw new Error("Chat is off in Settings → Morning brief.");
    return g.allowed;
  };
  morningBrief = new MorningBrief({
    store: morningBriefStore, chat: mcpproxyChat({ allowed: chatAllowed }), env: () => process.env.FOLLOW_UP_PLAN_URL, deviceZone: () => clientTimeZone,
    readPlan: url => ranker!.readPlan(url),
    // The plan's items matched to issues and workspaces (the one predicate New reads): "14 items, 3 without an issue".
    lastRead: async () => {
      const p = (await ranker!.state()).planning;
      if (!p) return null;
      const holders = await issueHolders();
      const m = matchPlan(p.value.items, key => holders.get(key)?.workspaceId ?? null);
      return { url: p.url, at: p.at, title: p.value.title, items: p.value.items.length, withoutIssue: m.withoutIssue };
    },
    readPlans: async () => { if (await gate("compass:read")) await compass?.read("manual", { plans: true }); },
    onChange: () => feeds.home(), log: line => console.warn(line),
  });
  // The Morning brief's Linear queue (server/linear-queue.ts, docs/morning-brief.md): the whole queue swept each workday
  // morning through the same Linear reader, diffed against the last complete sweep. Its clock is the setting's zone,
  // else the developer's device's, else the host's; never a fixed one.
  const briefClock = () => morningBrief!.clock();
  linearQueue = new LinearQueue({
    store: new LinearQueueStore(directory),
    linear: linearIssues,
    settings: () => morningBrief!.settings(),
    clock: briefClock,
    // "Has a workspace" in the queue: the one predicate New and dispatch read (a-taken-issue-is-not-a-suggestion).
    workspaces: issueHolders,
    tight: () => !governor.allowsBackground(),
    onChange: () => feeds.home(),
    log: line => console.warn(line),
  });
  // The brief's one Since block (design §8): the queue's changes and what Compass heard, against the same stored point.
  handle(rpc.linearQueueRpc, async ({ filter, since, limit, open }) => {
    await requireReady();
    // Compass off: the queue screen shows what was kept and never sweeps a stale snapshot on open.
    const view = open && await gate("compass:read") ? await linearQueue!.open() : await linearQueue!.view({ filter, since, limit });
    return { ...view, compass: compass && await gate("compass:show") ? await compass.since(view.since).catch(() => null) : null };
  });
  handle(rpc.sweepQueueRpc, async ({ wait }, context) => { await requireReady(); if (!await gate("compass:read")) throw new Error(featureOffMessage("compass")); return linearQueue!.sweepNow(actorOf(context).kind === "agent" ? "agent" : "manual", wait === false ? 0 : undefined); });
  handle(rpc.briefSettingsRpc, async () => { await requireReady(); return morningBrief!.view(); });
  handle(rpc.setBriefSettingsRpc, async input => { await requireReady(); return morningBrief!.setQueue(input); });
  handle(rpc.briefPlanRpc, async ({ link }) => { await requireReady(); return link ? { ...await morningBrief!.planView(), preview: await morningBrief!.preview(link) } : morningBrief!.planView(); });
  handle(rpc.setBriefPlanRpc, async input => {
    await requireReady();
    const before = await morningBrief!.planUrl();
    const view = await morningBrief!.setPlan(input);
    // A new link: read it now in the background, so Settings shows its title and the next ranking has it.
    if (view.url && view.url !== before) void ranker!.readPlan(view.url).then(() => feeds.home(), () => undefined);
    return view;
  });
  // An alias of compass_find for one minor release (the plan's pickers moved into Compass's source editor).
  handle(rpc.briefChatSearchRpc, async ({ kind, query }) => { await requireReady(); if (!await gate("compass:read")) throw new Error(featureOffMessage("compass")); return compass!.find(kind, query); });
  handle(rpc.dispatchSourcesRpc, async ({ fresh, query }) => { await requireReady(); return dispatcher.sources({ fresh, query }); });
  handle(rpc.dispatchPreviewRpc, async (input, context) => { await requireReady(); seen(context.paseo); return dispatcher.preview(input, actorOf(context)); });
  handle(rpc.dispatchRpc, async (input, context) => { await requireReady(); seen(context.paseo); return dispatcher.dispatch(input, actorOf(context)); });
  handle(rpc.dispatchRecordsRpc, async () => { await requireReady(); return { records: await dispatcher.records() }; });
  handle(rpc.dispatchUndoRpc, async ({ dispatchId }, context) => { await requireReady(); seen(context.paseo); return dispatcher.undo(dispatchId); });
  handle(rpc.dispatchActionsRpc, async () => { await requireReady(); return dispatcher.actions(); });
  handle(rpc.setDispatchActionsRpc, async ({ change }, context) => { await requireReady(); return dispatcher.setActions(change as ActionChange, actorOf(context)); });
  handle(rpc.dispatchSettingsRpc, async () => { await requireReady(); return dispatcher.settings(); });
  handle(rpc.setDispatchSettingsRpc, async input => { await requireReady(); return dispatcher.setSettings(input); });
  overseer!.dispatcher = {
    preview: (input, actor) => dispatcher.preview(input as never, actor),
    dispatch: (input, actor) => dispatcher.dispatch(input as never, actor),
    projects: dispatchProjects,
  };
  // Summary: small model jobs through the shared runner, cached per workspace in about.json.
  // Every model call lands in the usage record (usage.jsonl, invariant 203); background jobs stop at the hourly
  // ceiling and while a Claude account is above its usage ceiling (Smart Session's meters).
  const aiJobs = new AiJobs({ concurrency: 1, logPath: join(directory, USAGE_FILE), generic: jobAgentRunner({ paseo: () => api as unknown as JobPaseo | null, directory }),
    usageAllows: async () => usageAllows((await usage.read()).accounts) });
  // The ranker behind Home's Priority sort (1.4.0-beta.0). Its provider, model and limits come from the ranker role
  // in Settings -> Agents. Inputs are read-only: Follow-up's state, mcpproxy, gh, the plan.
  const installKind = () => onboarding.init().then(f => f.install, () => null);
  // AI priority's unset value is the install's default (rankerEnabled), which the registry reads too.
  const rankerOn = () => gate("ranker:run");
  const rankerRole = async () => {
    const r = await agentSettings.role("ranker");
    return { provider: r.provider, model: r.model, thinking: r.thinking, dailyCap: r.dailyCap ?? RANKER_ROLE_DEFAULT.dailyCap, maxPromptChars: r.maxPromptChars ?? RANKER_ROLE_DEFAULT.maxPromptChars, cadenceMinutes: r.cadenceMinutes ?? RANKER_ROLE_DEFAULT.cadenceMinutes };
  };
  // Every outside source is gated by Settings -> Morning brief's switches (shared/brief-sources.ts).
  // Compass off closes every input at once (invariant 242): AI priority then ranks from Paseo alone.
  // Review requests (invariant 373): the Pull requests page's search, shared. The reader loads on the first ask, as
  // the page does (invariant 328), and with the feature off it reads GitHub alone, so there is one search, never two.
  const rankSources = liveRankSources(aiJobs, { reviews: async o => (await (await prInbox()).reviewRequests(o)).map(p => ({ repo: p.repo, number: p.number, title: p.title, url: p.url, author: p.author.login })), queue: linearQueue, gate: async id => await gate("compass:inputs") ? briefSources!.gate(id) : { on: false }, model: async () => { const r = await rankerRole(); return r.provider === "claude" ? r.model : null; } });
  ranker = new Ranker({ directory, jobs: aiJobs, priorities: priorityStore, role: rankerRole, enabled: rankerOn, tight: async () => !governor.allowsBackground(),
    workstreams: () => overseer!.workstreams(), planningUrl: () => morningBrief!.planUrl(), clock: briefClock,
    windows: async () => { const q = await morningBrief!.settings(); return { chatHours: q.chatHours, calendarDays: q.calendarDays }; },
    sources: { ...rankSources, asks: async () => await gate("compass:inputs") ? briefSources!.askedItems() : [], compass: async () => compass && await gate("compass:show") ? compass.forRanker() : [] } });
  // sources-need-no-proxy (server/source-hosts.ts): without mcpproxy, the servers the developer's own Claude Code
  // lists serve every outside read (Codex's and Pi's are listed, not read), through guarded jobs on this runner. Only servers turned on are read.
  const agentReader = new AgentReader({
    jobs: aiJobs, store: new SourceToolsStore(directory), run: liveRun,
    // Only the harnesses on in Paseo's provider settings: the last catalog read, else one read (cached ten minutes).
    harnesses: async () => enabledHarnesses(providerCatalog.peek() ?? (api ? await providerCatalog.read().catch(() => null) : null)),
    role: async () => { const r = await agentSettings.role("about"); return { provider: r.provider, model: r.model }; },
    wanted: async () => new Set(Object.entries((await morningBriefStore.read()).sources.on).filter(([id, on]) => on && id.startsWith("mcp:")).map(([id]) => id.slice(4))),
  });
  sourceDirectory().useAgent(agentReader);
  // The MCP endpoint the developer set (server/http-mcp.ts): tried before mcpproxy and the agent reader, in this worker.
  sourceDirectory().useHttp(new HttpMcpHost(async () => (await morningBriefStore.read()).sources.endpoint ?? null));
  // The brief's sources (server/brief-sources.ts): what the host has, the switches, each source's health, Retry.
  briefSources = new BriefSources({
    store: morningBriefStore, tools: sourceDirectory(), deviceZone: () => clientTimeZone,
    ranker: async () => { const s = await ranker!.state(); return { lastRunAt: s.lastRunAt, health: s.health, errors: s.errors }; },
    sweep: () => linearQueue!.lastSweep(),
    githubAccounts: () => githubApi().accounts(),
    probe: async id => {
      if (!await gate("compass:read")) throw new Error(featureOffMessage("compass"));
      if (id === "linear") { const r = await linearQueue!.sweepNow("manual"); if ("ok" in r && !r.ok) throw new Error(r.error ?? "The sweep failed."); return; }
      if (id === "github") { await rankSources.github({ fresh: true }); return; }
      if (id === "chat") { await rankSources.slack(Date.now() - 3_600_000); return; }
      if (id === "mail") { const now = Date.now(); await rankSources.mail!(now - 86_400_000, now); return; }
      if (id === "doc") { const r = await gate("compass:read") ? await compass?.read("manual") : null; if (r && !r.ok) throw new Error(r.error ?? "The last read failed."); return; }
      const now = Date.now();
      await rankSources.calendar!({ start: new Date(now).toISOString(), end: new Date(now + 86_400_000).toISOString(), timeZone: (await briefClock()).timeZone });
    },
    // Ask (server/ask.ts): the Summary's role, a fast model; the reads go through the same directory (tool-read only).
    ask: (server, opts) => askSource({ tools: sourceDirectory(), jobs: aiJobs, role: () => agentSettings.role("about") }, server, { ...opts, now: Date.now() }),
    tight: () => !governor.allowsBackground(),
    // Today's Ask items reach today's rank: the ranker's next tick (this loop) runs once, inside its cadence or not.
    onAsked: () => ranker?.markDue(),
    onChange: () => feeds.home(), log: line => console.warn(line),
  });
  // Setup by conversation (server/source-setup.ts, docs/morning-brief.md#setup-by-conversation): the Overseer's setup
  // tools. Nothing changes the developer's agent config without their Apply or an agent's confirmed plan (invariant 340).
  sourceSetup = new SourceSetup({
    store: new SourceSetupStore(directory), tools: sourceDirectory(), run: liveRun, reader: () => agentReader,
    sources: { view: opts => briefSources!.view(opts), check: opts => briefSources!.check(opts), set: change => setInputs(change), settled: () => briefSources!.settled() },
    timeZone: () => clientTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  // Nothing runs unset: a fresh install's Sources switch starts off (once); turning a source on turns it on.
  void installKind().then(kind => sourceSetup!.freshDefault(kind, async () => { await features.set("compass", false); })).catch(error => console.warn(`[follow-up] sources default: ${String((error as Error)?.message ?? error)}`));
  // Compass (server/compass.ts, docs/compass.md): its settings beside the brief's, its notes in compass.json. Extraction
  // runs on the Summaries role, only on a provider Follow-up can guard (Claude, Codex).
  compass = new Compass({
    settings: morningBriefStore, store: new CompassStore(directory), tools: sourceDirectory(), jobs: aiJobs,
    role: async () => { const r = await agentSettings.role("about"); return { provider: r.provider, model: r.model, thinking: r.thinking, label: providerName(r.provider) }; },
    clock: briefClock, sweepAt: async () => (await morningBrief!.settings()).sweepAt,
    index: async () => {
      // Summaries off (off-means-fully-off): a saved sentence stays on disk but reaches no job.
      const [rows, holders, aboutFile, linked] = await Promise.all([overseer!.workstreams(), issueHolders(), summariesOn().then(on => on ? aboutStore.read() : { entries: {} as Record<string, { gist?: string }> }), linkedOf()]);
      const titles = new Map(linked.map(([id, l]) => [id, l.items.flatMap(i => i.title ? [i.title] : [])]));
      return {
        workspaces: rows.map(w => ({ id: w.workspaceId, title: w.title, summary: aboutFile.entries[w.workspaceId]?.gist ?? null, branch: w.branch, linked: titles.get(w.workspaceId) ?? [], prs: [] })),
        issueWorkspace: key => holders.get(key.toUpperCase())?.workspaceId ?? null,
      };
    },
    // Each reader honours its input's switch in Settings -> Compass (a chat, docs or calendar server turned off isn't read).
    allowed: async recipeId => {
      if (recipeId === "chat") return chatAllowed();
      const g = await briefSources!.gate(recipeId);
      if (!g.on) throw new Error(`${recipeId === "doc" ? "Your docs are" : "Your calendar is"} off in Settings → Compass.`);
      return g.allowed;
    },
    tight: () => !governor.allowsBackground(), appOpen: () => appOpen(),
    issues: async () => (await linearQueue?.needs())?.issues ?? new Map(),
    // A Linear tracker place reads the sweep's own snapshot; a GitHub one, Follow-up's in-process GitHub reads.
    queue: async () => (await linearQueue?.snapshotIssues()) ?? [],
    github: { rest: (repo, path) => githubApi().rest(repo, path) },
    // Tell the agent (compass-reaches-an-agent-only-by-a-click): one queued message to the workspace's main agent.
    tell: async (workspaceId, text, by) => {
      const w = (await store.snapshot()).workspaces.find(x => x.id === workspaceId && !x.archived);
      if (!w?.mainAgentId) return null;
      enqueueMessage(w.mainAgentId, text, `compass-${randomUUID()}`, by === "developer" ? "developer" : by);
      return { agentId: w.mainAgentId };
    },
    // Plans come from Compass on arrival: this week's plan, its title read at once.
    onPlan: found => morningBrief!.recordPlan(found),
    onChange: () => { ranker?.markDue(); feeds.home(); }, log: line => console.warn(line),
  });
  // The daily message (server/daily-message.ts, docs/morning-brief.md#the-daily-message): the Overseer's page for today,
  // built from what the worker already holds; the chat read and its one fast-model call only when chat is on. A job,
  // never an Overseer turn (the-day-never-wakes-the-overseer); the card reaches its chat only while it is loaded.
  const dayGround = async (now: number): Promise<MessageGround> => {
    const [state, list, paseoList, priorities, settings, context, queue, kept, clock] = await Promise.all([store.snapshot(), inbox.list(), paseoWorkspaces(), priorityStore.read(), inboxSettings(),
      contextRequests.list(), nobodyOnIt().catch(() => undefined), ranker?.calendarToday(now).catch(() => null) ?? Promise.resolve(null), briefClock()]);
    const tracked = state.workspaces.filter(w => w.enable_tracking);
    const home = await homeAlerts().catch(() => []);
    const raised = raisedLeads(countedAlerts(home), queue?.needs ?? []);
    const model = buildHome({ rows: list.rows, tracked, paseo: paseoList, now, sort: (settings as { home_sort?: SortMode }).home_sort, priorities, questions: context, raised: raised.length });
    const since = lastWorkdayEnd(now);
    const merged = tracked.flatMap(w => w.prs.flatMap(p => p.snapshot?.state === "MERGED" && p.snapshot.mergedAt && Date.parse(p.snapshot.mergedAt) >= since
      ? [{ title: p.snapshot.title, number: p.number, repo: p.repo, url: p.snapshot.url, at: p.snapshot.mergedAt }] : []));
    const signed = list.rows.filter(r => r.signedOffAt && Date.parse(r.signedOffAt) >= since);
    const sources: string[] = []; const errors: string[] = [];
    // Since yesterday's Linear lines: the brief's own Since block (the queue's changes, what Compass heard).
    let linear: MessageGround["linear"] = [];
    if (linearQueue && await gate("compass:show")) {
      const view = await linearQueue.view({});
      if (view.status.sweptAt) {
        const heard = compass ? await compass.since(view.since).catch(() => null) : null;
        linear = sinceBlock({ since: view.since, changes: view.changes, counts: view.counts, compass: heard }, now, clock.timeZone, new Set((queue?.needs ?? []).map(n => n.key))).lines;
        if (view.status.last?.ok && zoned(Date.parse(view.status.sweptAt), clock.timeZone).day === zoned(now, clock.timeZone).day) sources.push("Linear");
      }
    }
    // Review requests: Follow-up's in-process GitHub reads (no model), gated like the ranker's.
    const failed: Record<string, string> = {};
    const reviews = await rankSources.github().then(r => { sources.push("GitHub"); return r; }, e => { if (!(e instanceof SourceOffError)) { errors.push(sourceErrorLine("GitHub", e)); failed[GITHUB_SOURCE] = errors[errors.length - 1]; } return []; });
    if (kept) sources.push("Calendar");
    // Each source that is on and what its read did (invariant 472): Settings -> Sources' own rows, which keep each read.
    const reads = briefSources ? briefReads((await briefSources.view({ check: false }).catch(() => null))?.sources ?? [], failed) : undefined;
    return { linear, merged, reviews, cleared: { line: signed.length ? `${signed.length} cleared on their own` : null, titles: signed.map(r => r.title).filter(Boolean).slice(0, 3) as string[] },
      needs: model.groups.find(g => g.id === "needs")?.items ?? [], others: model.groups.filter(g => g.id === "running" || g.id === "waiting").flatMap(g => g.items), nobody: queue?.needs ?? [], meetings: kept?.events ?? null, sources, readAt: sources.length ? new Date(now).toISOString() : null, errors, reads };
  };
  dailyMessages = new DailyMessages({
    store: dailyMessageStore, clock: briefClock, sweepAt: async () => (await morningBrief!.settings()).sweepAt, ground: dayGround,
    chat: async since => {
      // Chat off or unset (nothing-runs-unset): no read, so no model call either.
      if (!await gate("compass:inputs")) return null;
      const tool = await sourceDirectory().tool("chat", "messages").catch(() => null);
      if (!tool) return null;
      try {
        const messages = await rankSources.slack(since);
        return { label: chatLabel(tool.slice(0, tool.indexOf(":"))), candidates: messages.slice(0, ASK_CANDIDATES_MAX).map((m, i) => ({ id: `c${i + 1}`, where: m.where, who: m.who, text: m.text, at: m.at, url: m.url ?? null })) };
      } catch (e) { if (e instanceof SourceOffError || e instanceof NoSourceError) return null; throw e; }
    },
    pick: async (prompt, system, trigger) => {
      const r = await agentSettings.role("about");
      const out = await aiJobs.run({ name: "day-asks", outside: true, provider: r.provider, model: r.model ?? undefined, thinking: null, prompt, system, schema: askReplySchema, maxPromptChars: 30_000, maxOutputChars: 8_000, timeoutMs: 90_000, trigger: trigger === "morning" ? "background" : trigger });
      if (!out.ok) throw new Error(out.error);
      return out.value;
    },
    // Regenerate reads the sources again: the sweep goes out beside the chat read (one reader turn).
    again: () => [(async () => { if (linearQueue && await gate("compass:read")) await linearQueue.sweep("manual"); })().catch(() => undefined)],
    tight: () => !governor.allowsBackground(),
    onNewDay: m => { void briefClock().then(c => dayTimeline.sink(m, c.timeZone)).catch(() => undefined); },
    onChange: () => feeds.home(), log: line => console.warn(line),
  });
  // one-assistant-on-one-host (invariant 478): the app's side of the fleet. Facts for its choice, the choice itself
  // (this host's own Assistant steps aside when another host's is chosen: archived, its daily messages kept), the
  // courier's rows both ways and the Assistant's sends queued for another host.
  handle(rpc.fleetFactsRpc, async () => {
    await requireReady(); await fleet.load();
    const s = await overseer!.state();
    const on = await overseerOn().catch(() => true);
    const sources = anySourceOn((await morningBriefStore.read().catch(() => null))?.sources.on ?? {});
    return { contract: ASSISTANT_FLEET_CONTRACT, assistant: s.agentId && on && oneHost() ? { agentId: s.agentId, workspaceId: s.workspaceId, startedAt: s.startedAt } : null,
      sourcesSetUp: sources, tracked: (await store.snapshot()).workspaces.filter(w => w.enable_tracking).length, fleet: fleet.record(), retired: fleet.retired() };
  });
  handle(rpc.setFleetRpc, async (input, { paseo }) => {
    await requireReady(); seen(paseo);
    const before = oneHost();
    const { runsHere } = await fleet.set(input);
    let retired = false;
    // Stepped aside: archive this host's Assistant (its overseer.json and daily messages stay, so it comes back, handed
    // its last steps, if this host is ever the Assistant's again).
    if (before && !runsHere) {
      retired = await overseer!.stepAside(paseo as unknown as OverseerPaseo);
      if (retired) await fleet.noteRetired(input);
    }
    if (runsHere !== before) feeds.home();
    return { runsHere, retired };
  });
  // This host's own queued dispatches ride along (invariant 505): the Assistant's host hands its own over in fleetRows.
  handle(rpc.fleetRowsOutRpc, async () => { await requireReady(); return { rows: (await overseer!.ownWorkstreams()).slice(0, SCALE.workspaces), outbox: (await fleet.due()).filter(i => i.dispatch) }; });
  handle(rpc.fleetRowsRpc, async ({ hosts }) => {
    await requireReady();
    if (!oneHost()) return { outbox: [] };
    await fleet.setRows(hosts as never);
    return { outbox: await fleet.due() };
  });
  handle(rpc.fleetDeliverRpc, async ({ id, agentId, text, by }) => {
    await requireReady();
    if (!gateway.directory.cached(agentId)) throw new Error(`No agent ${agentId} on this host.`);
    await inbox.noteDelivery(agentId, id, by);
    enqueueMessage(agentId, text, id, by);
    return { queued: true };
  });
  handle(rpc.fleetOutboxAckRpc, async ({ delivered, failed }) => { await requireReady(); await fleet.ack(delivered, failed ?? []); return { ok: true }; });
  handle(rpc.assistantHostRpc, async () => {
    await requireReady(); await fleet.load();
    const r = fleet.record();
    const multiHost = fleet.multiHost();
    const hereLabel = r?.hosts.find(h => h.id === r.here)?.label ?? "this host";
    const iso = (n: number) => new Date(n).toISOString();
    return {
      multiHost, host: r && multiHost ? { id: r.assistantHost, label: r.assistantLabel } : null, here: oneHost(), hosts: multiHost ? r!.hosts : [],
      retired: fleet.retiredLine(hereLabel),
      rows: fleet.hostRows().map(h => ({ host: h.label, count: h.rows.length, at: iso(h.at) })),
      queued: fleet.outbox().map(i => ({ host: i.hostLabel, agentId: i.agentId, at: iso(i.at) })),
      expired: fleet.expired().map(i => ({ host: i.hostLabel, agentId: i.agentId, text: i.text.slice(0, 300), at: iso(i.at) })),
      line: multiHost && r ? assistantHereLine(r.assistantLabel) : null,
    };
  });
  // Settings -> Compass and `compass`: every priority input in one view (one-place-for-priority-inputs): the Compass
  // sources, the built-in and mcpproxy inputs, this week's plan, and the brief's clock.
  const setInputs = async (input: SourcesChange) => {
    if ((input.retry || input.check || input.preview) && !await gate("compass:read")) throw new Error(featureOffMessage("compass"));
    const view = await briefSources!.set(input);
    // A source turned on: the invite never shows again, and Sources (enable_compass) comes on if nobody ever set it.
    if (input.on && anySourceOn(input.on)) { await sourceSetup?.noteOn(); if (await sourceSetup?.heldOff()) await features.set("compass", true); }
    return view;
  };
  const compassAll = async () => {
    const [view, brief, inputs] = await Promise.all([compass!.view(), morningBrief!.view(), briefSources!.view({ check: false })]);
    return { ...view, plan: brief.plan, brief: { queue: brief.queue, clock: brief.clock }, inputs };
  };
  handle(rpc.compassRpc, async ({ workspace }) => {
    await requireReady();
    if (!workspace) return compassAll();
    const view = await compass!.view({ workspace });
    // Why it matters (the panel) and compass {workspace}: where AI priority puts this workspace ("2nd of 14"), and
    // the Overseer to ask about a note (its agent while it runs; none when off).
    const { byWorkspace } = freshPriorities(await priorityStore.read(), Date.now());
    const ranked = [...byWorkspace.values()].sort((a, b) => b.score - a.score);
    const at = ranked.findIndex(p => p.workspaceId === workspace);
    const p = at >= 0 ? ranked[at] : null;
    const o = await overseerStatus().catch(() => null);
    return { ...view, priority: p ? { rank: at + 1, of: ranked.length, reason: p.reason, source: p.sources[0] ? { kind: p.sources[0].kind, label: p.sources[0].label } : null } : null, overseer: o?.enabled && o.agentId ? o.agentId : null };
  });
  handle(rpc.compassFindRpc, async ({ kind, query }) => { await requireReady(); if (!await gate("compass:read")) throw new Error(featureOffMessage("compass")); return compass!.find(kind, query); });
  handle(rpc.compassNoteRpc, async (input, context) => {
    await requireReady();
    const ids = new Set((await store.snapshot()).workspaces.filter(w => !w.archived).map(w => w.id));
    if (!await gate("compass:note")) throw new Error(featureOffMessage("compass"));
    return compass!.note(input, actorBy(actorOf(context)), { workspaceExists: id => ids.has(id) });
  });
  handle(rpc.whySuggestedRpc, async input => { await requireReady(); if (!await gate("compass:note")) throw new Error(featureOffMessage("compass")); return compass!.why(input); });
  handle(rpc.setCompassRpc, async (input, context) => {
    await requireReady();
    const { plan, inputs, queue, ...own } = input;
    if (Object.values(own).some(v => v !== undefined)) {
      const ids = new Set((await store.snapshot()).workspaces.map(w => w.id));
      await compass!.set(own, actorBy(actorOf(context)), { workspaceExists: id => ids.has(id) });
    }
    if (queue) await morningBrief!.setQueue(queue);
    if (inputs) await setInputs(inputs);
    if (plan) {
      const before = await morningBrief!.planUrl();
      const view = await morningBrief!.setPlan(plan);
      if (view.url && view.url !== before) void ranker!.readPlan(view.url).then(() => feeds.home(), () => undefined);
    }
    return compassAll();
  });
  handle(rpc.readCompassRpc, async (_input, context) => { await requireReady(); if (!await gate("compass:read")) throw new Error(featureOffMessage("compass")); const r = await compass!.readWithin(actorOf(context).kind === "agent" ? "agent" : "manual"); return { ...r, view: await compassAll() }; });
  // Compass off: Settings -> Compass opening asks the host nothing, and Retry, Check again and Preview are refused.
  handle(rpc.briefSourcesRpc, async ({ check }) => { await requireReady(); return briefSources!.view({ check: !!check && await gate("compass:read") }); });
  handle(rpc.setBriefSourcesRpc, async input => { await requireReady(); return setInputs(input); });
  // Setup by conversation: the Overseer's setup tools (sources_scan, source_test, source_connect, source_sign_in) and
  // the panel's cards run these. A scan lists only; a test is one read the developer's setup asked for.
  handle(rpc.sourcesScanRpc, async () => { await requireReady(); return sourceSetup!.scan(); });
  handle(rpc.sourceTestRpc, async ({ server }) => { await requireReady(); return sourceSetup!.test(server); });
  handle(rpc.sourceConnectPlanRpc, async input => { await requireReady(); return sourceSetup!.plan(input); });
  // setup-changes-config-only-after-confirm (invariant 340): the developer's Apply, or an agent's confirmed plan.
  handle(rpc.sourceConnectRpc, async input => { await requireReady(); const r = await sourceSetup!.apply(input); feeds.home(); return r; });
  // sign-in-callback-is-local-and-single-use (invariant 341): checked in SourceSetup.signIn before it reaches the login.
  handle(rpc.sourceSignInRpc, async ({ server, callback }) => { await requireReady(); return sourceSetup!.signIn(server, callback); });
  // Set up (the invite, Settings -> Sources, New's Linear line, the message's footer): this click is the consent to
  // start the Overseer; it is asked to set up the developer's sources and the panel opens in setup.
  handle(rpc.sourceSetupStartRpc, async ({ ask }, { paseo }) => {
    await requireReady(); seen(paseo);
    if (!await overseerOn()) throw new Error(featureOffMessage("overseer"));
    await sourceSetup!.started();
    const s = await overseer!.ask(paseo as unknown as OverseerPaseo, ask?.trim() || "Set up my sources.");
    feeds.home();
    return { agentId: s.agentId };
  });
  handle(rpc.sourceSetupStateRpc, async ({ finish }) => { await requireReady(); if (finish) { await sourceSetup!.finished(); feeds.home(); } return sourceSetup!.state(); });
  handle(rpc.rankStatusRpc, async () => { await requireReady(); return ranker!.status(); });
  // Returns at once: the run can take minutes on a slow model; Home polls rank-status and shows "Ranking...".
  handle(rpc.rankNowRpc, async ({ force }) => { await requireReady(); return { ...ranker!.start({ trigger: "manual", force: !!force }), running: true }; });
  // Agent metadata only (agents.list never loads an agent), cached for a minute and shared by every overview.
  type AgentMeta = { id: string; title: string | null; parent: string | null; snapshot: LoadSignals };
  let agentMeta: { at: number; rows: Map<string, AgentMeta> } | null = null;
  const agentsMeta = async (paseo: PaseoApi) => {
    if (agentMeta && Date.now() - agentMeta.at < 60_000) return agentMeta.rows;
    const rows = new Map<string, AgentMeta>();
    let cursor: string | null | undefined;
    for (let i = 0; i < 5; i++) {
      const page = await paseo.agents.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } });
      for (const e of page.entries as unknown as { agent: LoadSignals & { id: string; title?: string | null; labels?: Record<string, string> } }[])
        rows.set(e.agent.id, { id: e.agent.id, title: e.agent.title ?? null, parent: e.agent.labels?.["paseo.parent-agent-id"] ?? null, snapshot: e.agent });
      if (!page.pageInfo.nextCursor || page.pageInfo.nextCursor === cursor) break;
      cursor = page.pageInfo.nextCursor;
    }
    agentMeta = { at: Date.now(), rows };
    return rows;
  };
  const aboutContext = (): AboutContext | null => {
    const paseo = api;
    if (!paseo) return null;
    return {
      async history(agentId, limit) {
        const meta = (await agentsMeta(paseo)).get(agentId);
        return rootHistory(meta?.snapshot, async () => {
          const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit, projection: "canonical" });
          return [...(page as unknown as { entries: { seqStart: number; item: unknown }[] }).entries].sort((a, b) => a.seqStart - b.seqStart).map(e => e.item);
        }, async () => { const disk = await readTranscript(paseoHome, agentId, limit); return disk ? { first: disk.first.map(i => i.text ?? ""), items: disk.tail } : null; });
      },
      async subagents(agentId) {
        return [...(await agentsMeta(paseo)).values()].filter(r => r.parent === agentId && r.title).map(r => r.title!);
      },
    };
  };
  const aboutStore = new AboutStore(directory);
  const about = new AboutService({
    role: () => agentSettings.role("about"),
    store: aboutStore, jobs: aiJobs, sources: liveSources(),
    workspace: async id => (await store.snapshot()).workspaces.find(w => w.id === id && w.enable_tracking && !w.archived) ?? null,
    context: aboutContext, usage: () => usage.read(),
    firstMessage: async agentId => { await historyCache.load(); return historyCache.get(agentId)?.history.goal ?? null; }, roomForBackground: async () => governor.allowsBackground(), roomOnDemand: async () => governor.allowsExtras(),
    enabled: summariesOn,
  });
  handle(rpc.workspaceAboutRpc, async ({ workspaceId, open, refresh }, { paseo }) => { await requireReady(); seen(paseo); return about.view(workspaceId, { open, refresh }); });
  // Rename title with AI (server/rename.ts): stored data only, Summaries' model, Paseo's own workspace title.
  const renamer = new RenameService({
    store: new RenameStore(directory), jobs: aiJobs, role: () => agentSettings.role("about"),
    titles: renameDaemon(withDaemon as never, () => gateway.directory.markDirty()),
    room: async () => governor.allowsExtras() ? null : "The VM is short on memory right now. Try again in a few minutes.",
    inputs: async (workspaceId, current) => {
      const w = (await store.snapshot()).workspaces.find(x => x.id === workspaceId) ?? null;
      const rows = await gateway.directory.read().catch(() => null);
      const row = rows?.workspaces.find(x => x.id === workspaceId) as { gitRuntime?: { currentBranch?: string | null } | null } | undefined;
      if (!w && !row) return null;
      const summary = await summariesOn() ? currentSummary((await aboutStore.read()).entries[workspaceId])?.gist ?? null : null;
      const links = (await linkedStore.read()).workspaces[workspaceId]?.items ?? [];
      // Agent titles from the cached list (no fetch_agent, no timeline): never wakes an agent.
      const agents = (rows?.agents ?? []).map(r => r.agent).filter(a => a.workspaceId === workspaceId && !a.archivedAt && a.title).map(a => a.title!);
      return { current, branch: row?.gitRuntime?.currentBranch ?? null, goal: w?.goal || null, summary, spec: w?.spec?.title ?? null,
        prs: (w?.prs ?? []).map(p => p.snapshot?.title ?? "").filter(Boolean), linked: links.map(l => ({ key: l.key, title: l.title })), agents: [...new Set(agents)] };
    },
  });
  handle(rpc.renameStatusRpc, async ({ workspaceId, suggest }) => { await requireReady(); return renamer.status(workspaceId, !!suggest); });
  handle(rpc.renameWorkspaceRpc, async ({ workspaceId, title, undo }, context) => {
    await requireReady();
    const out = await renamer.rename(workspaceId, { title, undo }, actorBy(actorOf(context)));
    // Home and the panel show the new name now, not after the next discovery pass.
    await store.mutate(state => { const w = state.workspaces.find(x => x.id === workspaceId); if (w) w.title = out.title; }).catch(() => undefined);
    return out;
  });
  // Pre-write overviews for what's in Needs you, so opening one there is instant. Every 10 minutes, capped per day.
  let aboutTimer: ReturnType<typeof setTimeout> | null = null;
  const aboutLoop = async () => {
    await ready;
    if (stopped || loadError) return;
    try {
      // Summaries off: no pass at all, not even the list it would start from.
      if (!await summariesOn()) throw new Error("off");
      const rows = (await inbox.list()).rows.filter(r => r.needs && !r.snooze);
      const state = await store.snapshot();
      // Needs you only, and never dormant workspaces.
      const ids = [...new Set(rows.map(r => state.workspaces.find(w => w.enable_tracking && !w.archived && !w.dormant && w.mainAgentId === r.agentId)?.id).filter((x): x is string => !!x))];
      await jobRuns().track("summaries", () => about.background(ids), () => Date.now() + 10 * 60_000);
    } catch { /* background only; the section writes on open */ }
    if (!stopped) aboutTimer = setTimeout(() => void aboutLoop(), 10 * 60_000);
  };
  aboutTimer = setTimeout(() => void aboutLoop(), 60_000);
  // Linked items (shared/linked.ts): carry over verified About links once, then note the workspace record's own
  // references and drain the Linear check queue on the same 10-minute cadence. An empty queue (the steady state)
  // costs one small file read and no MCP call.
  let linkedTimer: ReturnType<typeof setTimeout> | null = null;
  const linkedLoop = async () => {
    await ready;
    if (stopped || loadError) return;
    await linked.migrate(async () => (await aboutStore.read()).entries).catch(() => undefined);
    const state = await store.snapshot().catch(() => null);
    if (state) await linked.note(new Map(state.workspaces.filter(w => w.enable_tracking && !w.archived && !w.dormant).map(w => [w.id, workspaceRefs(w)]))).catch(() => undefined);
    await linked.drain().catch(() => undefined);
    if (!stopped) linkedTimer = setTimeout(() => void linkedLoop(), 10 * 60_000);
  };
  linkedTimer = setTimeout(() => void linkedLoop(), 90_000);
  // Local title recovery is independent of a panel/RPC response: one shared index, at most 4 MB for an unnamed backlog.
  let titleTimer: ReturnType<typeof setTimeout> | null = null;
  const titleLoop = async () => {
    await ready;
    if (stopped || loadError) return;
    if (governor.allowsBackground()) try {
      const state = await store.snapshot(), file = await linkedStore.read();
      await transcriptTitles.tick(state.workspaces, file.workspaces, async titles => {
        await linkedStore.mutate(file => { fillLinkedTitles(file, titles); });
        for (const w of (await store.snapshot()).workspaces) if (w.enable_tracking && workspaceNeedsTitles(w, titles)) await store.mutateWorkspace(w.id, current => { fillWorkspaceTitles(current, titles); });
      });
    } catch { /* a local miss never prevents following work */ }
    if (!stopped) titleTimer = setTimeout(() => void titleLoop(), 30_000);
  };
  titleTimer = setTimeout(() => void titleLoop(), 30_000);
  // Developer RPCs as agent tools (server/rpc-bridge.ts): the same handler the button's RPC runs; outside code is gated.
  const rpcBridge = makeRpcBridge(handlers as never, () => ({ paseo: api }));
  const agentApprovals = new AgentApprovals({ run: rpcBridge.callApproved, onChange: () => feeds.home() });
  // Home-level Needs-you rows: Follow-up's own approval requests first, then other plugins' asks. The one list Home,
  // the brief and daily_brief read (invariant 311).
  // The sources invite (shared/source-setup.ts inviteShown): a Follow-up row, on a host with data and no source ever on.
  const sourcesInvite = async () => {
    if (!sourceSetup || !briefSources) return [];
    const [snapshot, file, setupOn] = await Promise.all([store.snapshot(), morningBriefStore.read(), overseerOn()]);
    const row = await sourceSetup.invite({ hasData: snapshot.workspaces.some(w => !w.archived), anyOn: anySourceOn(file.sources.on), defaultsOn: sourceDirectory().host() !== "agent", setupOn });
    return row ? [row] : [];
  };
  // The invite goes last: a suggestion, after every row that needs the developer, and no count includes it (countedAlerts).
  const homeAlerts = async () => [...agentApprovals.rows(), ...await alerts.homeRows(), ...await sourcesInvite().catch(() => [])];
  handle(rpc.approvalActRpc, async ({ id, decision }, context) => { await requireReady(); return agentApprovals.act(id, decision, actorOf(context)); });
  // Settings -> Display is host-scoped: read it here, write it through the host's settings RPC, as the screen does.
  const displayBridge = {
    async read() { const state = await displaySettings.read(); if (state.status !== "ready") throw new Error(`Display preferences can't be read: ${state.error}`); return { revision: state.revision, values: state.values as Record<string, unknown> }; },
    async write(revision: string, values: Record<string, unknown>) {
      const result = await withDaemon(client => invokeSelf(id => client.invokePluginRpc(id, `settings.${displayPreferences.id}.write`, { revision, values }))) as { status?: string; error?: string } | null;
      // "saved", or "conflict" (someone changed them since the read) / "invalid".
      if (result?.status !== "saved") throw new Error(result?.status === "conflict" ? "Display preferences changed since the dry run. Run set_display again." : result?.error ?? "Display preferences weren't saved. Try again.");
      return result;
    },
  };
  // Settings -> Agents -> While a question is open, the host document `questions` (invariant 437): agents read and set it
  // through question_settings and set_question_mode, written through the host's settings RPC as the screen writes it.
  const questionsBridge = {
    async read() { const state = await questionSettings.read(); if (state.status !== "ready") throw new Error(`The question setting can't be read: ${state.error}`); return { revision: state.revision, values: state.values as Record<string, unknown> }; },
    async write(revision: string, values: Record<string, unknown>) {
      const result = await withDaemon(client => invokeSelf(id => client.invokePluginRpc(id, `settings.${questionPreferences.id}.write`, { revision, values }))) as { status?: string; error?: string } | null;
      if (result?.status !== "saved") throw new Error(result?.status === "conflict" ? "The question setting changed since the dry run. Run set_question_mode again." : result?.error ?? "The question setting wasn't saved. Try again.");
      return result;
    },
  };
  // 2.9: the Follow-up sidebar row's switch moves from `showSidebar` to `enable_follow_up_sidebar_row`, once per host;
  // the value carries over and readers take either name meanwhile (followUpRowOn).
  void ready.then(async () => { const doc = await displayBridge.read(); const next = followUpRowMigration(doc.values); if (next) await displayBridge.write(doc.revision, next); })
    .catch(e => console.warn(`[follow-up] display: couldn't move showSidebar yet (${e instanceof Error ? e.message : e}); readers take either name`));
  // your-settings-are-the-same-on-every-host (invariant 481, server/settings-sync.ts): each store as flat fields with
  // stamps; the app reads them (follow.settings-sync, follow.settings-feed) and writes each field's newest value to
  // the copies that differ (follow.settings-sync-apply). Workers never reach each other.
  let reposAt = 0, reposRead: Promise<{ repoOf: Map<string, string>; idsOf: Map<string, string[]> }> | null = null;
  const projectRepos = () => {
    if (!reposRead || cacheAge(Date.now(), reposAt) > PROJECT_REPOS_MS) {
      reposAt = Date.now();
      // Dispatch's own project read (one gitProjectRepo reader, a-source-names-its-own-repo-and-holder).
      reposRead = (async () => {
        const repoOf = new Map<string, string>(), idsOf = new Map<string, string[]>();
        for (const p of await dispatchProjects().catch(() => [])) {
          if (!p.repo) continue;
          const key = repoKey(p.repo);
          repoOf.set(p.id, key); idsOf.set(key, [...idsOf.get(key) ?? [], p.id]);
        }
        return { repoOf, idsOf };
      })();
    }
    return reposRead;
  };
  const settingsSync = new SettingsSync({
    directory,
    here: () => fleet.record()?.here ?? null,
    tracked: async () => (await store.snapshot()).workspaces.filter(w => w.enable_tracking && !w.archived).length,
    adapters: [
      documentAdapter("display", displayBridge, displayPreferences.schema.parse({}) as Record<string, unknown>),
      documentAdapter("questions", questionsBridge, questionPreferences.schema.parse({}) as Record<string, unknown>),
      followAdapter(store as never, projectRepos, () => { void engine.nudge(); }),
      agentsAdapter(agentSettings as never),
      mapStoreAdapter("prWorkflow", { read: () => prWorkflow.read() as never, mutate: fn => prWorkflow.mutate(fn as never), defaults: emptyPrWorkflowConfig() as never, maps: ["repos"] }),
      mapStoreAdapter("reviewers", { read: () => reviewerStore.read() as never, mutate: fn => reviewerStore.mutate(fn as never), defaults: { defaults: [] }, maps: ["repos"] }),
      dispatchAdapter(dispatchStore as never, projectRepos),
      updatesAdapter({ read: () => updatesStore.read() as never, write: next => updatesStore.write(next as never), set: change => updater.setSettings(change as never) }),
    ],
  });
  const settingsFeed = new ValueFeed({ read: () => settingsSync.view() });
  settingsSync.onChange = () => void settingsFeed.changed();
  let touchTimer: ReturnType<typeof setTimeout> | null = null;
  settingsTouched = () => { if (touchTimer || stopped) return; touchTimer = setTimeout(() => { touchTimer = null; void settingsSync.observe().catch(() => undefined); }, 500); };
  // A change no RPC made (an agent tool that writes a store directly, a file edited by hand) is stamped within a
  // minute, but only while two hosts or more share Follow-up (one host: nothing to keep the same, and no timer).
  const settingsBeat = setInterval(() => { if (fleet.multiHost() && !stopped) void settingsSync.observe().catch(() => undefined); }, 60_000);
  settingsBeat.unref?.();
  handle(rpc.settingsSyncRpc, async () => { await requireReady(); return settingsSync.view(); });
  handle(rpc.settingsSyncApplyRpc, async ({ fields, summary, doneChoice }, { paseo }) => {
    await requireReady(); seen(paseo);
    const written = await settingsSync.apply(fields);
    if (summary) settingsSync.setSummary(summary);
    if (doneChoice !== undefined) await settingsSync.clearChoice(doneChoice);
    if (written.length) { feeds.home(); void writeBriefState().catch(() => undefined); }
    return { written };
  });
  const settingsHostsView = async () => {
    const summary = await settingsSync.summary(), choice = await settingsSync.choice();
    const hosts = summary?.hosts ?? [];
    const multiHost = hosts.length > 1;
    const labelOf = (id: string) => hosts.find(h => h.id === id)?.label ?? id;
    const byKey = new Map<string, { setting: string; values: { host: string; value: string }[] }>();
    for (const d of summary?.differ ?? []) byKey.set(d.key, { setting: d.setting, values: d.values.map(v => ({ host: v.host, value: v.value })) });
    const differ = [...byKey.values()];
    return {
      multiHost, hosts: hosts.map(h => ({ label: h.label, here: h.here, online: h.online, synced: h.synced })), differ,
      pending: choice ? { host: labelOf(choice.hostId), at: new Date(choice.at).toISOString() } : null,
      asOf: summary ? new Date(summary.at).toISOString() : null,
      line: !multiHost ? "Follow-up runs on one host: its settings are this host's." : differ.length
        ? `Settings are the same on every host except ${differ.length} set differently before they were kept the same: use_host_settings picks the host whose settings every host takes.`
        : "Settings are the same on every host: a change on one reaches the others the next time the app sees them.",
    };
  };
  handle(rpc.settingsHostsRpc, async () => { await requireReady(); return settingsHostsView(); });
  handle(rpc.settingsUseHostRpc, async ({ host }, context) => {
    await requireReady();
    const summary = await settingsSync.summary();
    const want = host.trim().toLowerCase();
    const pick = summary?.hosts.find(h => h.id.toLowerCase() === want || h.label.toLowerCase() === want);
    if (!pick || (summary?.hosts.length ?? 0) < 2) throw new Error(`No host named "${host}" has Follow-up${summary ? `: ${summary.hosts.map(h => h.label).join(", ")}` : ""}.`);
    if (!pick.synced) throw new Error(`${pick.label} runs an older Follow-up that doesn't keep settings the same. Update it first.`);
    await settingsSync.choose(pick.id, actorOf(context).kind === "agent" ? `agent:${(actorOf(context) as { agentId?: string }).agentId ?? ""}` : "developer");
    return settingsHostsView();
  });
  // No observation at start-up: it reads every settings store (and Paseo's projects), and a cold start's peak is the
  // worker's tightest budget. The app's first read or write observes first (view, apply), an RPC that may change a
  // setting observes 500 ms later, and with two hosts the minute's beat does (settings-sync-stays-off-start-up).
  // Report an issue's workspaces (server/report-send.ts): one per report, archived once it's filed, cancelled or failed.
  // Whether reports go to a workspace on this host now (invariant 470): kept current on every store change, so a
  // report agent's prompt (built synchronously) says so.
  let reportLocal = false;
  void ready.then(async () => { reportLocal = !!reportTarget(await store.snapshot()); }).catch(() => undefined);
  const reportWorkspaces = new ReportWorkspaces({
    path: join(directory, "reports.json"),
    rows: () => gateway.directory.read().catch(() => null), multiplicity: hostMultiplicity,
    provider: async () => ({ provider: await providerModel(api as unknown as OverseerPaseo, (await agentSettings.role("overseer").catch(() => null))?.provider?.split("/")[0] ?? "claude") }),
    track: workspaceId => engine.activate(workspaceId),
    paseo: async () => api as never,
    local: () => reportLocal,
  });
  void ready.then(() => reportWorkspaces.sweep()).catch(() => undefined);
  // A dismissed report question is Don't file it (invariant 263): checked on every store change, and once more when a
  // dismissal still inside Undo's window has passed it (one timer at most).
  let reportTimer: ReturnType<typeof setTimeout> | null = null;
  const reportQuestions = (workspaces: Parameters<ReportWorkspaces["questionsChanged"]>[0]) => void reportWorkspaces.questionsChanged(workspaces).catch(() => undefined);
  reportWorkspaces.later = ms => {
    if (reportTimer || stopped) return;
    reportTimer = setTimeout(() => { reportTimer = null; void store.snapshot().then(state => reportQuestions(state.workspaces)).catch(() => undefined); }, ms);
  };
  const changedBeforeReports = store.onChanged;
  store.onChanged = async state => { await changedBeforeReports(state); reportQuestions(state.workspaces); reportLocal = !!reportTarget(state); };
  // Report an issue (server/report-issue/, adapter server/report-issue-adapter.ts): reads only while a report is prepared.
  const reportKit = followUpReporter({
    // Reports to a workspace on this host (server/report-local.ts, invariants 470 and 471).
    local: { dir: directory, snapshot: () => store.snapshot(), mutateWorkspace: (id, fn) => store.mutateWorkspace(id, fn), nudge: workspaceId => void engine.nudge(workspaceId) },
    session: { of: caller => reportWorkspaces.sessionOf(caller), end: (caller, outcome) => reportWorkspaces.end(caller, outcome) },
    github: githubApi(), updates: () => updatesView(), call: (method, input) => rpcBridge.call(method, input ?? {}), snapshot: () => store.snapshot(),
    resources: () => governor.current(), serverInfo: () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.() as never), logs: logRing,
    toolTransport: () => toolTransport, startedAt,
    // A report about one workspace: its agents from the directory (metadata only, wakes nothing); archived ones count, never rows.
    agents: async workspaceId => ((await gateway.directory.read().catch(() => null))?.agents ?? []).map(r => r.agent).filter(a => a.workspaceId === workspaceId && !a.background)
      .map(a => ({ id: a.id, title: a.title ?? null, provider: a.provider, status: a.status, archived: !!a.archivedAt, lastActivityAt: a.lastUserMessageAt ?? a.createdAt })),
  });
  // request_secrets (an action, server/secret-requests.ts): the main agent and contributors may ask, and a contributor's
  // row names it. Read access, so an ask never moves work or reopens anything.
  const askSecrets = async (agentId: string, input: Record<string, any>) => {
    await requireReady();
    const agent = (await api?.agents.ref(agentId).refresh().catch(() => null))?.agent;
    if (!agent?.workspaceId) throw new Error(`Cannot locate the caller's workspace: expected agent in a recorded workspace, received agent ${agentId}.`);
    const w = agentWorkspace(await store.snapshot(), agentId, "read", agent.workspaceId, "pr");
    const asker = { workspaceId: w.id, agentId, askedBy: w.mainAgentId === agentId ? "main" as const : "contributor" as const, agentTitle: agent.title?.trim() || null };
    return { workspaceId: w.id, ...await secretRequests.ask(asker, input as { why: string; secrets: { name: string; kind?: "text" | "pem" | "json"; label?: string }[] }) };
  };
  const agentActions = new AgentActions({ fleet: { record: () => fleet.record(), queueDispatch: (host, input, text) => fleet.queueDispatch(host, input, text) }, timeZone: () => clientTimeZone, autoSendsHeld: () => !governor.allowsBackground(), store, prActions: actions, engine, inbox, priorities: priorityStore, about, agentSettings, wait: { status: currentWait }, outsideRuns, prWorkflows: () => prWorkflowView(), rpc: rpcBridge, approvals: agentApprovals, display: displayBridge, questions: questionsBridge, filters: filtersNow, installKind: () => onboarding.init().then(f => f.install, () => null), report: { run: (caller, args) => reportKit.reporter.run(caller, args) }, secrets: { ask: askSecrets }, agentTitle: async id => (await api?.agents.ref(id).refresh().catch(() => null))?.agent?.title ?? null,
    pins: {
      async read(workspaceId) {
        const w = await api?.workspaces.ref(workspaceId).refresh().catch(() => null) as { name?: string; title?: string | null; pinnedAt?: string | null } | null | undefined;
        return w && "pinnedAt" in w ? { title: w.title || w.name || workspaceId, pinnedAt: w.pinnedAt ?? null } : null;
      },
      async set(workspaceId, pinned) {
        const ref = api?.workspaces.ref(workspaceId) as { setPinned?: (p: boolean) => Promise<{ pinnedAt: string | null }> } | undefined;
        if (typeof ref?.setPinned !== "function") throw new Error("This Paseo can't pin workspaces.");
        return ref.setPinned(pinned);
      },
    },
    // The directory's agent list (metadata only): a claim never loads or refreshes the main agent.
    agentInfo: async agentId => { const row = gateway.directory.cached(agentId) ?? (await gateway.directory.read()).agents.find(r => r.agent.id === agentId)?.agent; return row ? { status: row.status, activeTurn: row.activeTurn, pendingPermissions: row.pendingPermissions, archivedAt: row.archivedAt } : null; } });
  // 0.15 polls priorities once a minute; the raised issues (Q8) ride the same answer instead of a read of their own.
  handle(rpc.prioritiesRpc, async () => { polledAt = Date.now(); return { items: await shownPriorities(), queue: await nobodyOnIt(), alerts: await homeAlerts(), compass: await compassLines() }; });
  // The chat's created cards: the engine's directory snapshot as it stands (never waits on or asks the daemon, wakes
  // nothing) and the store. Before the engine's first read the cards just show no state yet.
  // The engine's snapshot as it stands, plus remembered archived agents; ids it lacks are looked up once, not awaited.
  // From the directory's rows as they stand (an-ack-never-waits: never a daemon read in the reply); before the first
  // read it starts one and says so, and the client asks again.
  // Another plugin moving or copying a workspace between hosts (shared/workspace-transfer.ts): export, import, moved.
  handle(rpc.workspaceExportRpc, async ({ workspaceId, mode }, { paseo }) => {
    await requireReady();
    const workspace = await paseo.workspaces.ref(workspaceId).refresh().catch(() => undefined);
    if (!workspace) throw new Error("No workspace with that id on this host.");
    const w = (await store.snapshot()).workspaces.find(x => x.id === workspaceId);
    const bundle = exportBundle(w, (await linkedStore.read()).workspaces[workspaceId], mode, workspace.name || "Workspace");
    return { bundle, counts: bundleCounts(bundle) };
  });
  handle(rpc.workspaceImportRpc, async ({ workspaceId, bundle: raw, agentMap }, { paseo }) => {
    await requireReady();
    const bundle = parseBundle(raw);
    const workspace = await paseo.workspaces.ref(workspaceId).refresh().catch(() => undefined);
    if (!workspace) throw new Error("No workspace with that id on this host.");
    for (const id of Object.values(agentMap)) {
      const agent = (await paseo.agents.ref(id).refresh().catch(() => undefined))?.agent;
      if (agent?.workspaceId !== workspaceId) throw new Error("An agent in the agent map isn't in this workspace.");
    }
    const input = { workspaceId, title: workspace.name || bundle.workspace.title, bundle, agentMap, now: Date.now() };
    // Tasks and PRs first: a refusal there (no main agent to give them to, or a workspace that already has some) writes nothing.
    const result = await store.mutate(state => importWorkspace(state, input));
    let links = 0;
    await linkedStore.mutate(file => { links = importLinks(file, workspaceId, bundle); });
    if (result.tracked) void engine.nudge(workspaceId);
    return { ...result, links };
  });
  handle(rpc.workspaceMovedRpc, async ({ workspaceId, host }) => {
    await requireReady();
    let tasks = 0;
    if ((await store.snapshot()).workspaces.some(w => w.id === workspaceId)) await store.mutateWorkspace(workspaceId, w => { tasks = markMoved(w, host, Date.now()); });
    return { tasks };
  });
  handle(rpc.agentTitlesRpc, async () => {
    const rows = gateway.directory.snapshot();
    if (!rows) { void gateway.directory.read().catch(() => undefined); return { agents: [], ready: false }; }
    const live = rows.agents.filter(({ agent }) => !agent.archivedAt);
    return { agents: live.map(({ agent }) => [agent.id, agent.title ?? null, agent.workspaceId ?? null] as [string, string | null, string | null]), ready: true, active: newestActivity(live.map(({ agent }) => agent)) };
  });
  handle(rpc.createdItemsRpc, async input => { gateway.directory.lookup(input.agentIds); return createdItems(input, gateway.directory.snapshotFor(input.agentIds), (await store.snapshot()).workspaces); });
  // The Report sheet: where the report's workspace would open (directory metadata only; nothing is loaded), Send, the
  // outcomes it toasts, and Open on GitHub when there's no place.
  handle(rpc.reportPlaceRpc, async ({ workspaceId }, { paseo }) => {
    seen(paseo);
    const rows = await gateway.directory.read().catch(() => null);
    const live = (rows?.workspaces ?? []).filter(w => !w.archivingAt);
    const named = workspaceId ? live.find(w => w.id === workspaceId) ?? null : null;
    // Opened from nowhere in particular (Settings, CmdK, a toast): the most recently used workspace with a project.
    const recent = (rows?.agents ?? []).map(r => r.agent).filter(a => !a.archivedAt && a.workspaceId).sort((x, y) => (Date.parse(y.lastUserMessageAt ?? y.createdAt) || 0) - (Date.parse(x.lastUserMessageAt ?? x.createdAt) || 0));
    const from = named ?? recent.map(a => live.find(w => w.id === a.workspaceId && w.projectId)).find(Boolean) ?? live.find(w => w.projectId) ?? null;
    return { fromWorkspaceId: from?.id ?? null, project: reportPlace(rows, from?.id, await hostMultiplicity()), subject: named ? { id: named.id, title: named.name } : null };
  });
  handle(rpc.reportSendRpc, async (input, { paseo }) => { seen(paseo); return reportWorkspaces.start({ kind: input.kind, text: input.text, error: input.error, fromWorkspaceId: input.fromWorkspaceId ?? input.workspaceId ?? null, subjectId: input.workspaceId ?? null }); });
  handle(rpc.reportOutcomesRpc, async ({ seen: shown }) => {
    if (shown?.length) await reportWorkspaces.seen(shown);
    return { outcomes: (await reportWorkspaces.outcomes()).map(r => ({ id: r.id, kind: r.kind, title: r.title, state: r.state, url: r.url, issueTitle: r.issueTitle, reason: r.reason, where: r.where })), open: await reportWorkspaces.openCount() };
  });
  // Settings -> General -> Developer (invariant 470): where reports go. set_report_destination is the same handler, planned.
  handle(rpc.reportDestinationRpc, async () => { await requireReady(); return reportDestinationView(await store.snapshot()); });
  handle(rpc.setReportDestinationRpc, async ({ workspaceId }) => {
    await requireReady();
    await store.mutate(state => {
      if (workspaceId === null) { delete state.reportWorkspaceId; return; }
      const w = state.workspaces.find(x => x.id === workspaceId);
      if (!w || !w.enable_tracking || w.archived) throw new Error("Pick a workspace Follow-up follows: reports become tasks there.");
      state.reportWorkspaceId = workspaceId;
    });
    return reportDestinationView(await store.snapshot());
  });
  handle(rpc.reportLinkRpc, async ({ kind, text }) => ({ url: (await reportKit.manualLink(kind, text)).url }));
  // Provider limits are non-essential: at critical memory only the VM meter is served.
  // Follow-up's usage (docs/usage.md): the page's model, from the usage record and the settings its tips and switches
  // write. The meter is the one Home shows; Smart Session's window cost (window-usage.json, when it writes one) turns
  // the tokens into a share of the 5-hour limit.
  const machineWindowCost = (window: MeterWindow | null) => readFile(join(paseoHome, "plugin-data", "smart-session", "window-usage.json"), "utf8")
    .then(t => machineCostOf(t, window), () => null);
  const meterWindow = (meters_: Usage, now: number): MeterWindow | null => {
    const claude = usageMeters(meters_, now).find(m => m.family === "claude");
    const five = claude?.windows.find(w => w.id === "five_hour") ?? null;
    const account = claude?.accounts.find(a => a.isDefault)?.name ?? "CLI login";
    return five ? { account: account === "CLI login" ? "Claude" : `Claude (${account})`, pct: five.pct, resetsAt: five.resetsAt } : null;
  };
  /** Home's meter line (follow.usage and the home feed): Follow-up's part of the window, from the same record. */
  // The record is re-read only when it changed (size and time): the home feed reads on every priorities write.
  let ownRows: { stamp: string; rows: Awaited<ReturnType<typeof readUsage>> } | null = null;
  const windowRows = async (now: number) => {
    const stamp = await stat(join(directory, USAGE_FILE)).then(st => `${st.size}:${st.mtimeMs}`, () => "none");
    if (ownRows?.stamp !== stamp) ownRows = { stamp, rows: await readUsage(directory, now - 6 * HOUR_MS).catch(() => []) };
    return ownRows.rows;
  };
  const withOwn = async (meters_: Usage): Promise<Usage> => {
    if (!meters_.available) return meters_;
    const now = Date.now();
    const window = meterWindow(meters_, now);
    const own = ownWindow(await windowRows(now), now, window, await machineWindowCost(window));
    return { ...meters_, own };
  };
  const usageStatsFor = async (period: "window" | "today" | "week") => {
    const now = Date.now();
    const records = await readUsage(directory, now - 8 * 24 * HOUR_MS);
    // A fresh meter read: the page is a read the developer starts, and its share must match the meter they see now.
    const [roles, saved, states, meters_, follow, cadence] = await Promise.all([agentSettings.all(), agentSettings.load().then(l => l.file.roles), features.states(),
      usage.refresh().catch(() => NO_USAGE), followSettings(), morningBriefStore.read().then(s => s.compass.cadence, () => null)]);
    const window = meterWindow(meters_, now);
    const machine = await machineWindowCost(window);
    const on = Object.fromEntries(states.map(f => [f.id, f.on]));
    return usageStats(records, { period, now, window, machineWindowCostUsd: machine, autoTurnsPerHour: autoTurnsPerHour(follow.maxAutoSends),
      ctx: { overseerModel: roles.overseer.model, rankerCadence: roles.ranker.cadenceMinutes, summariesCap: roles.about.dailyCap, saved, compassCadence: cadence, on,
        enable_auto_sends_default: follow.enable_auto_sends_default, workspaces: Object.fromEntries(follow.workspaces.filter(w => w.enable_tracking).map(w => [w.id, { title: w.title, enable_auto_sends: w.enable_auto_sends }])) } });
  };
  // the-usage-page-sums-every-host (invariant 508): this host's own use, summed with every other host's. From the page,
  // the hosts it just read (`hosts`); from an agent, what the page last handed this host (`follow.usage-seen`, kept in
  // memory: a restart forgets it until the page is open again, and the read says which hosts it couldn't count).
  const usageSeen = new Map<UsagePeriod, UsageSeen>();
  const keepSeen = (seen: UsageSeen) => {
    const was = usageSeen.get(seen.period);
    // The receiving host's own entry is read live, never kept.
    if (!was || Date.parse(seen.at) >= Date.parse(was.at)) usageSeen.set(seen.period, { ...seen, hosts: seen.hosts.map(h => h.here ? { ...h, stats: null } : h) });
  };
  const everyHost = async (period: UsagePeriod, scope: "host" | "every" | undefined, hosts: readonly UsageHostInput[] | undefined): Promise<UsageStats> => {
    const own = await usageStatsFor(period);
    if (scope === "host") return own;
    if (hosts?.some(h => h.here)) {
      keepSeen({ period, at: new Date().toISOString(), hosts: [...hosts] });
      return mergeUsageStats(hosts.map(h => ({ ...h, stats: h.here ? own : h.stats, reason: h.here ? null : h.reason, seenAt: null })));
    }
    const fleet = (await hostsSeen.read().catch(() => null))?.hosts.filter(h => h.followUp).map(h => ({ hostId: h.id, label: h.label, here: h.here })) ?? [];
    const seen = seenParts(usageSeen.get(period) ?? null, period, Date.now(), fleet);
    if (!seen.others.length) return own;
    return mergeUsageStats([{ hostId: seen.here?.hostId ?? "", label: seen.here?.label ?? "", here: true, stats: own, reason: null, seenAt: null }, ...seen.others]);
  };
  handle(rpc.usageStatsRpc, async ({ period, scope }) => everyHost(period, scope, undefined));
  handle(rpc.usageSeenRpc, async input => { keepSeen(input); return { ok: true }; });
  // Follow-up activity (shared/activity-page.ts, docs/usage.md#activity): the job register, the governor, the AI and
  // GitHub models as they are, and the period's log. One read the developer starts: nothing new is fetched.
  handle(rpc.pluginActivityRpc, async ({ period, scope, hosts }) => {
    await ingestCommands(join(directory, "hook-state"), githubUsage()).catch(() => 0);
    const [ai, states, state] = await Promise.all([everyHost(period, scope, hosts), features.states(), store.snapshot()]);
    const now = Date.now();
    const from = Date.parse(ai.from);
    const tracked = state.workspaces.filter(w => w.enable_tracking && !w.archived);
    const r = governor.current();
    return followUpActivity({ period, now, from, jobs: jobRuns().list(), on: Object.fromEntries(states.map(f => [f.id, f.on])), ai, github: githubUsage().view(),
      machine: { rssMb: r.worker?.rssMb ?? null, cpuPct: governor.ownCpuPct(), paseoMemoryPct: r.memoryPct, hostCpuPct: r.cpuPct, level: r.level, spans: governor.heldSpans() },
      log: followUpLog(tracked, from), workspaces: tracked.length });
  });
  // The Activity page's What it did rows (a-list-carries-live-work: the list carries no settled batches).
  handle(rpc.logRpc, async ({ since, workspaceIds }) => {
    const state = await store.snapshot();
    // Home's filters first, so LOG_LINES_MAX cuts the lines the page shows, not lines it would filter out.
    const only = workspaceIds ? new Set(workspaceIds) : null;
    const lines = followUpLog(state.workspaces.filter(w => w.enable_tracking && !w.archived && (!only || only.has(w.id))), since);
    return { lines: lines.slice(0, rpc.LOG_LINES_MAX), more: lines.length > rpc.LOG_LINES_MAX, error: null };
  });
  // The page's Retry on a failing job: that job's own pass, started now. The reply comes once it has started, never
  // after (an-ack-never-waits: the pass reads GitHub, Paseo or a model); the register records how it went and the page
  // shows it. A job with no pass to run here says so.
  const retryJob = async (job: JobId): Promise<{ ok: boolean; message: string }> => {
    const done = (p: Promise<unknown>) => { p.catch(error => console.warn(`[follow-up] retry ${job}: ${error instanceof Error ? error.message : String(error)}`)); return { ok: true, message: "Started. Follow-up activity shows how it went." }; };
    if (job === "pr-check") return done(jobRuns().track("pr-check", () => engine.nudge(), () => Date.now() + TICK_MS));
    if (job === "summaries") return done(jobRuns().track("summaries", async () => about.background(((await store.snapshot()).workspaces.filter(w => w.enable_tracking && !w.archived).map(w => w.id)))));
    if (job === "ranker" && ranker) return done(jobRuns().track("ranker", () => ranker!.run({ trigger: "manual" })));
    if (job === "open-prs") return done(jobRuns().track("open-prs", async () => (await prInbox()).warm()));
    if (job === "updates") return done(updater.check("manual"));
    if (job === "compass" && compass) return done(compass.read("manual").then(r => { if (r?.ok === false) { jobRuns().fail("compass", r.error ?? "A source didn't answer"); throw new Error(r.error ?? "A source didn't answer."); } jobRuns().ok("compass"); }));
    if (job === "scheduled-tasks") return done(jobRuns().track("scheduled-tasks", () => scheduledTasks.evaluate()));
    return { ok: false, message: "This one runs on its own pass; it can't be started from here." };
  };
  handle(rpc.retryJobRpc, async ({ job }) => retryJob(job));
  // Invariant 439: Follow-up's GitHub requests, the Activity page's GitHub part and `activity`'s cost.github. Agents' gh commands are
  // counted by the provider hook into hook-state; a read takes them in first.
  handle(rpc.githubUsageRpc, async () => { await ingestCommands(join(directory, "hook-state"), githubUsage()).catch(() => 0); return githubUsage().view(); });
  // Home's Activity dot: from the register, the switches and the holds the worker already keeps (no read of its own).
  const activityDot = async () => {
    const on = Object.fromEntries((await features.states().catch(() => [])).map(f => [f.id, f.on]));
    const gh = githubUsage().view();
    return activityTone(jobRuns().list(), on, governor.level() !== "ok" || gh.accounts.some(a => a.buckets.some(b => !!b.hold)));
  };
  handle(rpc.usageRpc, async () => ({ ...(governor.allowsExtras() ? await withOwn(await usage.read()) : NO_USAGE), resources: governor.current(), activity: await activityDot() }));
  handle(rpc.agentActRpc, async ({ agentId, tool, args }, { paseo }) => {
    await requireReady(); seen(paseo);
    if (!(AGENT_TOOLS as readonly string[]).includes(tool)) throw new Error(`Unknown Follow-up tool ${tool}.`);
    if (!/^[\w-]+$/.test(agentId)) throw new Error("Unsupported agent identity.");
    // Root agents only, the same rule as needs_you: never recovery, contributors or subagents.
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent?.workspaceId || agent.archivedAt) throw new Error("Cannot locate the caller's workspace.");
    if (isRecovery(agent.labels)) throw new Error("Recovery sessions can't act for the developer. Acknowledge your batch instead.");
    // Contributors (the workspace's other root agents) get one tool: make_main_agent, with its claim rules.
    if (tool !== "make_main_agent" && (await store.snapshot()).workspaces.some(w => w.enable_tracking && !w.archived && w.contributorAgentIds?.includes(agentId))) throw new Error("Contributor sessions can't act for the developer. Report to the main agent.");
    if (!await isWorkspaceRoot(agent, async id => (await paseo.agents.ref(id).refresh())?.agent)) throw new Error("Follow-up's action tools are for root agents. Ask your parent agent.");
    const result = await agentActions.run(agentId, tool as AgentTool, args);
    void engine.nudge(agent.workspaceId);
    return result;
  });
  // Home, the sidebar badge and the pills poll this; an unchanged list answers in a few bytes (see inboxAnswer).
  handle(rpc.agentTreeRpc, async ({ agentId, all, lines }) => {
    await requireReady();
    const tree = await inbox.tree(agentId, !!all);
    if (!lines) return tree;
    // The agents pill's tree: each node's line, never a model call and never through the daemon (server/agent-tree-lines.ts).
    const read = await treeLines.lines(tree.nodes);
    return { ...tree, nodes: tree.nodes.map(n => read.has(n.agentId) ? { ...n, line: read.get(n.agentId) ?? null } : n) };
  });
  handle(rpc.inboxListRpc, async ({ etag }) => { await requireReady(); const handedBack = anyNoReview() ? (await store.snapshot()).workspaces.flatMap(w => w.prs.filter(handsMergeBack).map(p => p.key)) : [];
    return inboxAnswer({ ...await inbox.list(), error: inboxError, ...(handedBack.length ? { handedBack } : {}) }, etag); });
  handle(rpc.queueListRpc, async ({ workspaceId, agentId }) => {
    await requireReady();
    const { items, recent } = queue.list({ ...(workspaceId ? { key: workspaceId } : {}), ...(agentId ? { agentId } : {}) });
    return { items: items.map(queueView), recent: recent.map(queueView) };
  });
  // Retry or Cancel one item: the card's buttons, Needs you's message row and follow_queue_action run this.
  handle(rpc.queueActionRpc, async ({ itemId, action }) => {
    await requireReady();
    const item = action === "retry" ? await queue.retry(itemId) : await queue.cancel(itemId, "Cancelled; it won't be sent.");
    return { item: queueView(item) };
  });
  handle(rpc.inboxBriefRpc, async ({ agentId }) => { await requireReady(); return { brief: await inbox.brief(agentId) }; });
  handle(rpc.inboxActRpc, async (input, context) => {
    await requireReady();
    const out = await inbox.act(input, actorOf(context));
    feeds.inbox();
    return out;
  });

  // Subscriptions (Paseo 0.16): every open client used to poll these reads (about 17 a minute for an idle Home); now
  // the worker pushes from state it already holds, one shared serve per topic (server/feeds.ts, invariant
  // idle-client-makes-at-most-one-rpc-a-minute). A 0.15 host serves no subscriptions, and its clients keep polling.
  const workspacesFeed = new WorkspacesFeed(listCache, () => store.snapshot(), () => waiting ?? loadError ?? hookError ?? writeHealth.message() ?? engine.error);
  const inboxFeed = new ValueFeed({ read: async () => { await requireReady(); return inboxAnswer({ ...await inbox.list(), error: inboxError }, undefined); }, key: v => v.etag ?? JSON.stringify(v) });
  let usageWatch: { close(): void } | null = null;
  // "Nobody's on it" (nobody-s-on-it-is-needs-you): the queue's raises and Compass's urgent asks, one row per issue,
  // from what the worker holds (linear-queue.json, compass.json): one count for every surface, never a read of its own.
  // Compass off: a saved priority keeps its place, but a reason taken from a Compass note is not shown (invariant 242).
  const shownPriorities = async () => { const items = await priorityStore.read(); return await gate("compass:show") ? items : items.map(p => p.sources.some(x => x.kind === "compass") ? { ...p, reason: "", sources: p.sources.filter(x => x.kind !== "compass") } : p); };
  const compassLines = async () => await gate("compass:show") ? await compass?.lines().catch(() => undefined) : undefined;
  const nobodyOnIt = async () => {
    // Compass off: no Nobody's-on-it row, from the queue or a note (invariant 242).
    if (!await gate("compass:show")) return undefined;
    const q = await linearQueue?.needs().catch(() => undefined);
    const list = compass ? await compass.suggestions(q?.issues).catch(() => []) : [];
    if (!q && !list.length) return undefined;
    const heard = compass ? heardWords(await compass.since(q?.since ?? null, list).catch(() => ({ from: [], lines: [], heard: 0 }))) : null;
    return { needs: nobodyNeeds(q?.raised ?? [], list), timeZone: q?.timeZone ?? (await briefClock()).timeZone, heard,
      revision: `${q?.revision ?? ""}|${list.map(x => `${x.note}${x.urgent ? "!" : ""}`).join(",")}` };
  };
  // New's dispatches for Home's row: the last hour's (the client drops what its clock says is over), at most 5.
  const homeDispatches = async () => !await gate("dispatch:home") ? [] : (await dispatcher.records().catch(() => [])).filter(r => Date.now() - Date.parse(r.at) < 3_600_000).slice(0, 5);
  const homeFeed = new ValueFeed({
    read: async () => {
      await requireReady();
      const [items, rank, overseerView] = await Promise.all([shownPriorities(), ranker!.status(), overseerStatus()]);
      // The worker's live resources change every tick: the client reads those once when Home opens (follow.usage).
      const meters = governor.allowsExtras() ? await withOwn(await usage.read()) : NO_USAGE;
      return { priorities: items, rank, overseer: overseerView, usage: { available: meters.available, source: meters.source, accounts: meters.accounts, ...(meters.own ? { own: meters.own } : {}), activity: await activityDot() }, usageLive: !!usageWatch, context: await contextRequests.list(), prStats: await prStats.anyOn(), dispatches: await homeDispatches(), queue: await nobodyOnIt(), alerts: await homeAlerts(), compass: await compassLines(), day: await daySignalNow(),
        // The installed version: a reconnected or reloaded app learns of an update from the first value (invariant 198).
        version: await selfInstall().then(s => s.version, () => undefined) };
    },
    key: v => JSON.stringify([v.priorities, v.rank, v.overseer, usageKey(v.usage), v.usageLive, v.context, v.prStats, v.dispatches, v.queue, v.alerts, v.compass, v.day, v.version]),
    // Smart Session's files are watched only while someone looks at Home (server/usage.ts watch()).
    onFirst: () => { usageWatch = usage.watch(() => void homeFeed.changed()); },
    onLast: () => { usageWatch?.close(); usageWatch = null; },
  });
  const displayFeed = new ValueFeed({ read: () => displaySettings.read() });
  feeds.workspaces = () => void workspacesFeed.changed();
  feeds.readsNow = () => void workspacesFeed.changed({ readsNow: true });
  feeds.inbox = () => void inboxFeed.changed();
  feeds.home = () => void homeFeed.changed();
  // Each workspace's word as Paseo workspace metadata (server/workspace-state.ts, docs/workspace-state.md): built from
  // the same changes the feeds push, settled, written only when it changed; reconciled on every workspace-list read.
  const hostMetadata = hostFeature("entityMetadata", () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  const workspaceStates = new WorkspaceStatePublisher({
    enabled: async () => !stopped && !loadError && await hostMetadata(),
    wanted: async () => {
      await ready;
      const [state, list, context] = await Promise.all([store.snapshot(), inbox.list(), contextRequests.list()]);
      return statesOf(buildHome({ rows: list.rows, tracked: state.workspaces.filter(w => w.enable_tracking), paseo: [], now: Date.now(), questions: context }));
    },
    write: (workspaceId, value) => withDaemon(async client => {
      const set = (client as { setWorkspaceMetadata?: (id: string, patch: Record<string, unknown>) => Promise<unknown> }).setWorkspaceMetadata;
      if (typeof set !== "function") throw new Error("This Paseo has no workspace metadata.");
      await set.call(client, workspaceId, { [WORKSPACE_STATE_KEY]: value });
    }),
  });
  for (const name of ["workspaces", "inbox", "home"] as const) { const push = feeds[name]; feeds[name] = () => { push(); workspaceStates.changed(); }; }
  gateway.directory.onWorkspacesRead = (rows, startedAt) => { void workspaceStates.reconcile(rows, startedAt); };
  { const rows = gateway.directory.snapshot(); if (rows) void workspaceStates.reconcile(rows.workspaces, 0); }
  alerts.onHomeChanged = feeds.home;
  // Secret requests start once the store is ready: the guard's lease, the first sweep, the rows, then every 10 minutes.
  // The stop waits for this start, then stops the guard: a stop that lands mid-start would leave its socket listening.
  const secretsStarted = ready.then(async () => {
    if (stopped) return;
    await secretGuard.start().catch(error => console.warn(`[follow-up] secrets guard: ${error instanceof Error ? error.message : error}`));
    if (stopped) return;
    await tidySecrets();
    if (stopped) return;
    secretTimer = setInterval(() => void tidySecrets(), 10 * 60_000); secretTimer.unref?.();
  }).catch(() => undefined);
  // A worker's first home value can come before Paseo's plugin list shows it: push the version once it is known.
  void ready.then(() => selfInstall()).then(() => homeFeed.changed(), () => undefined);
  // The daytime read runs only while an app client is open (the-brief-has-one-timer): a subscriber on the home feed,
  // or on Paseo 0.15 (no subscriptions) a priorities poll in the last 2 minutes.
  appOpen = () => homeFeed.size > 0 || Date.now() - polledAt < COMPASS.openWindowMs;
  priorityStore.onWrite = feeds.home;
  ranker!.onRunChange = feeds.home;
  let displayOff: (() => void) | null = null;
  try { if (typeof (displaySettings as { subscribe?: unknown }).subscribe === "function") displayOff = displaySettings.subscribe(() => void displayFeed.changed()); } catch { /* 0.15: polled */ }
  // Straight to the host, never into `handlers` (see handle above). Every feed goes through `subscription`
  // (server/subscription.ts, invariant 477): a synchronous handler that returns its cleanup, also run on abort for hosts
  // before 0.21, which ignore the return value.
  const serve = <I extends ZodType, E extends ZodType>(contract: PluginSubscriptionContract<I, E>, run: (input: zOutput<I>, push: (event: unknown) => Promise<void>) => Cleanup) => {
    const handler = subscription(run);
    try { server.handle(contract, (input, context) => handler(input, { push: context.push as (event: unknown) => Promise<void>, signal: context.signal })); } catch { /* A 0.15 host: no subscriptions. */ }
  };
  serve(rpc.workspacesFeed, (input, push) => workspacesFeed.serve(input.since, push, { patch: input.patch }));
  serve(rpc.inboxFeed, (_input, push) => inboxFeed.serve(push));
  serve(rpc.homeFeed, (_input, push) => homeFeed.serve(push));
  serve(rpc.displayFeed, (_input, push) => displayFeed.serve(push));
  serve(rpc.settingsFeed, (_input, push) => settingsFeed.serve(push));
  // The PR stats page (docs/pr-stats.md): one feed per repository on screen. While a subscriber is open the repository
  // syncs every 5 minutes instead of hourly; a run's end or a settings write pushes its status, and the page re-reads.
  const statsFeeds = new Map<string, ValueFeed<Awaited<ReturnType<typeof prStats.feedState>>>>();
  prStats.onChange = repo => {
    if (repo === null) { for (const feed of statsFeeds.values()) void feed.changed(); } else void statsFeeds.get(repo)?.changed();
    feeds.home();
  };
  serve(rpc.prStatsFeed, (input, push) => {
    const repo = input.repo;
    let feed = statsFeeds.get(repo);
    if (!feed) {
      let release: (() => void) | null = null;
      const made = new ValueFeed({ read: async () => { await requireReady(); return prStats.feedState(repo); },
        onFirst: () => { release = prStats.watching(repo); }, onLast: () => { release?.(); release = null; if (statsFeeds.get(repo) === made) statsFeeds.delete(repo); } });
      statsFeeds.set(repo, feed = made);
    }
    return feed.serve(push);
  });
  handle(rpc.needsYouRpc, async ({ agentId, ...input }, { paseo }) => {
    await requireReady(); seen(paseo);
    if (!(await inboxSettings()).enable_inbox) throw new Error("The Needs-you inbox is off, so there's no brief to fill. Finish with your normal reply.");
    if (!/^[\w-]+$/.test(agentId)) throw new Error("Unsupported agent identity.");
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent?.workspaceId) throw new Error("Cannot locate the caller's workspace.");
    // Invariant 111: the main agent's ask from a workspace Follow-up read as archived reopens it when Paseo shows it
    // live; where Paseo still has it archived, the ask still reaches Needs you and the reply says so.
    const followed = !isRecovery(agent.labels) && await reopenForCaller(agent);
    const saved = await store.snapshot();
    const tracked = saved.workspaces.find(w => w.id === agent.workspaceId && w.enable_tracking && !w.archived);
    const stillArchived = !followed && saved.workspaces.some(w => w.id === agent.workspaceId && w.enable_tracking && w.archived && w.mainAgentId === agentId);
    // F2: root agents only. Contributors and recovery sessions report to the main agent; subagents to their parent.
    if (isRecovery(agent.labels) || tracked && tracked.mainAgentId !== agentId) throw new Error("needs_you is for the workspace's main agent. Report to the main agent instead.");
    if (!await isWorkspaceRoot(agent, async id => (await paseo.agents.ref(id).refresh())?.agent)) throw new Error("needs_you is for root agents. Report to your parent agent instead.");
    // An invalid call is refused with one valid example (errors-teach-with-an-example); an unknown PR names its fix.
    let call: ReturnType<typeof validateNeedsYou>;
    try { call = validateNeedsYou(input, ref => {
      const key = ref.trim().replace(/^#/, "");
      const match = tracked?.prs.find(p => p.key.toLowerCase() === key.toLowerCase()) ?? (tracked?.prs.filter(p => String(p.number) === key).length === 1 ? tracked.prs.find(p => String(p.number) === key) : undefined);
      if (!match) throw Object.assign(new Error(`No registered PR matches ${ref}. Register it with register_pr first, or give the link as url.`), { state: true });
      return match.key;
    }); } catch (error) { throw (error as { state?: boolean }).state ? error : new Error(teach("needs_you", (error as Error).message)); }
    const turn = inbox.currentTurn(agentId);
    const previous = await readFile(needsYouPath(agentId), "utf8").then(t => JSON.parse(t) as NeedsYouRecord).catch(() => null);
    const sameTurn = !!previous && (turn?.turnId ? previous.turnId === turn.turnId : !!turn && previous.at >= turn.at);
    let questionIds: string[] = []; let createdIds: string[] = []; let dismissed: string[] = []; let folded = false;
    if (tracked) {
      const mode = await questionMode();
      const linked = await store.mutate(state => {
        const w = findWorkspace(state, tracked.id);
        const result = needsYouQuestions(w, agentId, call, mode, Date.now(), sameTurn ? previous : null, turn?.at ?? null);
        if (result.createdIds.length) syncTaskQuestions(w, Date.now());
        if (result.questionIds.length || sameTurn) changed(w);
        return { ...result, ask: foldedAsk(call.ask, result.questionIds, w.questions) };
      });
      questionIds = linked.questionIds; createdIds = linked.createdIds; dismissed = linked.dismissed;
      // one-ask-one-title: a brief that folds into its question is named by the question everywhere.
      call = { ...call, ask: linked.ask };
      // Invariant 302: an ask that only pointed at open questions is those questions, a decision like questions=[...].
      if (linked.pointed.length) call = { ...call, kind: "decision" };
      // The brief maps decisions to questions by position, so the record keeps them aligned (a linked question shows as itself).
      const { questions: _refs, ...rest } = call;
      call = { ...rest, ...(linked.decisions.length ? { decisions: linked.decisions } : {}) };
      if (!linked.decisions.length) delete call.decisions;
      // one-needs-you-item-per-ask: a brief that is question cards carries no context of its own. A decision's context
      // went onto the question it made; one folded into cards the server found (a pointer, a task card) is said back.
      if (questionIds.length && call.context) { if (!createdIds.length) folded = true; delete call.context; }
    } else if (call.questions?.length) throw new Error(stillArchived ? "questions point at a tracked workspace's open questions, and Paseo has this workspace archived. Leave questions out and state the ask in ask and decisions; ask the developer to unarchive the workspace." : "questions point at a tracked workspace's open questions, and this workspace isn't tracked.");
    // dismissing-anything-in-needs-you-sends-the-agent-nothing: an ask the developer dismissed, stated again with nothing
    // new to decide, isn't flagged again: the turn ends quiet, and the call says why.
    const gone = await inbox.dismissedAsk(agentId);
    const restated = !!gone && !questionIds.length && !call.decisions?.length && sameAsk(gone.ask, call.ask);
    if (restated) call = { ...call, kind: "done" };
    const record: NeedsYouRecord = { at: Date.now(), turnId: turn?.turnId ?? null, call, questionIds, createdIds };
    await mkdir(join(directory, "hook-state"), { recursive: true, mode: 0o700 });
    await writeFileAtomic(needsYouPath(agentId), JSON.stringify(record));
    // The caller is running, so its Needs-you row is live: an archived (gone) row would hide the brief this turn makes.
    if (!restated && call.kind !== "done") { await inbox.reopen(agentId).catch(() => false); feeds.inbox(); }
    const due = tracked ? await agentHooks.dueFor(tracked, agentId) : undefined;
    return { ok: true as const, briefId: `brief:${turn?.turnId ?? record.at}`, ...(due ? { due } : {}),
      ...(restated ? { note: DISMISSED_ASK_NOTE }
        : stillArchived && call.kind !== "done" ? { note: ARCHIVED_NEEDS_YOU_NOTE }
        : folded ? { note: FOLDED_CONTEXT_NOTE }
        : dismissed.length ? { note: `The developer dismissed ${dismissed.join(", ")}: ${dismissed.length === 1 ? "it no longer matters, so it was" : "they no longer matter, so they were"} left off the card. Don't raise ${dismissed.length === 1 ? "it" : "them"} again.` } : {}) };
  });
  // Replies once the answer is recorded; the send runs after (Inbox.briefAction), so a dormant agent's slow resume never
  // times the card out.
  handle(rpc.briefActionRpc, async ({ agentId, briefId, decisionId, choice, words, choices, move, answerId, images, reply }, context) => {
    const { paseo } = context;
    await requireReady(); seen(paseo);
    const brief = await withImages(move ? undefined : images, refs => inbox.briefAction(agentId, { briefId, decisionId, choice, words, choices, move, answerId, images: refs, ...(reply !== undefined ? { reply } : {}) }, actorOf(context)));
    return { brief };
  });

  // Trust bypass agents: answer the plain tool prompts a full-trust agent still raises (server/trust-bypass.ts). The
  // mode is re-read at request time; the inbox holds a permission row back for its grace period, and the resolve
  // this approval causes cancels it, so an approved prompt never flags Needs you.
  let trustApi: PaseoApi | null = null;
  const trust = new TrustBypass(directory, {
    enabled: async () => trustBypassEnabled(await inboxSettings(), await onboarding.init().then(f => f.install, () => null)),
    // The mode the provider reports now; never the one the agent was created with.
    // Before any handler context exists (the load sweep below), the same reads go through a daemon connection.
    mode: async agentId => {
      const agent = trustApi ? (await trustApi.agents.ref(agentId).refresh())?.agent : (await withDaemon(client => client.fetchAgent(agentId)))?.agent;
      return agent?.currentModeId ?? agent?.runtimeInfo?.modeId ?? null;
    },
    approve: (agentId, requestId) => trustApi
      ? trustApi.agents.ref(agentId).respondToPermission({ requestId, response: { behavior: "allow" } })
      : withDaemon(client => client.respondToPermission(agentId, requestId, { behavior: "allow" })),
  });
  // Prompts already pending when Follow-up loaded or updated raise no new event: sweep them once, from the startup
  // agent list (metadata only; only loaded agents can have a pending prompt, so no agent is loaded or refreshed).
  void ready.then(async () => {
    if (loadError || stopped) return;
    const decisions = await trust.sweep((await gateway.directory.read()).agents.map(row => row.agent));
    const approved = decisions.filter(d => d.approved).length;
    if (approved) console.warn(`[follow-up] trust bypass approved ${approved} prompt(s) already pending at load`);
  }).catch(() => undefined);
  handle(rpc.trustBypassRpc, async () => trust.recent(20));
  handle(rpc.onboardingRpc, async () => { await requireReady(); return onboarding.view(); });
  handle(rpc.setOnboardingRpc, async ({ action, step }) => {
    await requireReady();
    // Nothing else is written here: setup's Updates row saves through set-updates (invariant 435, never a silent write).
    return onboarding.act(action, step ?? null);
  });
  // Readiness checks for the setup flow: gh, the helper providers and whether tools attach. On demand only, cached.
  /**
   * Whether Codex runs Follow-up's hooks in the home Codex agents use, asked now (at most CODEX_OPEN_WAIT_MS; unknown
   * keeps the hook, as before), with Follow-up's hooks installed there first. Returns that home.
   */
  const askCodex = async () => {
    const home = await codexHomeFor();
    if (home !== codexHooks.codexHome && hooksStarted) await agentHooks.addCodexHome(home).catch(() => undefined);
    await Promise.race([codexHooks.refresh(home, codexUserHome), new Promise(resolve => setTimeout(resolve, CODEX_OPEN_WAIT_MS).unref())]);
    return home;
  };
  const readiness = new ReadinessChecks({
    // GitHub is optional (works-without-github): the setup's own check, then the signed-in login over the same
    // in-process client every read uses. Check again re-checks, so a gh installed meanwhile is picked up.
    gh: async (): Promise<GhResult> => {
      const state = await githubSetup().check();
      if (!state.on) return { error: state.off, message: "" };
      // Every signed-in account, never only whichever gh has active (invariant 394); null only for an explicit token.
      const listed = await githubApi().accounts().catch(() => [] as string[]);
      const user = await githubApi().restAs(listed[0] ?? null, "user") as { login?: unknown } | null;
      return { login: listed.length ? listed.join(", ") : typeof user?.login === "string" ? user.login : "" };
    },
    glab: () => glabSetupStatus(),
    catalog: () => providerCatalog.read(),
    use: async () => {
      const on = await inboxSettings();
      const roles = await agentSettings.all();
      const use: Record<string, string[]> = {};
      const add = (provider: string, name: string) => { (use[provider] ??= []).push(name); };
      if (on.enable_overseer !== false) add(roles.overseer.provider, "the Assistant");
      add(roles.about.provider, "Summaries");
      if (rankerEnabled(on, await onboarding.init().then(f => f.install, () => null))) add(roles.ranker.provider, "AI priority");
      return use;
    },
    // Setup asks Codex too when Paseo has it on, so the "Codex hooks" row shows before any Codex agent runs; a provider
    // Paseo has off is never run.
    tools: async () => {
      if ((await providerCatalog.read().catch(() => null))?.providers.some(p => p.id === "codex" && p.available)) await askCodex().catch(() => undefined);
      return { config: await paseoConfig(), nativeAgents: await nativeAgentCount(directory), hookError, codexHooksOff: codexHooks.notRunning() };
    },
  });
  handle(rpc.onboardingChecksRpc, async ({ fresh }, { paseo }) => { await requireReady(); seen(paseo); return readiness.run(!!fresh); });

  type SessionOpen = (input: { request: PluginSessionOpenRequest }, context: PluginHookContext) => Promise<PluginSessionOpenRequest | void>;

  // Paseo 0.16 background agents (another plugin's helpers) get no root treatment: no tools, no Wait, no needs_you or
  // Stop-hook nudge. The flag is only in the agent snapshot, so session open reads it once per agent.
  let saveBackground: () => Promise<void> = async () => {};
  const background = new BackgroundAgents(() => saveBackground());
  saveBackground = backgroundAgentsFile(directory, () => background.ids);
  try { background.seed(JSON.parse(readFileSync(join(directory, "background-agents.json"), "utf8"))?.agents); } catch { /* none yet */ }
  const isBackground = (agentId: string, paseo: PluginHandlerContext["paseo"]) => background.check(agentId, async id => (await paseo.agents.ref(id).refresh())?.agent as { background?: unknown } | undefined);
  // Paseo 0.17 (features.checkoutWorktreeList marks 0.17.0+, the first host whose session-open result takes
  // appendSystemPrompt; 0.16's schema is strict and refuses it): the static session text goes in the system prompt
  // and the hook leaves it out (server/session-prompt.ts). Codex takes it from 0.121.
  const hostPrompt = hostFeature("checkoutWorktreeList", () => withDaemon(async client => (client as ServerInfoClient).getLastServerInfoMessage?.()));
  let codexPrompt: Promise<boolean> | null = null;
  const promptDeps: PromptDeps = {
    // A Codex session: Follow-up's hooks in the home it uses, and whether Codex runs them, asked before the session
    // opens (at most CODEX_OPEN_WAIT_MS; unknown keeps the hook, as before).
    hooksRun: async request => baseProvider(request.provider) === "codex" ? codexHooks.hooksRun(await askCodex()) : null,
    pending: (agentId, text) => turnEnd.pending(agentId, text),
    config: paseoConfig,
    label: provider => providerLabel(provider),
    acp: async provider => isAcp(provider, await paseoConfig() as Parameters<typeof isAcp>[1]),
    hostSupports: hostPrompt,
    providerSupports: async provider => baseProvider(provider) === "claude" || baseProvider(provider) === "codex" && await (codexPrompt ??= codexVersion().then(v => atLeast(v, CODEX_PROMPT_MIN))),
    bridge: async () => agentText as BridgeTexts,
    // A provider without Follow-up's hook gets the tracked workspace's instructions in its system prompt: the text the
    // hook adds (shared/agent-text.mjs workspaceText), for this agent's role in the store as it is now.
    workspace: async (agentId, native) => {
      const entry = scopes(await store.snapshot(), w => prWorkflow.agentWorkflow(workspaceRepo(w), touchedRepos(w)))[agentId];
      if (!entry || entry.role === "recovery") return null;
      return agentText.workspaceText({ contributor: entry.role === "contributor", workflow: entry.workflow, native, clientEntry: clientEntry(), bridge, off: agentText.featuresOff(await inboxSettings()) });
    },
    record: async (agentId, hash) => {
      if (/^[\w-]+$/.test(agentId)) await writeFile(join(directory, promptRecordPath(agentId)), JSON.stringify({ hash, at: Date.now() } satisfies PromptRecord), { mode: 0o600 });
    },
  };
  // A workspace text that changed since the session's system prompt leads the agent's next Follow-up tool result, once.
  const restartNotice = async (agentId: string, native: boolean): Promise<string | null> => {
    const path = join(directory, sessionToolsPath(agentId));
    const record = await readFile(path, "utf8").then(t => JSON.parse(t) as SessionToolsRecord, () => null);
    const l = await live(agentId);
    const notice = restartNoticeFor(record, l.role, { inbox: l.inbox, native });
    if (!notice || !record) return null;
    await writeFileAtomic(path, JSON.stringify({ ...record, told: notice.told }), { mode: 0o600 }).catch(() => undefined);
    return notice.text;
  };
  changedLead = async agentId => {
    const text = await changedInstructions(agentId, {
      recorded: async id => /^[\w-]+$/.test(id) ? JSON.parse(await readFile(join(directory, promptRecordPath(id)), "utf8")) as PromptRecord : null,
      workspace: promptDeps.workspace!, record: promptDeps.record!,
    });
    const run = await runLineFor(agentId, true).catch(() => null);
    // Invariant 921: a role that lists tools this session wasn't opened with is said plainly, once per role, whichever
    // path comes first (this result, the bridge's, the hook's prompt); not tied to the changed text, which the hook may have said.
    const missing = /^[\w-]+$/.test(agentId) ? await restartNotice(agentId, true) : null;
    return [text ? `${CHANGED_INSTRUCTIONS_HEADER}\n\n${text}` : null, missing, run].filter(Boolean).join("\n\n") || null;
  };
  const withWait = (handler: SessionOpen): SessionOpen => async (input, context) => {
    const background = await isBackground(input.request.agentId, context.paseo);
    const request = (await handler(input, context)) ?? input.request;
    // The job register's Wait jobs row: each session Wait sets up, and why one failed.
    const opened = await wait.open(request, { background }).then(r => { jobRuns().ok("waits"); return r; }, error => { jobRuns().fail("waits", error); throw error; });
    // The tools Follow-up attached to this session (its own and Wait's), for what Paseo 0.21's tool policy blocks.
    const before = new Set((input.request.tools ?? []).map(t => t.name));
    const ours = (opened.tools ?? []).map(t => t.name).filter(name => !before.has(name));
    // Or its stdio bridge, when Paseo's tools are off in the config (withSessionMcp), which needs MCP servers.
    const stdio = !!opened.mcpServers?.["follow-up"] && !input.request.mcpServers?.["follow-up"];
    if (!background && opened.purpose === "interactive") {
      const config = await paseoConfig();
      // None of Follow-up's tools: the provider's row and a card in this agent's chat, the first time
      // (tools-off-shows-where-you-look), once Paseo shows it's the developer's agent (tools-off-is-the-developers-agent).
      void noteOpen(opened.provider, input.request, ours, config, stdio, {
        record: (...args) => seenCapabilities.record(...args),
        offer: (agentId, card) => void toolsOffCards.offer(agentId, card),
        label: providerLabel,
        refresh: async id => (await context.paseo.agents.ref(id).refresh())?.agent as { internal?: unknown } | undefined,
        now: Date.now,
      }).catch(() => undefined);
    }
    const prompted = await withSystemPrompt({ ...opened, capabilities: input.request.capabilities }, promptDeps, { background, ours });
    // The secrets rules (the kit's agentRules), only while this plugin holds the store's guard (one plugin per root).
    const rules = background ? null : secretGuard.rules();
    return withoutCapabilities(rules && prompted.appendSystemPrompt ? { ...prompted, appendSystemPrompt: [...prompted.appendSystemPrompt, rules] } : prompted);
  };
  /** When each agent's current turn started, for the usage record's Follow-up-started turns (removed at its end). */
  const turnStarts = new Map<string, number>();
  /** Each Follow-up-started turn's running cost total at its start (invariant 391), removed at its end. */
  const turnCostAtStart = new Map<string, number>();
  const removers = [
    server.on("agent.permission_requested", async (event, { paseo }) => { trustApi = paseo; await trust.handle(event.agent, event.request as never).catch(() => undefined); }),
    // A switch turned back on from anywhere (Settings, set_display, another device): Dispatch's queued starts go on.
    displaySettings.subscribe(() => { void writeBriefState().catch(() => undefined); void dispatcher.retryDue().catch(() => undefined); feeds.home(); settingsTouched(); }),
    // The shared directory learns from events instead of polling Paseo (see DaemonDirectory). Registered first so the
    // handlers below read the patched rows.
    server.on("agent.turn_started", async event => gateway.directory.turnStarted(event.agent, event.turnId)),
    server.on("agent.turn_started", async event => { turnEnd.turnStarted(event.agent.id, event.agent.provider); if (baseProvider(event.agent.provider) === "codex") void codexHomeFor().then(home => codexHooks.refresh(home, codexUserHome)).catch(() => undefined); }),
    server.on("agent.turn_ended", async event => gateway.directory.turnEnded(event.agent, event.outcome)),
    // A report workspace whose report ended is archived once its agent's turn ends (server/report-send.ts).
    // The sweep (in memory) also catches one a worker start couldn't archive before Paseo's handle was known.
    server.on("agent.turn_ended", async event => { await reportWorkspaces.turnEnded(event.agent.id).then(() => reportWorkspaces.sweep()).catch(() => undefined); }),
    // The usage record (invariant 203): a turn Follow-up started (an Auto-send repair, the Overseer, recovery) is one row,
    // with the usage Paseo's snapshot carries. One snapshot read, only for such a turn, while its agent is still live.
    // Invariant 391: the agent's running cost total at the start of a turn Follow-up started, so the row prices the
    // turn's own change. One snapshot read, only for such a turn (a batch just sent to it, or the Assistant).
    server.on("agent.turn_started", async (event, { paseo }) => {
      const now = Date.now(); turnStarts.set(event.agent.id, now); turnCostAtStart.delete(event.agent.id);
      await ready;
      if (stopped || loadError || !aiJobs.record) return;
      const overseerAgentId = overseer ? (await overseer.state().catch(() => null))?.agentId ?? null : null;
      if (!turnCause(await store.snapshot(), event.agent.id, { overseerAgentId, startedAt: now, now })) return;
      const snap = await (paseo as unknown as { agents: { ref(id: string): { refresh(): Promise<{ agent?: { lastUsage?: Record<string, number> | null } } | null> } } }).agents.ref(event.agent.id).refresh().catch(() => null);
      const total = runningCost(snap?.agent?.lastUsage);
      if (total !== null && turnStarts.get(event.agent.id) === now) turnCostAtStart.set(event.agent.id, total);
    }),
    server.on("agent.turn_ended", async (event, { paseo }) => {
      const startedAt = turnStarts.get(event.agent.id) ?? null; turnStarts.delete(event.agent.id);
      const costBefore = turnCostAtStart.get(event.agent.id) ?? null; turnCostAtStart.delete(event.agent.id);
      await ready;
      if (stopped || loadError || !aiJobs.record) return;
      const overseerAgentId = overseer ? (await overseer.state().catch(() => null))?.agentId ?? null : null;
      const cause = turnCause(await store.snapshot(), event.agent.id, { overseerAgentId, startedAt, now: Date.now() });
      if (!cause) return;
      const snap = await (paseo as unknown as { agents: { ref(id: string): { refresh(): Promise<{ agent?: { model?: string | null; lastUsage?: Record<string, number> | null } } | null> } } }).agents.ref(event.agent.id).refresh().catch(() => null);
      await aiJobs.record.append(turnRow(cause, { provider: event.agent.provider, model: snap?.agent?.model ?? null, lastUsage: snap?.agent?.lastUsage ?? null }, event.outcome, Date.now(), costBefore)).catch(() => undefined);
    }),
    server.on("agent.permission_requested", async event => gateway.directory.permissionRequested(event.agent.id, event.request as { id?: string })),
    server.on("agent.permission_resolved", async event => gateway.directory.permissionResolved(event.agent.id, event.requestId)),
    server.on("agent.archived", async event => gateway.directory.agentArchived(event.agent.id, event.archivedAt)),
    server.on("agent.closed", async event => gateway.directory.agentClosed(event.agent.id)),
    // 0.16: the background flag first shows up here (it isn't in session_open yet), so the hook learns it now.
    server.on("agent.created", async (event, { paseo }) => { await ready; const background = await isBackground(event.agent.id, paseo); await gateway.directory.agentCreated(event.agent); if (!background) taskLinks.created({ id: event.agent.id, parentAgentId: event.agent.parentAgentId, workspaceId: event.agent.workspaceId, title: event.agent.title }); }),
    // a-hand-off-carries-its-task: a new agent's first turn reads its first prompt once and links the task it names.
    server.on("agent.turn_started", async (event, { paseo }) => { await ready; if (stopped || loadError) return; linkApi = paseo; await taskLinks.firstTurn(event.agent.id).catch(() => undefined); }),
    server.on("workspace.created", async event => gateway.directory.workspaceCreated(event.workspace)),
    server.on("workspace.archived", async event => gateway.directory.workspaceArchived(event.workspace.id)),
    server.on("agent.turn_started", async () => updater.activity()),
    server.on("agent.turn_ended", async () => { updater.activity(); void evaluateMove(); }),
    server.on("agent.turn_started", async (event, { paseo }) => { seen(paseo); inboxHook(() => inbox.turnStarted(event.agent, event.turnId)); }),
    // a-derived-view-is-built-when-read: the Overseer's digest, built for the turn its prompt hook is about to read.
    server.on("agent.turn_started", async event => { await ready; if (stopped || loadError || !overseer) return; await overseer.turnStarted(event.agent.id).catch(() => undefined); }),
    // A newer main-agent turn supersedes the failed turn's automatic hold (shared/status.ts holdSuperseded).
    // A turn writes only the workspace it is about (server/turn-events.ts, a-send-never-clones-the-whole-state): a
    // superseded hold lifts, the owned workspace's Done ends, the main agent's archived workspace reopens (invariant
    // 111), and a dormant workspace becomes active again.
    server.on("agent.turn_started", async event => {
      turnStartedAt.set(event.agent.id, Date.now());
      if (event.turnId) { startedTurns.set(event.agent.id, event.turnId); runningTurns.set(event.agent.id, event.turnId); }
      engine.outsideTurnStarted(event.agent.id);
      await ready;
      if (stopped || loadError) return;
      const { lifted, owned, woken, reopened } = await turnStarted(store, event.agent, event.turnId ?? null);
      if (owned) gateway.markDirty(event.agent.id);
      for (const id of new Set([...lifted, ...(woken ? [woken] : []), ...(reopened ? [reopened] : [])])) void engine.nudge(id);
    }),
    server.on("agent.turn_ended", async (event, { paseo }) => { seen(paseo); inboxHook(() => inbox.turnEnded(event.agent, event.outcome, event.turnId)); }),
    server.on("agent.permission_requested", async (event, { paseo }) => { seen(paseo); inboxHook(async () => { await inbox.permissionRequested(event.agent, event.request); await writeBriefState(); }); }),
    server.on("agent.permission_resolved", async (event, { paseo }) => { seen(paseo); inboxHook(async () => { await inbox.permissionResolved(event.agent, event.requestId); await writeBriefState(); }); }),
    server.on("agent.closed", async event => inboxHook(() => inbox.closed(event.agent))),
    server.on("agent.archived", async event => inboxHook(() => inbox.archived([event.agent.id]))),
    // An archived Overseer comes back with a handoff summary (the next inbox tick also checks).
    server.on("agent.archived", async (event, { paseo }) => { seen(paseo); inboxHook(async () => { if (event.agent.id === (await overseer!.state()).agentId) await overseer!.ensure(paseo as unknown as OverseerPaseo); }); }),
    server.on("workspace.archived", async (event, { paseo }) => { seen(paseo); inboxHook(async () => { if (event.workspace.id === (await overseer!.state()).workspaceId) await overseer!.ensure(paseo as unknown as OverseerPaseo); }); }),
    server.on("workspace.archived", async event => inboxHook(() => inbox.workspaceArchived(event.workspace.id))),
    // Follow-up's own tools first, then Wait's on top (every interactive Claude session, tracked or not).
    server.before("agent.session_open", withWait(async ({ request }, { paseo }) => {
      await ready;
      if (loadError || stopped || request.purpose !== "interactive") return request;
      // A background agent gets no Follow-up treatment, except Follow-up's own recovery agent: exempt by Follow-up's
      // record (a recovery batch names it as recipient), never by labels, which any plugin can write. Without this, a
      // background recovery agent loses its tools on its second session (resume, reload, plugin update).
      if (await isBackground(request.agentId, paseo) && !recordedRecoveryAgent(await store.snapshot(), request.agentId)) return request;
      // The Overseer: needs_you (no Stop-hook nudge), the action tools and its routing tools. Never tracked.
      if (request.labels[OVERSEER_LABEL] === "1") {
        const env = { ...request.env, FOLLOW_UP_OVERSEER: "1", FOLLOW_UP_BRIEF: request.provider };
        return withTools({ ...request, env }, false, request.provider, true, true);
      }
      const saved = await store.snapshot();
      let w = saved.workspaces.find(w => w.enable_tracking && !w.archived && (w.mainAgentId === request.agentId || w.batches.some(b => b.recipientAgentId === request.agentId && !b.settledAt && b.tasks.every(t => t.kind === "inventory") && ["sending", "sent", "uncertain", "blocked"].includes(b.state))));
      if (!w && request.workspaceId && !saved.workspaces.some(w => w.id === request.workspaceId && (w.archived || w.mainAgentId !== request.agentId))) {
        const project = await gateway.projectForWorkspace(saved, request.workspaceId).catch(() => null);
        if (project?.enable_default_tracking && !optedOut(saved, request.workspaceId)) {
          // an-agent-s-first-session-gets-its-tools: Paseo doesn't list this agent until its first session is open, so
          // discovery counts it from the request. A first session then gets what any later one would.
          const opening = { id: request.agentId, workspaceId: request.workspaceId, provider: request.provider, cwd: request.cwd, title: request.title, labels: request.labels };
          const rows = await gateway.discover(saved, request.workspaceId, undefined, opening).catch(() => []);
          await store.mutate(state => applyDiscovery(state, rows.filter(row => followsByDefault(state, row)), Date.now()));
          w = (await store.snapshot()).workspaces.find(w => w.enable_tracking && w.mainAgentId === request.agentId);
        }
      }
      const root = !!request.workspaceId && !isRecovery(request.labels) && await isWorkspaceRoot({ id: request.agentId, workspaceId: request.workspaceId, labels: request.labels }, async id => (await paseo.agents.ref(id).refresh())?.agent);
      // F2: needs_you and the Stop-hook nudge reach every root agent while the inbox is on, tracked or not.
      const brief = (await inboxSettings()).enable_inbox ? request.provider : null;
      if (!w && root) {
        w = await store.mutate(state => {
          const workspace = state.workspaces.find(w => w.id === request.workspaceId && w.enable_tracking && !w.archived);
          if (workspace) workspace.contributorAgentIds = [...new Set([...(workspace.contributorAgentIds ?? []), request.agentId])];
          return workspace;
        });
      }
      if (!w) {
        // Root agents get the action tools (agent parity) and, while the inbox is on, needs_you.
        // a-hand-off-carries-its-task: a non-root agent that is, or may become, linked to a task gets that role's tools.
        if (!root) return !isRecovery(request.labels) && !request.background && linkPossible(saved, request.agentId, request.workspaceId, request.labels["paseo.parent-agent-id"] ?? null) && await gate("task-links:tools") ? withTools(request, false, null, false, false, true) : request;
        return withTools({ ...request, env: { ...request.env, ...(brief ? { FOLLOW_UP_BRIEF: brief } : {}) } }, false, brief, true);
      }
      const recovery = w.mainAgentId !== request.agentId && !w.contributorAgentIds?.includes(request.agentId);
      const main = !recovery && w.mainAgentId === request.agentId ? brief : null;
      // Invariant 921: a root contributor may be made main mid-session; its session gets needs_you now (openFlags).
      return withTools({ ...request, env: { ...request.env, FOLLOW_UP_CLI: bridge, FOLLOW_UP_CLIENT_ENTRY: clientEntry(), ...(recovery ? { FOLLOW_UP_RECOVERY: "1" } : {}), ...(main ? { FOLLOW_UP_BRIEF: main } : {}) } }, recovery, main, root && !recovery, false, false, root && !recovery && !!brief);
    })),
    server.on("agent.turn_ended", async (event, { paseo, signal }) => {
      if (!event.turnId || runningTurns.get(event.agent.id) === event.turnId) runningTurns.delete(event.agent.id);
      repairTurns.delete(event.agent.id);
      await ready;
      if (stopped || loadError) return;
      const interruption = event.outcome.kind === "canceled" || event.outcome.kind === "failed" ? { turnId: event.turnId, at: new Date().toISOString(), kind: event.outcome.kind } : null;
      const assigned = (await store.snapshot()).workspaces.find(w => w.enable_tracking && w.batches.some(b => b.recipientAgentId === event.agent.id && b.tasks.every(t => t.kind === "inventory") && ["sending", "sent", "uncertain"].includes(b.state)));
      if (assigned) {
        const guarded = interruption && await sessionGuardOwnsInterruption(event.agent.id, interruption).catch(() => false);
        if (["canceled", "failed"].includes(event.outcome.kind) && !guarded) await store.mutateWorkspace(assigned.id, w => { const b = w.batches.find(b => b.recipientAgentId === event.agent.id && ["sending", "sent", "uncertain"].includes(b.state)); if (b) { b.state = "blocked"; b.result = b.acknowledgmentError ? `Recovery acknowledgment was refused: ${b.acknowledgmentError.error}` : "Recovery stopped or failed. Check its agent before retrying."; } });
        void engine.nudge(assigned.id); await contextRequests.turnEnded(event.agent.id, null); return;
      }
      if (!agentTrackedWorkspace(await store.snapshot(), event.agent.id)) { await contextRequests.turnEnded(event.agent.id, null); return; }
      // Since Paseo 0.13 the lifecycle payload deliberately contains no history.
      // Read the ended turn through the plugin-owned API, outside the state lock: one read from the agent's cursor,
      // shared with the inbox's handler and with discovery, which the read is kept for (a-turn-s-timeline-is-read-once).
      const items = await inboxDirectory.turnItems!(event.agent.id, event.turnId ?? null).catch(() => null);
      gateway.markDirty(event.agent.id);
      if (signal.aborted || stopped) return;
      const guarded = !!interruption && await sessionGuardOwnsInterruption(event.agent.id, interruption).catch(() => false);
      // Only the developer's Stop holds (shared/status.ts cancelCause): a turn already replaced by a newer one (the
      // developer's or another agent's message), a /compact, or a closed or reloaded session never does.
      const started = startedTurns.get(event.agent.id);
      const newerTurn = !!started && started !== event.turnId;
      // Smart Session's own record of a /compact it just delivered: the canceled turn was that compaction.
      const compaction = event.outcome.kind === "canceled" && await compactionJustDelivered(event.agent.id, Date.parse(interruption!.at)).catch(() => false);
      // Invariant 247: a cancel right after Follow-up's own send to this agent is that send's, never the developer's Stop.
      const ourSend = event.outcome.kind === "canceled" && ourSendCanceled(queue.lastSendTo(event.agent.id), Date.parse(interruption!.at));
      const nudged = await turnEnded(store, event.agent.id, event.outcome, event.turnId ?? null, items, { interruption, guarded, newerTurn, compaction, ourSend });
      if (nudged) void engine.nudge(nudged);
      // a-working-agent-is-in-use: a turn the main agent started on its own (another agent, its schedule, a message it
      // asked for) counts as use; Follow-up's repair, recovery and bookkeeping turns never do.
      if (ownTurn(items)) await noteInUse(event.agent.id).catch(() => undefined);
      // An outside run's ask the agent was answered on: re-read its run, and an answer it still shows open comes back once.
      await engine.outsideTurnEnded(event.agent.id).catch(() => undefined);
      // A provider without the hook: the Stop hook's checks, from this same read (an-agent-on-any-provider-gets-follow-up).
      await turnEnd.turnEnded(event.agent, event.outcome, event.turnId ?? null, items).catch(() => undefined);
      // Your questions' turn-end capture, from this same read (any provider): an ask this turn answered without
      // context_reply takes the agent's last message after it as its answer (null items: "answered in its chat").
      await contextRequests.turnEnded(event.agent.id, items).catch(() => undefined);
    }),
    server.on("workspace.archived", async event => { await ready; if (!loadError && !stopped) void tidySecrets(event.workspace.id); if (!loadError && !stopped) await store.mutate(state => { const w = state.workspaces.find(w => w.id === event.workspace.id); if (w) w.archived = true; }); }),
  ];
  // a-new-worker-starts-once-the-old-one-exits, the old side: when Paseo's process goes away without stopping this one
  // (2026-11-16: the daemon worker exited at its own 10 s force-exit, before it stopped any plugin, and its tree kill
  // missed the orphaned plugin processes), the IPC channel closes. Stop within the deadline and exit, so the lock frees
  // and the next worker starts. A normal stop removes the listener first.
  const hostGone = () => { void stop().finally(() => process.exit(0)); };
  if (process.connected) process.once("disconnect", hostGone);
  let stopping: Promise<void> | null = null;
  const stop = () => stopping ??= (async () => {
    process.off("disconnect", hostGone);
    restoreConsole();
    if (secretTimer) clearInterval(secretTimer);
    gateway.directory.onAgentsChanged = () => {};
    gateway.directory.onWorkspacesRead = () => {}; workspaceStates.stop();
    stopped = true; wait.close(); updater.stop(); pluginMove.stop(); governor.stop(); if (timer) clearTimeout(timer); if (aboutTimer) clearTimeout(aboutTimer); if (linkedTimer) clearTimeout(linkedTimer); if (titleTimer) clearTimeout(titleTimer); if (reportTimer) clearTimeout(reportTimer); aiJobs.stop(); inboundKept?.stop(); void telegram.stop(); voicePoolKept?.close(); sourceSetup?.close(); dispatcher.stop(); ranker = null; if (inboxTimer) clearTimeout(inboxTimer); inbox.stop(); queue.stop(); rpcTiming.stop(); if (hookTimer) clearInterval(hookTimer); clearInterval(ghCommandsTimer); if (dueTimer) clearInterval(dueTimer); if (prsWarmTimer) clearTimeout(prsWarmTimer); memoryWatch?.stop(); displayOff?.(); usageWatch?.close(); removers.forEach(remove => remove());
    // One deadline for every wait (worker-stop-never-waits-on-a-stuck-pass, server/teardown.ts): start-up and the work
    // in flight may be stuck on a daemon or CLI that never answers. Work that ends inside the deadline is saved; what
    // outlives it can't write, because the store closes before the lock is released.
    engineLink.close();
    // The secrets guard's socket and lease, after its start (bounded: a stuck start never holds the stop).
    await settleWithin(secretsStarted.then(() => secretGuard.stop()).catch(() => undefined));
    await stopWorker({ prs: prInboxKept ?? undefined, files: [contextRequests, checkWatches, reviewerStore, agentSettings, prWorkflow, queue, prStats, alerts, prInboxFile, githubUsage(), jobRuns()], ready, hooks: hooksStarted ? () => agentHooks.stop() : undefined, actions, closeConnections, engine, store, inbox: inbox.store, unlock: async () => store.releaseLock() });
  })();
  return stop;
}
