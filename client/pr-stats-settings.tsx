import { english, type Tr } from "../shared/i18n";
import { useText } from "./i18n";
import { useEffect, useState, type ReactNode } from "react";
import { useRoutedRpc } from "./fleet";
import { PagedRows } from "./paged-list";
import { View } from "react-native";
import { AfterDelay, SkeletonRows, skeletonColor } from "./motion";
import { SettingsSkeleton } from "./settings-skeleton";
import { Text } from "./text";
import { Icon, Modal, SettingsAction, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { prStatsSettingsRpc, setPrStatsRpc } from "../shared/contracts";
import { estimateBlocked, estimateLines, sizeWords, statsRepoLine, statsRepoWait, statsRepoWaitTone, type SetPrStatsInput, type StatsSettingsView, type StatsTeam } from "../shared/pr-stats-settings";
import { Button, errorText, SubmitScope, text, type Theme } from "./kit";
import { Pressable } from "./text";
import { Field } from "./field";
import { DialogFrame } from "./dialog-frame";
import { GITHUB_REPO, isRepo } from "../shared/forge";

export const prStatsSettingsKey = ["follow-up", "pr-stats-settings"];
type Row = StatsSettingsView["repos"][number];

/**
 * Settings → Pull requests → PR statistics: one switch per repository Follow-up knows. Turning one on opens the opt-in
 * sheet (the estimate first, `OptInSheet`); turning one off asks in place, with keeping the data as the default and
 * deleting it as the quiet extra. Options per repository (window, team, hidden people) fold under it; the clock and
 * GitHub share are host-wide.
 */
let openStatsPage: (() => void) | null = null;
/** index.client.tsx: how Settings opens the PR stats page ("Open PR stats"). */
export function setOpenStats(open: () => void): void { openStatsPage = open; }

export function PrStatsSettings({ theme, compact, onPage = false }: { theme: Theme; compact: boolean; /** Drawn on the page itself (no "Open PR stats"). */ onPage?: boolean }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const read = useRoutedRpc(prStatsSettingsRpc); const write = useRoutedRpc(setPrStatsRpc); const cache = useQueryClient(); const toast = useToast();
  const query = useQuery({ queryKey: prStatsSettingsKey, queryFn: () => read({}), staleTime: 30_000, refetchInterval: 60_000 });
  const change = useMutation({
    mutationFn: (input: SetPrStatsInput & { toast?: string }) => { const { toast: _, ...rest } = input; return write(rest); },
    onSuccess: (v, input) => { cache.setQueryData(prStatsSettingsKey, v); if (input.toast) toast.show(input.toast, { variant: "success" }); },
    onError: e => toast.error(errorText(e)),
  });
  const [optIn, setOptIn] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const data = query.data;
  const withStats = data?.repos.filter(r => r.state !== "off") ?? [];
  const alreadyOn = data?.repos.find(r => r.repo === adding.trim() && r.state !== "off") ?? null;
  const addValid = isRepo(adding.trim()) && !alreadyOn;
  return <SettingsSection title={tr("settings.stats.pRStatistics")} info={tr("settings.stats.pRStatisticsShowWhoOpensPRsAnd")}>
    {/* Still reading: the card's own shape, a switch row per repository (invariant 819). */}
    {query.isPending && <SettingsSkeleton rows={2} c={c} label={tr("settings.stats.loadingPRStatisticsSettings")} />}
    {query.error && <SettingsCard><SettingsAction label={tr("settings.stats.couldnTLoadPRStatistics")} hint={errorText(query.error)} actionLabel={tr("settings.stats.retry")} onPress={() => void query.refetch()} /></SettingsCard>}
    {data && <>
      <SettingsCard>
        <PagedRows items={data.repos} theme={theme} compact={compact} noun="repositories" row={row => <View key={row.repo}>
          <SettingsSwitch label={row.repo} hint={statsRepoLine(row, data.timeZone)} value={row.state === "on"} disabled={change.isPending}
            onValueChange={on => {
              if (on && row.state === "paused") change.mutate({ repo: row.repo, enable: true, toast: tr("settings.stats.pRStatisticsOn", { repo: row.repo }) });
              else if (on) setOptIn(row.repo);
              else setConfirmOff(row.repo);
            }} />
          {confirmOff === row.repo && <TurnOffConfirm row={row} theme={theme} compact={compact} busy={change.isPending}
            onKeep={() => { setConfirmOff(null); change.mutate({ repo: row.repo, enable: false, toast: tr("settings.stats.pausedDataKept", { repo: row.repo }) }); }}
            onDelete={() => { setConfirmOff(null); change.mutate({ repo: row.repo, enable: false, delete: true, toast: tr("settings.stats.offDataDeleted", { repo: row.repo }) }); }}
            onCancel={() => setConfirmOff(null)} />}
          <RepoWait row={row} theme={theme} compact={compact} />
          {row.state === "on" && <OptionsFold row={row} theme={theme} compact={compact}>
            <RepoOptions row={row} theme={theme} compact={compact} busy={change.isPending} set={(input, label) => change.mutate({ repo: row.repo, ...input, toast: `${row.repo}: ${label}` })} />
          </OptionsFold>}
        </View>} />
        {/* A repository Follow-up hasn't seen yet. */}
        <SubmitScope enabled={addValid} onSubmit={() => setOptIn(adding.trim())} style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 8, paddingHorizontal: compact ? 16 : 14, paddingVertical: 10, borderTopWidth: data.repos.length ? 1 : 0, borderTopColor: c.border }}>
          <Field accessibilityLabel={tr("settings.stats.repositoryInputLabel")} value={adding} onChangeText={setAdding} placeholder={tr("settings.stats.repositoryInputPlaceholder")} placeholderTextColor={c.foregroundMuted} autoCapitalize="none" autoCorrect={false}
            style={{ flex: compact ? undefined : 1, minWidth: 0, minHeight: compact ? 44 : 32, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, color: c.foreground, fontSize: compact ? 15 : 13, backgroundColor: c.surface0 }} />
          {!!adding.trim() && <Button theme={theme} compact={compact} grow={compact} icon="Plus" title={tr("settings.stats.add")} disabled={!addValid} onPress={() => setOptIn(adding.trim())} />}
        </SubmitScope>
        {!!adding.trim() && !alreadyOn && !isRepo(adding.trim()) && <Text style={[t.meta, { paddingHorizontal: compact ? 16 : 14, paddingBottom: 10, marginTop: -4 }]}>{tr("settings.stats.useOwnerRepoLikeExampleApp")}</Text>}
        {alreadyOn && <Text style={[t.meta, { paddingHorizontal: compact ? 16 : 14, paddingBottom: 10, marginTop: -4 }]}>{tr("settings.stats.isAlready", { repo: alreadyOn.repo, state: alreadyOn.state === "on" ? tr("settings.stats.onState") : tr("settings.stats.listedAbovePausedTurnItsSwitchOn") })}</Text>}
      </SettingsCard>
      {!data.repos.length && <Text style={t.meta}>{tr("settings.stats.repositoriesShowHereOnceFollowUpSees")}</Text>}
      {withStats.length > 0 && !onPage && openStatsPage && <SettingsCard><SettingsAction label={tr("settings.stats.pRStats")} hint={tr("settings.stats.whoOpensPRsAndWhosePRsWait")} actionLabel={tr("settings.stats.openPRStats")} onPress={() => openStatsPage?.()} /></SettingsCard>}
      {withStats.length > 0 && <Text style={[t.meta, { marginTop: 4, paddingHorizontal: compact ? 6 : 5 }]}>{tr("settings.stats.allRepositories")}</Text>}
      {withStats.length > 0 && <SettingsCard>
        <SettingsSelect label={tr("settings.stats.mostOfGitHubSHourlyLimitStats")} hint={tr("settings.stats.atMostThisMuchOfGitHubS")} value={String(Math.round(data.settings.slice * 100))} disabled={change.isPending}
          options={["1", "2", "5", "10"].map(v => ({ value: v, label: `${v}%` }))} onValueChange={v => change.mutate({ slice: Number(v) / 100, toast: tr("settings.stats.statsMayUseOfGitHubSLimit", { v: v }) })} />
        <SettingsSelect<"calendar" | "working"> label={tr("settings.stats.clock")} hint={tr("settings.stats.workingHoursUseOneScheduleForEveryone", { schedule: hoursWords(data.hours, tr), timeZone: data.timeZone })} value={data.settings.clock} disabled={change.isPending}
          options={[{ value: "calendar", label: tr("settings.stats.calendarTime") }, { value: "working", label: tr("settings.stats.workingHours") }]} onValueChange={v => change.mutate({ clock: v, toast: v === "working" ? tr("settings.stats.statsCountWorkingHours") : tr("settings.stats.statsCountCalendarTime") })} />
        <SettingsSwitch label={tr("settings.stats.countStacksFairly")} hint={tr("settings.stats.aStackedPRSReviewClockStarts")} value={data.settings.enable_stack_aware} disabled={change.isPending}
          onValueChange={v => change.mutate({ enable_stack_aware: v, toast: v ? tr("settings.stats.stackedPRsStartTheirClocksWhenReached") : tr("settings.stats.stackedPRsStartTheirClocksWhenAsked") })} />
      </SettingsCard>}
    </>}
    {optIn && <OptInSheet repo={optIn} theme={theme} compact={compact} onClose={() => setOptIn(null)}
      onTurnOn={() => { const repo = optIn; setOptIn(null); setAdding(""); change.mutate({ repo, enable: true, toast: tr("settings.stats.pRStatisticsOnTheFirstReadRuns", { repo: repo }) }); }} />}
  </SettingsSection>;
}

const DAYS = ["settings.stats.sun", "settings.stats.mon", "settings.stats.tue", "settings.stats.wed", "settings.stats.thu", "settings.stats.fri", "settings.stats.sat"] as const;
const hhmm = (m: number) => `${Math.floor(m / 60)}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""}`;
export function hoursWords(h: { days: number[]; from: number; to: number }, tr: Tr = english): string {
  const days = [...h.days].sort((a, b) => a - b);
  const run = days.length > 1 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1);
  return `${run ? `${tr(DAYS[days[0]!]!)}–${tr(DAYS[days.at(-1)!]!)}` : days.map(d => tr(DAYS[d]!)).join(", ")} ${hhmm(h.from)}–${hhmm(h.to)}`;
}
function teamWords(team: StatsTeam, tr: Tr = english): string {
  return team.kind === "everyone" ? tr("settings.stats.everyone") : team.kind === "people" ? tr("settings.stats.people", { count: team.logins.length }) : `@${team.team}`;
}
function repoOptionsSummary(row: Row, tr: Tr = english): string {
  const s = row.settings!;
  return [tr("settings.stats.days", { days: s.windowDays }), teamWords(s.team, tr), s.ignore.length ? tr("settings.stats.hidden", { hiddenTotal: s.ignore.length }) : null].filter(Boolean).join(" · ");
}

/** A repository's options, folded under its own row at the row's left edge: "Options · 90 days · 4 people ›". */
function OptionsFold({ row, theme, compact, children }: { row: Row; theme: Theme; compact: boolean; children: ReactNode }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const [open, setOpen] = useState(false);
  const summary = repoOptionsSummary(row, tr);
  return <View>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} accessibilityLabel={tr("settings.stats.optionsAccessible", { repo: row.repo, summary: summary })} accessibilityHint={open ? tr("settings.stats.collapses") : tr("settings.stats.expands")} onPress={() => setOpen(!open)}
      style={state => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 44 : 28, paddingHorizontal: compact ? 16 : 14, marginTop: -6, paddingBottom: compact ? 4 : 8,
        backgroundColor: state.pressed ? c.surface2 : "transparent" })}>
      <Text numberOfLines={1} style={[t.meta, { flexShrink: 1 }]}>{tr("settings.stats.optionsSummary", { summary: summary })}</Text>
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
    </Pressable>
    {open && <View style={{ borderTopWidth: 1, borderTopColor: c.border }}>{children}</View>}
  </View>;
}

/**
 * Why a repository on isn't reading, on its own line under its row: red with a next step when GitHub refused it,
 * amber while it waits for GitHub's limit or its share, muted while this machine is busy.
 */
function RepoWait({ row, theme, compact }: { row: Row; theme: Theme; compact: boolean }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const words = statsRepoWait(row); const tone = statsRepoWaitTone(row);
  if (!words || !tone) return null;
  const color = tone === "danger" ? c.statusDanger : tone === "warning" ? c.statusWarning : c.foregroundMuted;
  const next = tone === "danger" ? tr("settings.stats.checkThisGitHubAccountCanReadIt") : "";
  return <View style={{ flexDirection: "row", gap: 6, paddingHorizontal: compact ? 16 : 14, paddingBottom: 10, marginTop: -4 }}>
    <View style={{ paddingTop: compact ? 3 : 2 }}><Icon name={tone === "danger" ? "CircleAlert" : "Clock"} size={13} color={color} /></View>
    <Text style={[t.meta, { flex: 1, color }]}>{`${words}${next}`}</Text>
  </View>;
}

/** The quiet two-choice confirm in place (Q123's pattern): keep the data is the bordered default; delete is quiet red text. */
function TurnOffConfirm({ row, theme, compact, busy, onKeep, onDelete, onCancel }: { row: Row; theme: Theme; compact: boolean; busy: boolean; onKeep: () => void; onDelete: () => void; onCancel: () => void }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const n = row.settings?.status?.records ?? 0;
  return <View accessibilityRole="alert" style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: compact ? 10 : 16, paddingHorizontal: compact ? 16 : 14, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.border, borderStyle: "dashed" }}>
    <Text style={[t.body, { flex: compact ? undefined : 1 }]}>{tr("settings.stats.stopReadingItsStoredPRsStayReadable", { repo: row.repo })}</Text>
    <View style={{ flexDirection: compact ? "column-reverse" : "row", alignItems: compact ? "stretch" : "center", gap: 8 }}>
      {n > 0 && <Button theme={theme} compact={compact} kind="danger" title={tr("settings.stats.alsoDeleteThePRs", { prTotal: n.toLocaleString("en-US") })} disabled={busy} onPress={onDelete} accessibilityHint={tr("settings.stats.turnsStatsOffAndDeletesWhatWas")} />}
      {!compact && <Button theme={theme} compact={compact} kind="ghost" title={tr("settings.stats.cancel")} onPress={onCancel} />}
      <Button theme={theme} compact={compact} kind="secondary" title={tr("settings.stats.turnOffKeepData")} disabled={busy} onPress={onKeep} />
      {compact && <Button theme={theme} compact={compact} kind="ghost" title={tr("settings.stats.cancel")} onPress={onCancel} />}
    </View>
  </View>;
}

/** Window, team filter and hidden people for one repository. */
function RepoOptions({ row, theme, compact, busy, set }: { row: Row; theme: Theme; compact: boolean; busy: boolean; set: (input: Omit<SetPrStatsInput, "repo">, label: string) => void }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const s = row.settings!;
  const [teamDraft, setTeamDraft] = useState(s.team.kind === "people" ? s.team.logins.join(", ") : s.team.kind === "github" ? s.team.team : "");
  const [teamKind, setTeamKind] = useState<StatsTeam["kind"]>(s.team.kind);
  const [hidden, setHidden] = useState(s.ignore.join(", "));
  const members = s.status?.teamMembers;
  const teamHint = s.team.kind === "github" && members?.team === s.team.team && members.error ? tr("settings.stats.canTReadTheTeamWithThis", { team: s.team.team })
    : teamKind === "people" ? tr("settings.stats.loginsSeparatedByCommas") : teamKind === "github" ? tr("settings.stats.orgTeamSlugReadOnceADay") : tr("settings.stats.everyoneWhoOpenedOrReviewedAPR");
  const logins = (v: string) => [...new Set(v.split(/[\s,]+/).map(x => x.trim().replace(/^@/, "")).filter(Boolean))];
  const field = { flex: 1, minWidth: 0, minHeight: compact ? 44 : 32, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, color: c.foreground, fontSize: compact ? 15 : 13, backgroundColor: c.surface0 } as const;
  const slug = teamDraft.trim().replace(/^@/, "");
  const draftTeam: StatsTeam | null = teamKind === "people" ? (logins(teamDraft).length ? { kind: "people", logins: logins(teamDraft) } : null)
    : teamKind === "github" ? (GITHUB_REPO.test(slug) ? { kind: "github", team: slug } : null) : { kind: "everyone" };
  const teamProblem = teamDraft.trim() && !draftTeam ? (teamKind === "people" ? tr("settings.stats.addAtLeastOneLogin") : tr("settings.stats.useOrgTeamSlugLikeExampleBackend")) : null;
  const teamChanged = !!draftTeam && JSON.stringify(draftTeam) !== JSON.stringify(s.team);
  const saveTeam = () => { if (draftTeam && teamChanged) set({ team: draftTeam }, draftTeam.kind === "people" ? tr("settings.stats.teamPeople", { peopleTotal: draftTeam.logins.length }) : draftTeam.kind === "github" ? tr("settings.stats.githubTeamSaved", { team: draftTeam.team }) : tr("settings.stats.teamEveryone")); };
  const hiddenChanged = logins(hidden).join(",") !== s.ignore.join(",");
  const pad = { paddingHorizontal: compact ? 16 : 14, paddingBottom: 10 };
  return <View style={{ paddingBottom: 6 }}>
    <SettingsSelect label={tr("settings.stats.history")} hint={tr("settings.stats.howFarBackStatsReadLongerReads")} value={String(s.windowDays)} disabled={busy}
      options={[30, 90, 180].map(d => ({ value: String(d), label: tr("settings.stats.historyDays", { d: d }) }))} onValueChange={v => set({ windowDays: Number(v) as 30 | 90 | 180 }, tr("settings.stats.daysOfHistory", { v: v }))} />
    <SettingsSelect<StatsTeam["kind"]> label={tr("settings.stats.team")} hint={teamHint} value={teamKind} disabled={busy}
      options={[{ value: "everyone", label: tr("settings.stats.everyone2") }, { value: "people", label: tr("settings.stats.pickedPeople") }, { value: "github", label: tr("settings.stats.aGitHubTeam") }]}
      onValueChange={v => { setTeamKind(v); setTeamDraft(v === s.team.kind ? (s.team.kind === "people" ? s.team.logins.join(", ") : s.team.kind === "github" ? s.team.team : "") : ""); if (v === "everyone") set({ team: { kind: "everyone" } }, tr("settings.stats.teamEveryone")); }} />
    {teamKind !== "everyone" && <SubmitScope enabled={!busy && teamChanged} onSubmit={saveTeam} style={[pad, { flexDirection: "row", alignItems: "center", gap: 8 }]}>
      <Field accessibilityLabel={teamKind === "people" ? tr("settings.stats.teamLogins") : tr("settings.stats.gitHubTeamOrgSlug")} value={teamDraft} onChangeText={setTeamDraft} placeholder={teamKind === "people" ? tr("settings.stats.aliceBobCarol") : tr("settings.stats.exampleBackend")} placeholderTextColor={c.foregroundMuted} autoCapitalize="none" autoCorrect={false} style={field} />
      <Button theme={theme} compact={compact} title={tr("settings.stats.save")} disabled={busy || !teamChanged} onPress={saveTeam} />
    </SubmitScope>}
    {teamKind !== "everyone" && (teamProblem || teamKind !== s.team.kind) && <Text style={[t.meta, { paddingHorizontal: compact ? 16 : 14, paddingBottom: 10, marginTop: -4, color: teamProblem ? c.statusDanger : c.foregroundMuted }]}>{teamProblem ?? tr("settings.stats.notSavedYetStatsShowTheSaved")}</Text>}
    <View style={{ height: 1, backgroundColor: c.border }} />
    <View style={{ paddingHorizontal: compact ? 16 : 14, paddingTop: 10, gap: 4 }}>
      <Text style={t.body}>{tr("settings.stats.hiddenFromStats")}</Text>
      <Text style={t.meta}>{tr("settings.stats.botsAreAlwaysHiddenAddServiceAccounts")}</Text>
    </View>
    <SubmitScope enabled={!busy && hiddenChanged} onSubmit={() => set({ ignore: logins(hidden) }, logins(hidden).length ? tr("settings.stats.hidden", { hiddenTotal: logins(hidden).length }) : tr("settings.stats.nobodyHidden"))} style={[pad, { paddingTop: 8, flexDirection: "row", alignItems: "center", gap: 8 }]}>
      <Field accessibilityLabel={tr("settings.stats.hiddenFromStatsLogins")} value={hidden} onChangeText={setHidden} placeholder={tr("settings.stats.deployRobotRelease")} placeholderTextColor={c.foregroundMuted} autoCapitalize="none" autoCorrect={false} style={field} />
      <Button theme={theme} compact={compact} title={tr("settings.stats.save")} disabled={busy || !hiddenChanged} onPress={() => set({ ignore: logins(hidden) }, logins(hidden).length ? tr("settings.stats.hidden", { hiddenTotal: logins(hidden).length }) : tr("settings.stats.nobodyHidden"))} />
    </SubmitScope>
  </View>;
}

/**
 * The opt-in sheet: what turning stats on reads, costs and stores, from the repository's own count (1 GitHub point),
 * before anything is read. The switch turns on only from its Turn on; a repository the token can't read is refused here.
 */
/** A time in the developer's zone, with the weekday when it isn't today (a reset tomorrow never reads as today). */
function clockTime(ms: number): string {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString([], { weekday: "short" })} ${hm}`;
}
export function OptInSheet({ repo, theme, compact, onClose, onTurnOn }: { repo: string; theme: Theme; compact: boolean; onClose: () => void; onTurnOn: () => void }) {
  const tr = useText();
  const c = theme.colors; const t = text(c, compact);
  const read = useRoutedRpc(prStatsSettingsRpc);
  // A count held by the gate is never cached: reopening counts again, and one held behind another read retries by itself.
  const query = useQuery({ queryKey: [...prStatsSettingsKey, "estimate", repo], queryFn: () => read({ repo, estimate: true }), retry: false,
    staleTime: q => q.state.data?.estimate?.wait ? 0 : 5 * 60_000, refetchInterval: q => q.state.data?.estimate?.wait?.reason === "busy" ? 5000 : false });
  const e = query.data?.estimate ?? null;
  const slice = query.data?.settings.slice ?? 0.05;
  const lines = e ? estimateLines(e, slice) : null;
  // No count never means no way forward (invariant 106): the sheet says what Turn on does and why, in plain words, and
  // Turn on stays live, except for a repository this account can't read. A count still going after 3 s doesn't hold it.
  const blocked = query.isPending ? null : estimateBlocked(e, query.error ? errorText(query.error) : null, clockTime);
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (!query.isPending) return; const t = setTimeout(() => setSlow(true), 3000); return () => clearTimeout(t); }, [query.isPending]);
  const canTurnOn = !!lines || !!blocked?.canTurnOn || (query.isPending && slow);
  const facts = !!lines || (!!blocked && !e?.unreadable);
  const point = (icon: string, main: ReactNode, sub?: string) => <View style={{ flexDirection: "row", gap: 10 }}>
    <View style={{ paddingTop: compact ? 2 : 1 }}><Icon name={icon} size={16} color={c.foregroundMuted} /></View>
    <View style={{ flex: 1, gap: 2 }}><Text style={t.body}>{main}</Text>{sub && <Text style={t.meta}>{sub}</Text>}</View>
  </View>;
  return <Modal title={tr("settings.stats.turnOnPRStatsFor", { repo: repo })} open onOpenChange={next => { if (!next) onClose(); }}>
    {/* Cancel and Turn on stay under the body in a short window (invariant 43, DialogFrame). */}
    <DialogFrame compact={compact} edge={c.border} scope={inner => <SubmitScope enabled={canTurnOn} onSubmit={onTurnOn}>{inner}</SubmitScope>}
      contentContainerStyle={{ padding: compact ? 16 : 20, gap: compact ? 16 : 14, maxWidth: 560 }}
      footer={<View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", paddingHorizontal: compact ? 16 : 20, paddingBottom: compact ? 16 : 20 }}>
        <Button theme={theme} compact={compact} grow={compact} kind="ghost" title={tr("settings.stats.cancel")} onPress={onClose} />
        <Button shortcut theme={theme} compact={compact} grow={compact} kind="primary" title={tr("settings.stats.turnOn")} disabled={!canTurnOn} onPress={onTurnOn} />
      </View>}>
        {query.isPending && <View style={{ gap: 4 }}>
          {/* Counting: the estimate's lines in place, never "Counting…" (invariant 819); a reader hears what is counted. */}
          <AfterDelay><SkeletonRows rows={3} rowHeight={compact ? 28 : 24} widths={["62%", "84%", "70%"]} color={skeletonColor(c)} label={tr("settings.stats.countingPRsChangedInTheLast90")} /></AfterDelay>
          {slow && <Text style={t.meta}>{tr("settings.stats.stillCountingYouCanTurnStatsOn")}</Text>}
        </View>}
        {blocked && <View style={{ gap: 4 }}>
          <Text accessibilityRole={blocked.tone === "danger" ? "alert" : undefined} style={[t.body, { color: blocked.tone === "danger" ? c.statusDanger : c.foreground }]}>{blocked.lead}</Text>
          <Text style={t.meta}>{blocked.reason}</Text>
        </View>}
        {lines && e && <>
          <Text style={[t.body, { color: c.foregroundMuted }]}>{tr("settings.stats.about")}<Text style={[t.body, { fontWeight: "600" }]}>{tr("settings.stats.pRs", { prTotal: e.prs!.toLocaleString("en-US") })}</Text>{tr("settings.stats.changedInTheLast90Days")}</Text>
          {point("Gauge", <>{tr("settings.stats.readingThemCostsAbout")}<Text style={[t.body, { fontWeight: "600" }]}>{tr("settings.stats.gitHubPoints", { pointTotal: e.points!.toLocaleString("en-US") })}</Text>{`, ${lines.time.replace(/^About /, "").toLowerCase()}`}</>,
            tr("settings.stats.neverMoreThanOfYourHourlyLimit", { percent: Math.round(slice * 100), pointTotal: e.slicePoints.toLocaleString("en-US") }))}
        </>}
        {/* What turning on means doesn't depend on the count: shown whenever Turn on is offered. */}
        {facts && <>
          {/* The budget-low reason already says the 40% rule; say it once. */}
          {e?.wait?.reason !== "budget" && point("CirclePause", tr("settings.stats.statsPauseWheneverLessThan40Of"))}
          {point("Lock", tr("settings.stats.storedOnThisMachineOnlyNumbersTimes", { sizeDetail: e?.bytes ? tr("settings.stats.about2", { size: sizeWords(e.bytes) }) : "" }), tr("settings.stats.noCodeAndNoCommentTextBots"))}
          <Text style={t.meta}>{tr("settings.stats.90DaysEveryoneCalendarTimeChangeThese")}</Text>
        </>}
    </DialogFrame>
  </Modal>;
}
