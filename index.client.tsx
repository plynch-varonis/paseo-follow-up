import { textNow } from "./client/i18n";
import { afterFirstPaint } from "./shared/first-paint";
import { setOpenActivity } from "./client/activity-link";
import { featureOnNow, followFeature } from "./client/features";
import { LEGACY_SETTINGS_SCREEN } from "./shared/legacy";
import { announceWorkspaceState } from "./client/workspace-state";
import { openAgentChat, openLinkQuietly, LinkBrowser } from "./client/open-link";
import { archiveAgent } from "./client/agent-tree";
import { contributeDisplay } from "./client/display";
import { displayValues } from "./client/display-store";
import { headerButtonOpens, newViewOn } from "./shared/display";
import { pressHeader, type HeaderLayout } from "./shared/header-press";
import { createNewKey, createSearchKey, followDisplayKeys, installSearchShortcut, searchPress } from "./client/search-key";
import { actionsHost, installAnywhereActions, SEARCH_KEYWORDS } from "./client/anywhere-actions";
import { requestSearch } from "./client/search-focus";
import { contributeNewRow } from "./client/new-entry";
import { contributeCatchUpRow } from "./client/sidebar-rows";
import { bindOpenPrPage } from "./client/pr-link";
import { linkParams } from "./shared/pr-link";
import { contributePrsRow, prsEntryShown, prsNoun, PRS_SCREEN, subscribePrsNoun, subscribePrsOffered } from "./client/prs-entry";
import { PrsPage } from "./client/prs";
import { useViewChoice } from "./client/view-choice";
import { openSettingAt } from "./client/settings-reveal";
import { openFold } from "./client/fold";
import { PRS_SETTINGS } from "./shared/settings-nav";
import { NEW_ICON, NEW_NAME, OLD_NAMES } from "./shared/new-name";
import { closeNew, newShowing, openNew, setNewFallback, type NewRequest } from "./client/new";
import { newOneShot } from "./client/one-shot";
import { withButtonVisibility } from "./client/button-visibility";
import { type PluginClientContext, type PluginButtonRegistration, type PluginScreenProps, type PluginSurfaceProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { FollowSettings } from "./client/settings";
import { FollowHome, HOME_SCREEN } from "./client/home";
import { setOpenStats } from "./client/pr-stats-settings";
import { setOpenUsage } from "./client/agents";
import { StatsPage, type StatsParams, type StatsRepoLink } from "./client/pr-stats";
import { MODE } from "./shared/catch-up";
import { FollowPanel } from "./client/panel";
import { AssistantSide } from "./client/assistant-side";
import { Dimensions } from "react-native";
import { createPaseoWorkspaces, useHomeModel, HostWorkspaces, type PaseoWorkspaces } from "./client/home-data";
import { waitingFor, waitingForPr } from "./shared/home";
import { createHomeExtras } from "./client/home-view";
import { setContextSource } from "./client/context-source";
import { contributeChat } from "./client/chat";
import { contributeCreated } from "./client/created";
import { contributeMoments } from "./client/moments";
import { dockBesideChat } from "./client/open-steps";
import { hasFeeds } from "./client/feeds";
import { createLiveStore, headerIcon, sidebarItem } from "./client/live";
import { FOLLOW_UP_ICON } from "./client/follow-up-icon";
import { contributeFollowUpPill } from "./client/pill";
import { contributeRowBadges } from "./client/row-badges";
import { withTypeScale } from "./client/type-scale";
import { LargeRedirect, LARGE_SCREEN } from "./client/large";
import { bindDismissInbox } from "./client/dismiss";
import { createInboxStore } from "./client/inbox-store";
import { keepLastKnown, needsFleetHost, noteFleetHost, noteLastKnownHost, notedHost, startLastKnownClient } from "./client/last-known";
import { appVisible, onVisibilityChange } from "./client/visibility";
// Before any store recalls: on the phone the last-known records live in the device document (invariant 873).
import "./client/last-known-device";
import { registerKeptSidebar } from "./client/kept-sidebar";
import { contributeInboxCommands, installSidebarViewChoice, markSidebarViewOffered } from "./client/inbox";
import { setAppLocaleSource } from "./client/i18n";
import type { BriefDeps } from "./client/brief";
import { inboxSidebarView, registerSidebarSection, sidebarViewHost } from "./client/sidebar-view";
import { OWN_VERSION } from "./shared/own-version";
import { FLEET_CONTRACT } from "./shared/sidebar-hosts";
import { contributeBrief } from "./client/brief";
import { contributeDayCard } from "./client/daily-message";
import { contributeToolsOffCard } from "./client/tools-off";
import { registerOpenAssistantChat, registerOpenOverseer } from "./client/source-setup";
import { clientDropRpc, clientTimeZoneRpc, fleetFactsRpc, setOnboardingRpc, forgeHostsRpc } from "./shared/contracts";
import { setGiteaHosts } from "./shared/forge";
import { setDropSender } from "./client/drop-report";
import { createSettings } from "./client/settings-screens";
import { registerSettingsCopy, useHostCopies } from "./client/settings-host";
import { useAssistantHostId } from "./client/assistant-host";
import type { SettingsCategory } from "./shared/settings-nav";
import { openReportSheet, ReportSheetHost, setReportFallback } from "./client/report-issue";
import { openRename, RenameHost } from "./client/rename";
import { setReportError } from "./client/toast-store";
import { contextAskRpc } from "./shared/contracts";
import { detectHostRecorder } from "./client/dictation-engine";
import { runAction } from "./client/toast-store";
import { KeyboardRoom } from "./client/keyboard";
import { ToastHost } from "./client/toasts";
import { CardScreen } from "./client/shown-cards";
import { bindOpenLarge, goToCard, revealQuestion } from "./client/card-data";
import { openViewAt } from "./client/view-at";

/** Home. The same screen id the Overview had, so the sidebar row, ⌘K and saved links land on Home. */
const OVERVIEW = HOME_SCREEN;
/**
 * The workspace view (invariant 135): one view, two registrations. `follow-up` is the side panel (the explorer column;
 * still allowed as a tab for one more release, so saved layouts keep working). `follow-up-view` is the main area's
 * tab: every new open (the header button, ⌘K, /follow-up, a phone, the side panel's Open in a tab) opens it.
 */
const PANEL = "follow-up";
const VIEW = "follow-up-view";
/** The panel beside the Assistant's chat (client/assistant-side.tsx). */
const ASSISTANT_PANEL = "follow-up-assistant";
/** A card an agent shows, larger: its own screen, `{ workspaceId, card }`. */
const CARD_SCREEN = "follow-up-card";
/** Tells the kept records whose host this client is (invariant 213), from the host a mounted surface was given. */
function KeptHost({ id, paseo }: { id?: string; paseo?: PaseoWorkspaces }) { noteLastKnownHost(id); return <HostWorkspaces paseo={paseo} hostId={id} />; }
/** The page going away (a reload, the tab closing) keeps what the stores hold, as a client stop does. */
const onPageHide = (keep: () => void): (() => void) => {
  const w = globalThis as { addEventListener?: (t: string, l: () => void) => void; removeEventListener?: (t: string, l: () => void) => void };
  if (typeof w.addEventListener !== "function") return () => undefined;
  w.addEventListener("pagehide", keep);
  return () => w.removeEventListener?.("pagehide", keep);
};

/** Old settings screen ids, kept only so saved links and restored routes still open the one settings page. */
const LEGACY_SETTINGS_SCREENS = [LEGACY_SETTINGS_SCREEN, "project-settings", "display-settings"];

export default function contribute(host: PluginClientContext) {
  // a-client-restart-never-blanks-follow-up (invariant 213): counted before any store recalls what the last client kept.
  const endLastKnown = startLastKnownClient();
  // follow-up.state's presence marker (docs/workspace-state.md): there exactly while this bundle is loaded.
  const endPresence = announceWorkspaceState();
  // text-follows-paseo-sizes (invariant 479): every Component registered below draws at Paseo's Interface size.
  const scaled = withTypeScale(host);
  // The phone app's own recorder, when Paseo gives plugins one (proposed in getpaseo/paseo#13375): boxes get a mic there.
  detectHostRecorder(scaled);
  const visibility = withButtonVisibility(scaled);
  const client = visibility.client;
  const openPanel = (workspaceId: string) => client.openPanel(VIEW, { workspaceId, location: "workspace" });
  // Beside a chat the view docks in the side panel instead (invariant 135, rowOpenSteps).
  const dockSide = (workspaceId: string) => client.openPanel(PANEL, { workspaceId, location: "explorer" });
  // A category (agents, reviewers, following) is saved first, so settings opens on it (drilled in on a phone).
  // An agent's "tonight"/"tomorrow" snooze resolves on the daemon: tell it this device's timezone (docs/needs-you.md).
  // Retried a few times, since the host may not be reachable yet while the app starts.
  const reportTimeZone = (attempt = 0) => {
    let timeZone: string | undefined; try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return; }
    if (!timeZone) return;
    client.rpc(clientTimeZoneRpc, { timeZone }).then(r => { if (!r.ok) throw new Error("rejected"); })
      .catch(() => { if (attempt < 4) setTimeout(() => reportTimeZone(attempt + 1), [5_000, 30_000, 120_000, 600_000][attempt]); });
  };
  // Not in the first frame's task (a-phone-open-paints-first): the report reads nothing the first frame draws.
  const offTimeZone = afterFirstPaint(() => reportTimeZone());
  // A part of the workspace view a boundary left out is reported to the daemon (invariant 266, server/client-drops.ts).
  // Until it answers, a Gitea PR reads as GitLab's.
  void client.rpc(forgeHostsRpc, {}).then(v => setGiteaHosts(v.gitea)).catch(() => undefined);
  setDropSender(drop => client.rpc(clientDropRpc, drop));
  const openOverview = () => client.openScreen({ screenId: OVERVIEW });
  const openGroup = (group: string) => client.openScreen({ screenId: OVERVIEW, params: { group, at: String(Date.now()) } });
  // Follow-up activity (client/activity.tsx), Home's view `activity`; `section` lands on one of its sections.
  const openActivity = (section?: string, period?: string) => client.openScreen({ screenId: OVERVIEW, params: { view: "activity", ...(section ? { section } : {}), ...(period ? { period } : {}), n: String(Date.now()) } });
  setOpenActivity(section => openActivity(section));
  // The old Done while you were away and usage page: the same page, at What it did and at AI.
  const openLog = () => openActivity("did", "today");
  const openQueue = () => client.openScreen({ screenId: OVERVIEW, params: { view: "queue" } });
  const openCatchUp = () => client.openScreen({ screenId: OVERVIEW, params: { view: "catchup", at: "0", n: String(Date.now()) } });
  // PR stats (docs/pr-stats.md#the-page): the Pull requests page's Stats view while that page is on (docs/prs.md#the-pull-requests-page),
  // else Home's view `stats`; a phone's person drill-down is its own screen.
  const openStats = (params: StatsParams = {}) => client.openScreen({ screenId: featureOnNow("prs") ? PRS_SCREEN : OVERVIEW, params: { view: "stats", ...Object.fromEntries(Object.entries(params).filter(([, v]) => !!v)) as Record<string, string>, n: String(Date.now()) } });
  const openPrs = (params: Record<string, string> = {}) => client.openScreen({ screenId: PRS_SCREEN, params });
  setOpenStats(() => openStats());
  // Follow-up's usage page (docs/usage.md), Home's view `usage`; Settings → Agents links to it.
  const openUsage = (period?: string) => openActivity("ai", typeof period === "string" && period ? period : undefined);
  setOpenUsage(() => openUsage());
  // "Set up Follow-up again" (Settings and ⌘K): restart the flow on the server, then open Home, which shows it.
  // `resume`: setup is already in progress, so open it where it was left instead of from the top.
  const openSetup = (resume = false) => { void (resume ? Promise.resolve() : client.rpc(setOnboardingRpc, { action: "restart" }).catch(() => undefined)).then(() => client.openScreen({ screenId: OVERVIEW, params: { setup: newOneShot() } })); };
  // Report an issue (docs/report-issue.md): the sheet lives on Home, the panel and Settings; with none on screen, Home opens
  // and its host shows the request already waiting.
  setReportFallback(() => client.openScreen({ screenId: OVERVIEW }));
  setReportError((message, at) => openReportSheet({ kind: "bug", error: message, at }));
  // Every navigable surface registers the host's browser for loopback links (client/open-link.ts).
  const reportHost = (props: PluginSurfaceProps | PluginWorkspacePanelProps) => <><KeptHost id={props.host?.id} paseo={paseoWorkspaces} /><LinkBrowser navigation={props.navigation} serverId={props.host?.id} /><ReportSheetHost theme={props.theme} layout={props.layout} openAgent={props.navigation ? agentId => props.navigation!.openAgent({ agentId }) : undefined} /><RenameHost theme={props.theme} compact={props.layout.compact} /></>;
  const Settings = (props: PluginSurfaceProps & { category?: SettingsCategory }) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><FollowSettings {...props} openUsage={() => openUsage()} openSetup={openSetup} openReport={() => openReportSheet()} openSettings={category => openSettings(category)} settingsCopy={settingsCopy.key} />{reportHost(props)}</KeyboardRoom>;
  // Paseo 0.16: one settings screen per category (its own tabs); 0.15: one screen with Follow-up's tabs (client/settings-screens.ts).
  const settings = createSettings(client, Settings);
  const openSettings = settings.open;
  const store = createLiveStore(client);
  const inbox = createInboxStore(host);
  // A brief's x (client/dismiss.tsx) updates the inbox rows at once, like Sign off.
  bindDismissInbox(inbox);
  // answering-is-optimistic: rows read against the workspaces with the developer's answers overlaid.
  const offSettle = inbox.settleWith(id => store.get(id), listener => store.subscribe(listener));
  const HeaderIcon = headerIcon(store, () => paseoWorkspaces);
  const headers = new Map<string, PluginButtonRegistration>();
  // Paseo 0.19's layout handle (absent before): lets a second press close the side panel or go back from the tab.
  const layoutOf = (workspaceId: string): HeaderLayout | null => {
    const get = (client as { workspaceLayout?: (id: string) => HeaderLayout }).workspaceLayout;
    if (typeof get !== "function") return null;
    try { return get.call(client, workspaceId); } catch { return null; }
  };
  const headerPrevious = new Map<string, string>();
  let stopped = false;
  const register = (workspaceId: string) => {
    if (stopped || headers.has(workspaceId)) return;
    // The header button opens the workspace view as a tab, or in the side panel (Display header_button_opens,
    // invariant 352); a second press goes back or closes it (shared/header-press.ts).
    headers.set(workspaceId, client.addHeaderButton({ id: "follow-up", workspaceId, button: { title: textNow()("app.index.followUp"), icon: HeaderIcon, behavior: { kind: "action", onPress() {
      // The Assistant's own workspace: its button toggles today's panel beside the chat (a phone: the Explorer overlay).
      if (sources.extras.overseer()?.workspaceId === workspaceId && openAssistantPanel(workspaceId, true)) { pressHeader(workspaceId, "side", { panels: { side: ASSISTANT_PANEL, view: VIEW }, layout: layoutOf(workspaceId), previous: headerPrevious, open: () => void openAssistantPanel(workspaceId) }); return; }
      pressHeader(workspaceId, headerButtonOpens(displayValues()), { panels: { side: PANEL, view: VIEW }, layout: layoutOf(workspaceId), previous: headerPrevious, open: target => (target === "side" ? dockSide : openPanel)(workspaceId) }); } } } }));
  };
  const paseoWorkspaces = createPaseoWorkspaces(client, { onAdd: register, onRemove: id => { headers.get(id)?.remove(); headers.delete(id); } });
  const extras = createHomeExtras(client);
  // One store of More context asks for every question surface (client/more-context.tsx).
  setContextSource(extras);
  const searchKey = createSearchKey();
  // New (client/new.tsx): every entry point goes through openNew. The Home on screen shows it in place; with none on
  // screen (a chat in front, or only a Home Paseo keeps mounted behind), the request waits and Home opens with `new`
  // set, whose host shows it (new-opens-where-you-are). The key toggles it.
  const newKey = createNewKey();
  const homeWithNew = (r: NewRequest) => ({ screenId: OVERVIEW, params: { new: newOneShot(), ...(r.source ? { source: r.source } : {}), ...(r.note ? { note: r.note } : {}) } });
  setNewFallback(r => client.openScreen(homeWithNew(r)));
  const enterNew = (openScreen: (t: { screenId: string; params?: Record<string, string> }) => void) => openNew({}, { navigate: r => openScreen(homeWithNew(r)) });
  const openNewAnywhere = () => { if (newShowing()) { closeNew(); return; } enterNew(t => client.openScreen(t)); };
  const sources = { inbox, live: store, paseo: paseoWorkspaces, extras };
  // settings-name-their-host (invariant 453): with two hosts or more, each settings screen names its host and links
  // to the others' settings, which each host's own copy opens (client/settings-host.tsx).
  const settingsCopy = registerSettingsCopy({ workspaceIds: () => sources.paseo.all().map(w => w.id), subscribe: sources.paseo.subscribe, knownHost: notedHost, open: category => openSettings(category), rpc: client.rpc.bind(client) as typeof client.rpc, client });
  const offActivity = extras.onActivity(() => { inbox.nudge(); store.nudge(); });
  // "Sign off & next" from a pill or ⌘K: the screen relays it to the host's navigation.
  const openNext = (from: string | null) => client.openScreen({ screenId: OVERVIEW, params: { next: newOneShot(), ...(from ? { from } : {}) } });

  // Follow-up's language (invariant 199): the host's for Same as Paseo, read where no hook can (⌘K, the row menu).
  // `client.i18n` is the plugin's translation runtime (the one useTranslation reads); its `subscribe` is how a running
  // app's language change reaches Same as Paseo (invariant 303: no host hook).
  const i18n = (client as { i18n?: { locale?: string; subscribe?: (listener: () => void) => () => void } }).i18n;
  setAppLocaleSource(() => i18n?.locale, typeof i18n?.subscribe === "function" ? listener => i18n.subscribe!.call(i18n, listener) : undefined);
  const removeDisplay = contributeDisplay(client, { id: "follow-up-overview", title: textNow()("app.index.followUp"), Component: sidebarItem(sources, OVERVIEW, { openSettings: category => openSettings(category as SettingsCategory), openDispatch: enterNew, openCatchUp: () => openCatchUp(), openPrs: openScreen => openScreen({ screenId: PRS_SCREEN }) }) });
  const removeCatchUpRow = contributeCatchUpRow(client, sources, OVERVIEW, () => openCatchUp());
  const briefDeps: BriefDeps = {
    signOff: agentId => void inbox.signOff([agentId]), openNext,
    openAgent: agentId => client.openScreen({ screenId: OVERVIEW, params: { next: newOneShot(), open: agentId } }),
    workspace: id => store.get(id), openPanel, row: agentId => inbox.rows().find(r => r.agentId === agentId) ?? null,
    noteDone: (agentId, cancel) => inbox.noteDone(agentId, cancel), endDone: agentId => inbox.endDone(agentId),
    holdAnswered: agentId => inbox.holdAnswered(agentId),
  };
  // The Assistant (docs/assistant-cards.md, Part 2): its real chat with today's panel beside it (Paseo 0.21's layout;
  // a phone has no splits, so the panel is the Explorer overlay). Without that API, or before the Assistant runs, the
  // panel alone, full width, as before (client/overseer-panel.tsx): the sidebar's Overseer row and the day card.
  // Today's panel in the Assistant's workspace: the side pane, or on a phone (no splits) the Explorer overlay. `check`
  // only says whether Paseo can (its layout API, Paseo 0.21). False when it can't or doesn't know the workspace yet.
  const openAssistantPanel = (workspaceId: string, check = false): boolean => {
    const layout = layoutOf(workspaceId) as unknown as { open?(t: { panelId: string }, o: { placement: { type: "beside" | "explorer" } }): unknown } | null;
    if (typeof layout?.open !== "function") return false;
    if (check) return true;
    try { layout.open({ panelId: ASSISTANT_PANEL }, { placement: { type: phoneWidth() ? "explorer" : "beside" } }); return true; } catch { return false; }
  };
  const phoneWidth = () => Dimensions.get("window").width < 768;
  // Its real chat; on a desktop with the panel beside. A phone opens the chat full screen, the panel one tap away on
  // the header's Follow-up button (above).
  // The chat opens first, in the main pane; the panel goes beside it in the background once the chat's tab is there
  // (opened first, the side pane took focus and the chat landed in it). A phone keeps the chat alone.
  const openAssistantChat = (): boolean => {
    const status = sources.extras.overseer();
    const workspaceId = status?.workspaceId;
    if (!status?.agentId || !workspaceId || !openAssistantPanel(workspaceId, true)) return false;
    client.openScreen({ screenId: OVERVIEW, params: { next: newOneShot(), open: status.agentId } });
    if (!phoneWidth()) {
      const layout = layoutOf(workspaceId) as unknown as { get(): { tabs: readonly { panelId: string }[] }; subscribe?(f: () => void): () => void };
      const chatThere = () => layout.get().tabs.some(t => !t.panelId.endsWith(ASSISTANT_PANEL) && !t.panelId.includes("launcher"));
      let done = false;
      const place = () => { if (done) return; done = true; off?.(); clearTimeout(timer); try { (layoutOf(workspaceId) as unknown as { open(t: { panelId: string }, o: object): unknown }).open({ panelId: ASSISTANT_PANEL }, { placement: { type: "beside" }, intent: "background" }); } catch { /* not known yet */ } };
      const off = layout.subscribe?.(() => { if (chatThere()) place(); });
      const timer = setTimeout(place, 4000);
      if (chatThere()) place();
    }
    return true;
  };
  const openOverseer = () => {
    if (openAssistantChat()) return;
    client.openScreen({ screenId: OVERVIEW, params: { view: "overseer", n: String(Date.now()) } });
  };
  const openItem = (key: string, extra: { question?: string; at?: string } = {}) => client.openScreen({ screenId: OVERVIEW, params: { item: key, ...(extra.question ? { question: extra.question } : {}), ...(extra.at ? { at: extra.at } : {}) } });
  const homeDeps = { sources, openSettings, openPanel, dockSide, openLog, openActivity, openQueue, openCatchUp, openStats, openPrs, openUsage, openHome: openOverview, openGroup, openItem, briefDeps, searchKey, newKey };
  // The Pull requests page (client/prs.tsx): its list, or Stats under its header switch.
  const PrsScreen = (props: PluginScreenProps) => {
    // Home's model (shared across its readers): a PR's workspace that waits on the developer names its item in the pane.
    const home = useHomeModel(sources);
    // one-pull-requests-page-over-every-host: every host's copy, merged by the page; one host, this copy only.
    const copies = useHostCopies({ key: settingsCopy.key, hostId: props.host?.id ?? "" });
    const lead = useAssistantHostId();
    const params = (props.params ?? {}) as Record<string, string | undefined>;
    const compact = props.layout.compact;
    // The tab it opens on (invariant 500): a link's own view (a PR link is the list) for its visit, else the saved one.
    const [view, setView] = useViewChoice<"list" | "stats" | "issues">("prs_view", "list", params.view ?? (params.item ? "list" : null), params.n);
    const stats = view === "stats" ? (link: StatsRepoLink) => <StatsPage key={params.n ?? "stats"} embedded link={link} theme={props.theme} compact={compact} params={{ repo: params.repo, period: params.period, person: params.person, sort: params.sort }}
      deps={{ onHome: () => openPrs({ view: "list" }), openSettings: () => openSettingAt(PRS_SETTINGS.stats, openSettings, openFold), openStats }} /> : undefined;
    return <PrsPage theme={props.theme} compact={compact} params={{ item: params.item, view, repo: params.repo, from: params.from, n: params.n, via: params.via }} stats={stats}
      deps={{ openPr: key => openPrs({ item: key }), openSettings: () => openSettingAt(view === "stats" ? PRS_SETTINGS.stats : PRS_SETTINGS.list, openSettings, openFold), onView: v => { setView(v); if (v === "stats") openStats(); else openPrs({ view: v }); },
        // A workspace another host tracks opens there (Paseo's navigation to its host); this host's opens its view.
        openWorkspace: (id, hostId) => { if (hostId && props.host?.id && hostId !== props.host.id && props.navigation) props.navigation.openWorkspace({ workspaceId: id, serverId: hostId }); else openPanel(id); },
        copies, lead,
        waitingFor: (id, prKey) => { const w = waitingFor(home, id, prKey); return w ? { word: w.word, line: w.line, open: () => openItem(w.key) } : null; },
        waitingForPr: key => waitingForPr(home, key) }} />;
  };
  const Prs = (props: PluginScreenProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><PrsScreen {...props} />{reportHost(props)}</KeyboardRoom>;
  const Overview = (props: PluginScreenProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><FollowHome {...props} deps={homeDeps} />{reportHost(props)}</KeyboardRoom>;
  const Panel = (props: PluginWorkspacePanelProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><FollowPanel {...props} place="panel" openSettings={openSettings} openOverview={openOverview} openView={openPanel} dockSide={dockSide} inbox={inbox} live={store} briefDeps={briefDeps} sources={sources} />{reportHost(props)}</KeyboardRoom>;
  const ViewTab = (props: PluginWorkspacePanelProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><FollowPanel {...props} place="tab" openSettings={openSettings} openOverview={openOverview} dockSide={dockSide} inbox={inbox} live={store} briefDeps={briefDeps} sources={sources} />{reportHost(props)}</KeyboardRoom>;
  const AssistantPanel = (props: PluginWorkspacePanelProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><AssistantSide props={props} deps={homeDeps} />{reportHost(props)}</KeyboardRoom>;
  const Large = (props: PluginScreenProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><LargeRedirect {...props} openView={openPanel} /></KeyboardRoom>;
  // A card an agent shows, on its own screen (client/shown-cards.tsx): Open large, and a phone's tap on a question's card row.
  const CardLarge = (props: PluginScreenProps) => <KeyboardRoom compact={props.layout.compact} theme={props.theme}><CardScreen {...props} live={store} /><ToastHost theme={props.theme} compact={props.layout.compact} /></KeyboardRoom>;
  bindOpenLarge((workspaceId, card) => client.openScreen({ screenId: CARD_SCREEN, params: { workspaceId, card } }));
  // A PR link's press opens its page in Pull requests (invariant 462): the PR and that it came from a link.
  bindOpenPrPage(target => client.openScreen({ screenId: PRS_SCREEN, params: linkParams(target, Date.now()) }));
  const removers: (() => unknown)[] = [
    registerOpenOverseer(openOverseer),
    registerOpenAssistantChat(openAssistantChat),
    client.addScreen({ id: OVERVIEW, title: textNow()("app.index.followUp"), Component: Overview }),
    client.addScreen({ id: PRS_SCREEN, title: () => prsNoun().Many, Component: Prs }),
    client.addScreen({ id: LARGE_SCREEN, title: params => store.get(params.workspaceId ?? "")?.title ?? textNow()("app.index.followUp"), Component: Large }),
    client.addScreen({ id: CARD_SCREEN, title: params => { const w = store.get(params.workspaceId ?? ""); return (w && "shownCards" in w ? w.shownCards?.find(x => x.id === params.card)?.title : null) ?? textNow()("app.index.followUp"); }, Component: CardLarge }),
    () => bindOpenLarge(null),
    () => bindOpenPrPage(null),
    ...LEGACY_SETTINGS_SCREENS.map(id => client.addScreen({ id, title: textNow()("app.index.followUpSettings"), Component: Settings })),
    settings.remove, settingsCopy.remove,
    client.addWorkspacePanel({ id: PANEL, title: textNow()("app.index.followUpSidePanel"), icon: FOLLOW_UP_ICON, locations: ["explorer", "workspace"], Component: Panel }),
    client.addWorkspacePanel({ id: VIEW, title: textNow()("app.index.followUp"), icon: FOLLOW_UP_ICON, locations: ["workspace"], Component: ViewTab }),
    client.addWorkspacePanel({ id: ASSISTANT_PANEL, title: textNow()("app.index.assistantPanel"), icon: FOLLOW_UP_ICON, locations: ["workspace", "explorer"], Component: AssistantPanel }),
    client.addCommandCenterItem({ id: "open-follow-up", title: textNow()("app.index.followUpOpenForThisWorkspace"), icon: FOLLOW_UP_ICON, keywords: ["PR", "stack", "repairs", "done", "archive", "expand", "full screen", "larger view"], context: "workspace", onSelect({ openPanel }) { openPanel(VIEW, { location: "workspace" }); } }),
    client.addCommandCenterItem({ id: "open-follow-up-side", title: textNow()("app.index.followUpOpenInTheSidePanel"), icon: "PanelRight", keywords: ["sidebar", "explorer", "dock", "PR", "stack"], context: "workspace", onSelect({ openPanel }) { openPanel(PANEL, { location: "explorer" }); } }),
    client.addCommandCenterItem({ id: "open-follow-up-spec", title: textNow()("app.index.followUpOpenTheSpec"), icon: "FileText", keywords: ["spec", "artifact", "plan", "doc", "design"], context: "workspace", onSelect({ workspace, openPanel }) {
      const url = store.get(workspace.id)?.spec?.url;
      // Without a link yet, open the panel, where the spec link can be added.
      if (url) openLinkQuietly(url, { workspaceId: workspace.id }); else openPanel(VIEW, { location: "workspace" });
    } }),
    client.addCommandCenterItem({ id: "follow-up-rename", title: textNow()("app.index.followUpRenameTitleWithAI"), icon: "Sparkles", keywords: ["rename", "name", "title", "AI", "suggest"], context: "workspace", onSelect({ workspace, openPanel }) {
      // The dialog lives in Follow-up's surfaces: open the panel, which mounts a host, then ask.
      openPanel(VIEW, { location: "workspace" }); setTimeout(() => openRename({ workspaceId: workspace.id }), 0); } }),
    client.addCommandCenterItem({ id: "follow-up-overview", title: textNow()("app.index.followUpHome"), icon: "House", keywords: ["home", "workspaces", "needs you", "inbox", "attention", "brief", "overview"], context: "global", onSelect({ openScreen }) { openScreen({ screenId: OVERVIEW }); } }),
    client.addCommandCenterItem({ id: "follow-up-catch-up", title: MODE.command, icon: "Layers", keywords: ["catch up", "inbox", "needs you", "triage", "answer", "questions", "one by one"], context: "global", onSelect() { openCatchUp(); } }),
    // One page, one entry: the old "Usage" and "Done while you were away" titles stay as keywords.
    client.addCommandCenterItem({ id: "follow-up-activity", title: textNow()("app.index.followUpActivity"), icon: "Activity", keywords: ["activity", "usage", "tokens", "cost", "limit", "5-hour", "GitHub", "rate limit", "log", "away", "done while you were away", "health", "memory", "jobs", "overnight", "repairs"], context: "global", onSelect() { openActivity(); } }),
    client.addCommandCenterItem({ id: "follow-up-settings", title: textNow()("app.index.followUpSettings2"), icon: "Settings", keywords: ["default", "following", "project", "display", "sidebar", "pill", "header", "inbox", "questions"], context: "global", onSelect() { openSettings(); } }),
    // "Set up Follow-up again": the setup flow from the top, on Home.
    client.addCommandCenterItem({ id: "follow-up-setup", title: textNow()("app.index.followUpSetUpAgain"), icon: "ListChecks", keywords: ["set up again", "restart setup", "onboarding", "getting started"], context: "global", onSelect() { openSetup(); } }),
    client.addCommandCenterItem({ id: "follow-up-report-issue", title: textNow()("app.index.followUpReportAnIssueBugIdea"), icon: "Bug", keywords: ["bug", "report", "issue", "problem", "broken", "feature request", "idea", "feedback", "github", "help"], context: "global", onSelect() { openReportSheet(); } }),
    // /report-issue: the sheet, about this workspace, with the words already in (it opens a report workspace; nothing goes to this agent).
    client.addSlashCommand({ name: "report-issue", description: textNow()("app.index.reportAFollowUpBugIdeaOr"), argumentHint: textNow()("app.index.whatHappened"), context: "agent", async onSubmit({ args, workspace }) {
      openReportSheet({ kind: "bug", workspaceId: workspace.id, ...(args.trim() ? { text: args.trim() } : {}) });
    } }),
    // /ask <question> (docs/needs-you.md#your-questions): asks *this* agent; the answer lands in Your questions. A
    // refusal (an untracked workspace, no words) shows its error.
    client.addSlashCommand({ name: "ask", description: textNow()("app.index.askThisAgentFollowUpKeepsThe"), argumentHint: textNow()("app.index.yourQuestion"), context: "agent", async onSubmit({ args, agent, workspace, rpc }) {
      const ask = args.trim();
      await runAction({ label: textNow()("app.index.ask"), failure: textNow()("app.index.couldnTAsk"), success: textNow()("app.index.askedTheAnswerLandsInFollowUp"),
        run: async () => { if (!ask) throw new Error(textNow()("app.index.writeTheQuestionAfterAsk")); return rpc(contextAskRpc, { workspaceId: workspace.id, agentId: agent.id, ask, via: "slash" }); } });
    } }),
    client.addSlashCommand({ name: "follow-up", description: textNow()("app.index.openThisWorkspaceSPRsAndRemaining"), argumentHint: "", context: "agent", onSubmit({ openPanel }) { openPanel(VIEW, { location: "workspace" }); } }),
    contributeChat(client),
    // Agents and workspaces an agent creates: a card that opens them, relayed through Home (timeline items get no navigation).
    contributeCreated(client, { watchAgent: hasFeeds(client) ? extras.watchAgent : null, openAgent: briefDeps.openAgent, openWorkspace: workspaceId => client.openScreen({ screenId: OVERVIEW, params: { next: newOneShot(), openWorkspace: workspaceId } }) }),
    // A card shown, a question asked, a question asked in chat: a card that opens it (client/moments.tsx). The view
    // opens docked beside the chat unless Display enable_dock_beside_chat is off or it's a phone (no side panel), else
    // the tab. The new workspace view (Display enable_workspace_view_beta on): the reader at the question's or card's row (client/view-at.ts).
    // Off: a card scrolls into view where it shows, else opens large; a question scrolls into Needs you.
    contributeMoments(client, { store, open: (workspaceId, target, compact) => {
      const newView = newViewOn(displayValues());
      if (target.kind === "card" && !newView) { goToCard(workspaceId, target.id, compact); return; }
      if (newView && target.kind !== "questions") openViewAt(workspaceId, target);
      if (!compact && dockBesideChat() !== false) dockSide(workspaceId); else openPanel(workspaceId);
      if (!newView && target.kind === "question") revealQuestion(workspaceId, target.id);
    }, openPrs }),
    // The agents pill's tree (client/agent-tree.tsx): a row opens the agent's own chat, as Paseo's pill does, else Follow-up's reader.
    contributeFollowUpPill(client, { inbox, live: store, openPanel, openNext, tree: { live: store,
      openAgent: agentId => { if (!openAgentChat(agentId)) briefDeps.openAgent(agentId); },
      archive: archiveAgent(client) } }),
    // Paseo 0.17.1+: Done on sidebar workspace rows, in place of the worker's Done label (client/row-badges.tsx).
    contributeRowBadges(scaled, store),
    contributeInboxCommands(client, inbox, openNext),
    contributeBrief(client, briefDeps),
    // Today's message's card in the Overseer's chat: a tap opens the Overseer panel (which marks it read).
    contributeDayCard(client, { openOverseer, sources }),
    contributeToolsOffCard(client, { openSettings: category => openSettings(category) }),
  ];
  // ⌘K "Follow-up: Ask the Overseer": opens Home on the Overseer with its reply box focused (1.4.0-beta.0). Listed
  // only while the Overseer is on, so it never leads to a dead end.
  let removeAsk: (() => unknown) | null = null;
  const syncAsk = () => {
    const on = !!extras.overseer()?.enabled;
    if (on && !removeAsk) removeAsk = client.addCommandCenterItem({ id: "follow-up-ask-overseer", title: textNow()("app.index.followUpAskTheAssistant"), icon: "MessagesSquare", keywords: ["assistant", "overseer", "ask", "route", "tell", "delegate", "assign", "which agent"], context: "global", onSelect({ openScreen }) { openScreen({ screenId: OVERVIEW, params: { ask: newOneShot() } }); } });
    else if (!on && removeAsk) { void removeAsk(); removeAsk = null; }
  };
  removers.push(extras.subscribe(syncAsk), () => removeAsk?.());
  // keys-are-paseo-actions-on-0-20: on Paseo 0.20+ Search and New from anywhere are Paseo actions (Settings → Shortcuts,
  // their ⌘K rows with the key); the developer's pick in Display is the default key. Older Paseo keeps the ⌘K items
  // below and the one global listener (client/search-key.ts).
  const actions = actionsHost(client);
  const NEW_KEYWORDS = [...OLD_NAMES, "dispatch", "start", "workspace", "issue", "linear", "task", "create"];
  const pressSearch = searchPress(client, { screenId: OVERVIEW, focus: extras.searchFocus, filter: extras.filterStep });
  if (actions) removers.push(followDisplayKeys(searchKey, newKey));
  // ⌘K "Follow-up: Search" opens Home and focuses its search; its title names the search-from-anywhere key
  // (Settings → Display), re-listed when that key changes. The key itself is one global listener.
  let removeSearch: (() => unknown) | null = null;
  const syncSearch = () => {
    void removeSearch?.();
    const label = searchKey.label();
    removeSearch = client.addCommandCenterItem({ id: "follow-up-search", title: label ? textNow()("app.index.followUpSearch", { shortcut: label }) : textNow()("app.index.followUpSearch2"), icon: "Search", keywords: SEARCH_KEYWORDS, context: "global",
      onSelect({ openScreen }) { requestSearch(extras.searchFocus, () => openScreen({ screenId: OVERVIEW })); } });
  };
  // ⌘K "Follow-up: New…" names New's key the same way, re-listed when it changes.
  let removeNew: (() => unknown) | null = null;
  const syncNew = () => {
    void removeNew?.(); removeNew = null;
    // Dispatch off (invariant 242): no ⌘K item until it's on again.
    if (!featureOnNow("dispatch")) return;
    const label = newKey.label();
    removeNew = client.addCommandCenterItem({ id: "follow-up-new", title: label ? textNow()("app.index.followUp2", { action: NEW_NAME, shortcut: label }) : textNow()("app.index.followUp3", { action: NEW_NAME }), icon: NEW_ICON, keywords: NEW_KEYWORDS, context: "global",
      onSelect({ openScreen }) { enterNew(openScreen); } });
  };
  if (!actions) {
    syncSearch();
    removers.push(followFeature("dispatch", syncNew), newKey.subscribe(syncNew), () => removeNew?.());
    removers.push(searchKey.subscribe(syncSearch), () => removeSearch?.());
  }
  // The sidebar's New row, optional (its Display switch, new-row-is-optional). Paseo also lists it under its title in Settings →
  // Sidebar → Header, beside its own "New workspace".
  removers.push(contributeNewRow(client, newKey, enterNew));
  // ⌘K: "Follow-up: Pull requests" while that page is on (it holds Stats, so "PR stats" finds it), else "Follow-up: PR stats".
  let removePrsItem: (() => void) | null = null;
  const syncPrsItem = (on: boolean) => {
    removePrsItem?.();
    removePrsItem = prsEntryShown(on)
      ? client.addCommandCenterItem({ id: "follow-up-prs", title: textNow()("app.index.followUp4", { requestType: prsNoun().Many }), icon: "GitPullRequest", keywords: ["PR", "PRs", "pull requests", "MR", "MRs", "merge requests", "review", "reviews", "merge", "approve", "inbox", "PR stats", "statistics", "stats"], context: "global", onSelect() { openPrs(); } })
      : client.addCommandCenterItem({ id: "follow-up-pr-stats", title: textNow()("app.index.followUpPRStats"), icon: "ChartNoAxesColumn", keywords: ["statistics", "stats", "review time", "team", "leaderboard", "who", "PRs opened", "wait"], context: "global", onSelect() { openStats(); } });
  };
  removers.push(followFeature("prs", syncPrsItem), subscribePrsNoun(() => syncPrsItem(featureOnNow("prs"))), subscribePrsOffered(() => syncPrsItem(featureOnNow("prs"))), () => removePrsItem?.());
  // The sidebar's Pull requests row, optional (its Display switch and the page's feature switch).
  removers.push(contributePrsRow(client, openScreen => openScreen({ screenId: PRS_SCREEN })));
  removers.push(actions ? installAnywhereActions(actions, {
    search: { key: searchKey, run: pressSearch },
    new: { key: newKey, title: textNow()("app.index.followUp3", { action: NEW_NAME }), keywords: NEW_KEYWORDS, run: openNewAnywhere, on: () => featureOnNow("dispatch"), follow: on => followFeature("dispatch", on) },
  }) : installSearchShortcut(client, searchKey, { screenId: OVERVIEW, focus: extras.searchFocus, filter: extras.filterStep }, { key: newKey, open: openNewAnywhere }));
  // Phase 2: only on hosts with the sidebar-view API (Paseo main after 2026-11-07).
  const views = sidebarViewHost(scaled);
  // Setup offers "Use Follow-up as your sidebar" only once the view is registered (invariant 289).
  if (views) { markSidebarViewOffered();
    const sidebar = inboxSidebarView(sources, openOverseer, openPanel, dockSide, searchKey);
    // a-phone-open-draws-the-last-sidebar (invariant 873): the rows this view drew, kept for the next open.
    removers.push(registerKeptSidebar());
    removers.push(views.addSidebarView({ id: "needs-you", title: textNow()("app.index.followUpNeedsYou"), description: textNow()("app.index.agentsThatNeedYouUntilYouSign"), Component: sidebar }));
    // Paseo 0.21+: whether it's the sidebar, setup's one click and an agent's use_sidebar_view (invariant 801).
    removers.push(installSidebarViewChoice(client));
    // Paseo mounts one copy's view; every copy (one per host) offers its rows to its one list (one-list-covers-every-host).
    // Its fleet entry (one-list-covers-every-host): its stores and its own host's actions, so the mounted view's one list
    // acts on this host's rows through this copy.
    removers.push(registerSidebarSection({ workspaceIds: () => sources.paseo.all().map(w => w.id), subscribe: sources.paseo.subscribe, knownHost: notedHost, noteHost: noteFleetHost, Body: sidebar.Body,
      contract: FLEET_CONTRACT, fleet: { sources, rpc: client.rpc.bind(client) as typeof client.rpc, paseo: client.paseo, client, openView: openPanel, dockSide },
      // The newest copy on the page draws the whole view (version handoff).
      version: OWN_VERSION, View: sidebar }));
  }

  // a-restart-with-two-hosts-draws-every-host: with several hosts this copy asks its worker which host it is (the
  // app told it, `follow.set-fleet`), so its stores draw its own host's kept records. One host: no call.
  if (needsFleetHost()) client.rpc(fleetFactsRpc, {}).then(f => noteFleetHost(f.fleet?.here)).catch(() => undefined);
  const offPageHide = onPageHide(() => keepLastKnown());
  // a-phone-open-draws-the-last-sidebar (invariant 873): a phone app is closed from the background, where no client
  // stop or pagehide runs, so the stores are kept each time the app leaves the foreground (no write on a feed push).
  const offHidden = onVisibilityChange(() => { if (!appVisible()) keepLastKnown(); });

  return async () => {
    // First, while every store still holds its values (invariant 213): the next client draws them on its first frame.
    keepLastKnown(); offPageHide(); offHidden(); offTimeZone(); endLastKnown(); endPresence();
    setReportFallback(null); setReportError(null); setNewFallback(null);
    stopped = true;
    offActivity(); visibility.dispose(); removeDisplay(); removeCatchUpRow(); offSettle(); store.stop(); inbox.stop();
    for (const r of removers) void r();
    for (const button of headers.values()) button.remove();
    await paseoWorkspaces.stop();
    setContextSource(null);
    await extras.stop();
  };
}
