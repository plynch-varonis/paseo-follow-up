import { Children, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { usePrRpc } from "./prs-fleet";
import { Image, Platform, View, type LayoutChangeEvent, type TextInput } from "react-native";
import { useRoutedRpc as useRpc } from "./fleet";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useText } from "./i18n";
import { AfterDelay, SkeletonText, skeletonColor } from "./motion";
import { PRS_KEY } from "./prs-entry";
import { Pressable, Text } from "./text";
import { Button, errorText, IconButton, Segmented, SubmitScope, type Segment, Switch, text, focusRing, type Theme } from "./kit";
import { isLight, mergedColor, withAlpha, type Colors } from "./theme";
import { usePagedList } from "./paged-list";
import { ReviewerPicker } from "./reviewers";
import { RichText } from "./rich-text";
import { PrImagesContext } from "./text-image";
import { Raisable } from "./raise-over";
import { ReviewBodyView, ReviewDescription } from "./pr-review";
import { changeNoun, forgeOf, parsePrKey, refOf, isGiteaRepo } from "../shared/forge";
import { AddCheckToRepairs } from "./check-actions";
import { prDetailRpc, prImageRpc, prPatchRpc, prThreadRpc } from "../shared/contracts";
import { Field } from "./field";
import { useKept } from "./kept";
import { useAvatar } from "./face";
import {
  age, ago, bodyMarkdown, conversation, conversationCount, REVIEW_STATE_WORDS, type SubmittedReview, initials, threadRefusal, threadWhere, fileName, patchLines, patchGutter, gutterDigits, hangingIndent, PATCH_LINES,
  canAddReviewers, checksInOrder, checksUrl, checksWords, foldedFacts, issueRef, reviewerName, paneFacts, refuseWhy,
  type BatchKind, type FoldedFact, type Outcome, type PrCheck, type PrIssue, type Row, type Tone,
  type InboxPr, type PrDetail, type PrFile, type PatchLine, type Reviewer, type ReviewThread, type ThreadAction,
  issueStateWord, issueTone, limitLine, mergeWhenReadyShown, reviewerStateWord,
} from "../shared/pr-inbox";
import { fileTotals, type PrSubject } from "../shared/pr-subject";
import { DEFAULT_FILES_VIEW, FILTER_FROM, fileTree, filesView, filterFiles, type FilesView, type TreeRow } from "../shared/file-tree";
import { displayRpc, writeDisplay, type DisplayClient } from "../shared/display";
import { displayValues, subscribeDisplay } from "./display-store";
import { QueryField } from "./home-chrome";
import { DictatedField } from "./dictation";

/**
 * One PR's detail (invariant 377, `one-pr-detail`): its description, conversation and changed files beside (or, in a
 * narrow box, under) the facts its caller draws. The Pull requests page's pane (client/prs.tsx) and the workspace
 * view's PR sheet (client/pr-sheet.tsx) draw this one component from the one read, `follow.pr-detail`, made only while
 * it is on screen (invariants 328, 329, 331). Each caller brings its own facts and actions: the page its status glyphs
 * and row actions, the sheet its workspace's checks, repairs and merge controls.
 */
export type DetailCtx = { theme: Theme; compact: boolean; now: number; openLink: (url: string) => void };
export type Description = { enabled: boolean; body: string | null; loading: boolean; error: unknown; detail: PrDetail | undefined; queryKey: readonly unknown[];
  /** Reads it again (a failed read's Retry). */ retry?: () => void;
  /** Each loaded image's data URL by the source the body writes (the review's boxes and its read-back draw them). */ shown?: Record<string, string> };
export type DetailAnchors = Record<Anchor, RefObject<View | null>>;

/** At this inner width and over, the facts stand in a column beside the reading (the pane's 720 less its padding). */
export const WIDE_DETAIL = 680;
const FACTS_W = 280;
/** At most this many images load for one PR (description, reviews and threads), IMAGES_AT_ONCE at a time. */
const IMAGES_MAX = 40;
const IMAGES_AT_ONCE = 4;
const hovered = (s: unknown) => !!(s as { hovered?: boolean }).hovered;
const focused = (s: unknown) => (s as { focused?: boolean }).focused;

/**
 * The detail's body: the facts (folded above the reading in a narrow box, a column beside it when wide), the stack
 * rail when there is one, then Description, Conversation and Files. Without a read (`description.enabled` false) it is
 * the facts alone. `anchors` marks each section for a caller's jump line.
 */
/** Prose keeps a reading width; the Files section (its tree and patches) takes the pane's whole width (invariant 434). */
export const READING_MAX = 760;

export function PrDetailBody({ ctx, s, description, facts, rail, anchors, edit, initialWidth = 0, factsWidth = FACTS_W }: { ctx: DetailCtx; s: PrSubject; description: Description; facts: (wide: boolean) => ReactNode; rail?: ReactNode; anchors?: DetailAnchors;
  /** Description's Edit (`editLink`): the developer's own open PR on its forge. */ edit?: { label: string; url: string } | null;
  /** The box's width before it lays out (the pane's split), so a wide pane doesn't draw folded first. */ initialWidth?: number;
  /** The facts column's width beside the reading: the pane's 280, the wide sheet's own (`prSheetFacts`). */ factsWidth?: number }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact); const tr = useText();
  const [w, setW] = useState(initialWidth);
  const wide = !compact && w >= WIDE_DETAIL;
  const github = forgeOf(s.repo) === "github" || isGiteaRepo(s.repo);
  // Reviews on the description work on both forges (invariants 384, 410); Conversation and Files are GitHub's for now.
  const reviewable = github || forgeOf(s.repo) === "gitlab";
  // Invariant 443: every image in the PR's words draws from what the daemon read, fitted to the column.
  // Each section is a Raisable (client/raise-over.tsx): what draws past one (the selection's Comment button) takes
  // clicks over the sections after it.
  const reading = description.enabled ? <PrImagesContext.Provider value={description.shown ?? {}}><Raisable style={{ flex: 1, minWidth: 0, gap: 18 }}>
    {description.detail?.limitedUntil && description.detail.limitedUntil > ctx.now ? <Text testID="follow-up-pr-limit" style={[t.body, { color: c.foregroundMuted, maxWidth: READING_MAX }]}>{limitLine(description.detail.limitedUntil)}</Text> : null}
    <Raisable viewRef={anchors?.description} style={{ maxWidth: READING_MAX }}><Block theme={theme} label="Description" action={edit ? <IconButton theme={theme} compact={compact} icon="Pencil" label={edit.label} tooltip onPress={() => ctx.openLink(edit.url)} /> : undefined}>
      {description.body ? reviewable && description.detail ? <ReviewDescription ctx={ctx} s={s} body={description.body} raw={description.detail.body} shown={description.shown ?? {}} style={t.body} /> : <RichText markdown={c} style={t.body}>{bodyMarkdown(description.body)}</RichText>
        : description.loading ? <AfterDelay><SkeletonText lines={4} lineHeight={compact ? 20 : 18} color={skeletonColor(c)} widths={["94%", "86%", "90%", "58%"]} label="Reading the description" /></AfterDelay>
        : description.error ? <View style={{ gap: 8, alignItems: "flex-start" }}>
          <Text style={[t.body, { color: c.statusDanger }]}>{`Couldn't read the description: ${errorText(description.error)}`}</Text>
          {description.retry && <SmallButton theme={theme} compact={compact} icon="RotateCw" title={tr("common.retry")} onPress={description.retry} />}
        </View>
        : <Text style={[t.body, { color: c.foregroundMuted }]}>No description.</Text>}
    </Block></Raisable>
    {/* Threads and files are GitHub's only for now: a merge request's detail has its description (absent, not empty). */}
    {description.detail && github && <Raisable viewRef={anchors?.conversation} style={{ maxWidth: READING_MAX }}><Conversation ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} shown={description.shown} /></Raisable>}
  </Raisable></PrImagesContext.Provider> : null;
  // Files sits under the row, not in the reading column, so beside the facts it still spans the pane's whole width:
  // a patch uses a wide window, the prose keeps its reading width (invariant 434).
  const files = description.enabled && description.detail && github
    ? <View ref={anchors?.files} collapsable={false}><Files ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} /></View> : null;
  const beside = wide && !!reading;
  // The facts keep one parent and key across the breakpoint, so what they hold (the sheet's reviewer picker) stays
  // mounted through a resize: only the row's direction changes (beside: the reading first, the facts on the right).
  return <View testID="follow-up-pr-detail" style={{ gap: 16 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
    {beside && rail}
    <View style={beside ? { flexDirection: "row-reverse", gap: 24, alignItems: "flex-start" } : { gap: 16 }}>
      <View key="facts" style={beside ? { width: factsWidth } : undefined}>{facts(beside || wide)}</View>
      {!beside && rail ? <View key="rail">{rail}</View> : null}
      {reading ? <View key="reading" style={beside ? { flex: 1, minWidth: 0 } : undefined}>{reading}</View> : null}
    </View>
    {files}
  </View>;
}

/**
 * The PR's description with its images: GitHub signs an attachment's address only in its rendered HTML
 * (server/pr-inbox.ts `signedImages`), so each image the body names loads through follow.pr-image as a data URL and
 * the body draws it in place. An image that doesn't load stays a link chip (invariant 185).
 */
export function useDescription(s: PrSubject, enabled = true): Description {
  const read = usePrRpc(prDetailRpc); const image = useRpc(prImageRpc);
  const client = useQueryClient();
  const queryKey = ["follow-up", "pr-detail", s.key, s.headSha, s.updatedAt] as const;
  // Invariant 807: the PR's newest kept read under any head (the hover preview's, a link's, the list's older one)
  // draws at once while this key's own read runs, so a press after a preview, or the list landing under a PR opened
  // by its link, never shows a loading state for what is already known.
  const detail = useQuery({ queryKey, queryFn: () => read({ key: s.key, ...(s.headSha ? { head: s.headSha } : {}) }), staleTime: 5 * 60_000, enabled,
    placeholderData: () => keptDetail(client, s.key) });
  const images = useQuery({
    queryKey: ["follow-up", "pr-images", s.key, detail.data ? Object.values(detail.data.images).join("|") : ""],
    enabled: enabled && !!detail.data && Object.keys(detail.data.images).length > 0, staleTime: 30 * 60_000,
    queryFn: async () => {
      const pairs = Object.entries((detail.data as PrDetail).images).slice(0, IMAGES_MAX);
      const loaded: (readonly [string, string])[] = [];
      let next = 0;
      const lane = async () => { while (next < pairs.length) { const [src, url] = pairs[next++]!; const r = await image({ url }).catch(() => null); if (r) loaded.push([src, r.dataUrl] as const); } };
      await Promise.all(Array.from({ length: Math.min(IMAGES_AT_ONCE, pairs.length) }, lane));
      return Object.fromEntries(loaded);
    },
  });
  const body = useMemo(() => {
    if (!detail.data) return null;
    let b = detail.data.body;
    for (const [src, data] of Object.entries(images.data ?? {})) b = b.split(src).join(data);
    return b;
  }, [detail.data, images.data]);
  // Off (invariant 328), a warm cache still draws nothing: what shows never depends on what was read before.
  if (!enabled) return { enabled, body: null, loading: false, error: null, detail: undefined, queryKey };
  return { enabled, body, loading: detail.isPending, error: detail.isPlaceholderData ? null : detail.error, detail: detail.data, queryKey, shown: images.data ?? {}, retry: () => void detail.refetch() };
}

/** The newest kept read of one PR, whatever head or update time it was keyed by (invariant 807). */
export function keptDetail(client: ReturnType<typeof useQueryClient>, key: string): PrDetail | undefined {
  let best: { at: number; data: PrDetail } | null = null;
  for (const q of client.getQueryCache().findAll({ queryKey: ["follow-up", "pr-detail", key] })) {
    const data = q.state.data as PrDetail | undefined;
    if (data && (!best || q.state.dataUpdatedAt > best.at)) best = { at: q.state.dataUpdatedAt, data };
  }
  return best?.data;
}

/**
 * After a thread write, this PR's other kept reads (keyed by an older head or activity time) hold the thread as it
 * was; drop them, so a subject that moves back to one of those keys reads again instead of showing it.
 */
export function dropOtherReads(queryClient: ReturnType<typeof useQueryClient>, key: string, current: readonly unknown[]) {
  queryClient.removeQueries({ queryKey: ["follow-up", "pr-detail", key], predicate: q => JSON.stringify(q.queryKey) !== JSON.stringify(current) });
}

// ---------- the pane's conversation (invariants 329, 330) ----------

export const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/**
 * The PR's review threads, from the pane's one read (invariant 329): open ones first, oldest first, each with Reply and
 * Resolve; resolved ones fold. A write updates the read in place (no read again), and the list reads again for its
 * threads column. Resolve and Unresolve move the thread at once and move it back with a toast if GitHub refuses.
 */
export function Conversation({ ctx, s, detail, queryKey, shown = {} }: { ctx: DetailCtx; s: PrSubject; detail: PrDetail; queryKey: readonly unknown[]; shown?: Record<string, string> }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const write = usePrRpc(prThreadRpc); const read = usePrRpc(prDetailRpc);
  const [showResolved, setShowResolved] = useKept(`prs:${s.key}:resolved-open`, false);
  const [paging, setPaging] = useState(false);
  const { open, resolved } = conversation(detail.threads);
  const put = (thread: ReviewThread) => queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, threads: d.threads.map(x => x.id === thread.id ? thread : x) } : d);
  const act = async (t: ReviewThread, action: ThreadAction, body?: string): Promise<boolean> => {
    // Resolve and Unresolve read as done at once; a refusal puts the thread back.
    if (action !== "reply") put({ ...t, resolved: action === "resolve" });
    try {
      const out = await write({ key: s.key, thread: t.id, action, ...(body !== undefined ? { body } : {}) });
      put(out.thread);
      dropOtherReads(queryClient, s.key, queryKey);
      void queryClient.invalidateQueries({ queryKey: PRS_KEY });
      return true;
    } catch (error) {
      put(t);
      toast.error(`${action === "reply" ? "Reply not sent" : action === "resolve" ? "Not resolved" : "Not unresolved"}: ${errorText(error)}`);
      return false;
    }
  };
  const more = async () => {
    if (!detail.threadsCursor) return;
    setPaging(true);
    try {
      const page = await read({ key: s.key, after: detail.threadsCursor });
      queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, threads: [...d.threads.filter(x => !page.threads.some(n => n.id === x.id)), ...page.threads], threadsCursor: page.threadsCursor, images: { ...d.images, ...page.images } } : d);
    } catch (error) { toast.error(`Couldn't read more threads: ${errorText(error)}`); }
    finally { setPaging(false); }
  };
  const reviews = detail.reviews ?? [];
  if (!detail.threads.length && !reviews.length) return null;
  return <View accessibilityLabel="Conversation" testID="follow-up-pr-conversation" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Conversation</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{conversationCount(detail.threads, detail.threadsTotal, reviews.length)}</Text>
    </View>
    {reviews.map(r => <SentReviewCard key={r.id} ctx={ctx} s={s} review={r} description={detail.body} shown={shown} />)}
    {open.map(t => <ThreadCard key={t.id} ctx={ctx} s={s} thread={t} onAct={act} />)}
    {resolved.length > 0 && <Pressable accessibilityRole="button" aria-expanded={showResolved} accessibilityLabel={`${resolved.length} resolved ${resolved.length === 1 ? "thread" : "threads"}, ${showResolved ? "shown" : "folded"}`} onPress={() => setShowResolved(v => !v)}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: compact ? 44 : 28, paddingHorizontal: 4, borderRadius: 6, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
      <Icon name={showResolved ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      <Icon name="CircleCheck" size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{`${resolved.length} resolved`}</Text>
    </Pressable>}
    {showResolved && resolved.map(t => <ThreadCard key={t.id} ctx={ctx} s={s} thread={t} onAct={act} />)}
    {detail.threadsCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={`Show more · ${detail.threadsTotal - detail.threads.length}`} loading={paging} onPress={() => void more()} />
    </View>}
  </View>;
}

// ---------- the pane's anchor line and files (invariant 331) ----------

export type Measured = { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void };
export type Anchor = "description" | "conversation" | "files";
export const ANCHOR_H = 49; // desktop; a phone line is taller and reports its own height (onHeight)
/** Room a jump leaves between the held line and the section's heading, so the heading reads whole under it. */
export const ANCHOR_GAP = 8;

/**
 * The pane's section tabs, held at its top while it scrolls (invariant 447): Description, Conversation and Files as one
 * segmented control with each count in a badge; the section in view is the picked one, and pressing a tab scrolls to
 * its section. 2026-12-14, Tom: "They just don't look like buttons / tabs" (plain dim words between dots).
 */
export function AnchorLine({ ctx, detail, active = "description", onJump, onHeight }: { ctx: DetailCtx; detail: PrDetail; active?: Anchor; onJump: (to: Anchor) => void; onHeight?: (h: number) => void }) {
  const { theme, compact } = ctx; const c = theme.colors;
  // Each count is what its section holds (invariant 444): Conversation's reviews and every thread, open or resolved,
  // with the ones not loaded yet, as its heading counts them; never "Conversation 0" over a section that lists a review.
  const talk = (detail.reviews?.length ?? 0) + Math.max(detail.threadsTotal, detail.threads.length);
  const items: Segment<Anchor>[] = [
    { value: "description", label: "Description" },
    ...(detail.threads.length || detail.reviews?.length ? [{ value: "conversation" as const, label: "Conversation", count: talk }] : []),
    ...(detail.files.length ? [{ value: "files" as const, label: "Files", count: detail.filesTotal || detail.files.length }] : []),
  ];
  return <View onLayout={e => onHeight?.(e.nativeEvent.layout.height)} style={{ minHeight: ANCHOR_H, justifyContent: "center", paddingHorizontal: compact ? 12 : 16, paddingVertical: 8, backgroundColor: c.surface0, borderBottomWidth: 1, borderBottomColor: c.border }}>
    <Segmented theme={theme} compact={compact} value={items.some(i => i.value === active) ? active : "description"} options={items} onChange={onJump} label="Sections" fill={compact} testID="follow-up-pr-sections" />
  </View>;
}

const CHANGE_ICON: Record<PrFile["change"], string> = { added: "FilePlus", removed: "FileMinus", modified: "FileDiff", renamed: "FileDiff", copied: "FileDiff", changed: "FileDiff" };
const changeTone = (f: PrFile, c: Colors) => f.change === "added" ? c.statusSuccess : f.change === "removed" ? c.statusDanger : c.foregroundMuted;

/**
 * How the pane lists files (invariant 434): Display `prs_files_view`, live from the Display store, list until a read
 * says tree (unknown is the default, invariant 7). Setting it shows at once and saves to the host, so every device and
 * an agent's display_settings read the same choice.
 */
function useFilesView(): [FilesView, (v: FilesView) => void] {
  const stored = useSyncExternalStore(subscribeDisplay, () => filesView(displayValues()?.prs_files_view), () => DEFAULT_FILES_VIEW);
  const [mine, setMine] = useState<FilesView | null>(null);
  const read = useRpc(displayRpc.read); const write = useRpc(displayRpc.write);
  const toast = useToast();
  const set = (v: FilesView) => {
    setMine(v);
    const client: DisplayClient = { rpc: (contract, input) => (contract as unknown) === displayRpc.read ? read(input as never) : write(input as never) };
    void writeDisplay(client, { prs_files_view: v }).then(ok => { if (!ok) toast.error("Couldn't save the files view. It resets when the pane reopens."); }).catch(e => toast.error(errorText(e)));
  };
  // A later push (another device, an agent's set_display) wins over this pane's own pick.
  useEffect(() => { setMine(null); }, [stored]);
  return [mine ?? stored, set];
}

/**
 * The PR's changed files, from the pane's one read (invariant 331): as a list or a tree of folders (invariant 434),
 * with a filter from FILTER_FROM files. A file opens its patch in place, read then (one page of patches serves the
 * next 99 files). Past the first 100, Show more reads the next page on ask. No line comments yet.
 */
export function Files({ ctx, s, detail, queryKey }: { ctx: DetailCtx; s: PrSubject; detail: PrDetail; queryKey: readonly unknown[] }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const read = usePrRpc(prDetailRpc);
  const [paging, setPaging] = useState(false);
  const [view, setView] = useFilesView();
  const [query, setQuery] = useKept(`prs:${s.key}:files-filter`, "");
  const [closed, setClosed] = useKept<readonly string[]>(`prs:${s.key}:folders-closed`, []);
  const inputRef = useRef<TextInput | null>(null);
  const more = async () => {
    if (!detail.filesCursor) return;
    setPaging(true);
    try {
      const page = await read({ key: s.key, filesAfter: detail.filesCursor });
      queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, files: [...d.files.filter(x => !page.files.some(n => n.path === x.path)), ...page.files], filesCursor: page.filesCursor } : d);
    } catch (error) { toast.error(`Couldn't read more files: ${errorText(error)}`); }
    finally { setPaging(false); }
  };
  const closedSet = useMemo(() => new Set(closed), [closed]);
  const shown = useMemo(() => filterFiles(detail.files, query), [detail.files, query]);
  const rows = useMemo(() => view === "tree" ? fileTree(detail.files, closedSet, query) : null, [view, detail.files, closedSet, query]);
  if (!detail.files.length) return null;
  const totals = fileTotals(s, detail);
  const total = totals.files;
  const toggleFolder = (path: string) => setClosed(was => was.includes(path) ? was.filter(p => p !== path) : [...was, path]);
  const typed = !!query.trim();
  return <View accessibilityLabel="Files" testID="follow-up-pr-files" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <View style={{ flex: 1, minWidth: 120, flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Files</Text>
        <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`${total}`}{totals.additions !== undefined && <>{" · "}<Text style={{ color: c.statusSuccess }}>{`+${totals.additions}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${totals.deletions}`}</Text></>}</Text>
      </View>
      <ViewSwitch theme={theme} compact={compact} value={view} onChange={setView} />
    </View>
    {detail.files.length >= FILTER_FROM && <View style={{ flexDirection: "row" }}>
      <QueryField theme={theme} inputRef={inputRef} slashHint={false} value={query} onChange={setQuery} icon="Search" dense={compact}
        placeholder={["Filter files", "Filter"]} count={typed ? `${shown.length} of ${detail.files.length}` : undefined} onEscape={() => setQuery("")} />
    </View>}
    <View testID={view === "tree" ? "follow-up-pr-files-tree" : "follow-up-pr-files-list"} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}>
      {rows ? rows.map((r, i) => r.kind === "folder"
        ? <FolderRow key={`d:${r.path}`} ctx={ctx} row={r} open={typed || !closedSet.has(r.path)} first={i === 0} onToggle={() => toggleFolder(r.path)} />
        : <FileRow key={r.path} ctx={ctx} s={s} file={r.file} first={i === 0} depth={r.depth} label={r.label} />)
        : shown.map((f, i) => <FileRow key={f.path} ctx={ctx} s={s} file={f} first={i === 0} />)}
      {typed && !shown.length && <Text style={{ paddingHorizontal: 10, paddingVertical: 10, color: c.foregroundMuted, fontSize: 12.5 }}>{`No file matches “${query.trim()}”${detail.filesCursor ? " in the files read so far" : ""}.`}</Text>}
    </View>
    {detail.filesCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={`Show more files · ${total - detail.files.length}`} loading={paging} onPress={() => void more()} />
    </View>}
    {!compact && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`Line comments are on ${changeNoun([s.repo]).site} for now.`}</Text>}
  </View>;
}

/** List | Tree: two choices, one picked (radio semantics); icons and words on desktop, icons on a phone. */
function ViewSwitch({ theme, compact, value, onChange }: { theme: Theme; compact: boolean; value: FilesView; onChange: (v: FilesView) => void }) {
  return <Segmented theme={theme} compact={compact} value={value} onChange={onChange} role="radiogroup" label="Show files as" testID="follow-up-pr-files-view"
    options={[{ value: "list", label: "List", icon: "List", iconOnlyCompact: true }, { value: "tree", label: "Tree", icon: "ListTree", iconOnlyCompact: true }]} />;
}

/** Each depth's indent in the tree; a phone indents less, so deep paths keep room for their names. */
/** Desktop row heights, dense like a code host's file tree; phones keep 44 for touch. */
export const ROW_TREE = 28, ROW_LIST = 30;
const indentOf = (depth: number, compact: boolean) => 10 + depth * (compact ? 12 : 16);

/**
 * A file's +N in green and −N in red; a zero side is left out. A file with no line changes (a pure rename, an image or
 * other binary) says its change instead ("renamed", "added"), so no row is silent about what happened to it.
 */
function ChangeCounts({ c, f }: { c: Theme["colors"]; f: PrFile }) {
  const { additions, deletions } = f;
  if (additions === 0 && deletions === 0) return <Text style={{ fontSize: 12, color: c.foregroundMuted }}>{f.change}</Text>;
  return <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"] }}>
    {additions > 0 && <Text style={{ color: c.statusSuccess }}>{`+${additions}`}</Text>}{additions > 0 && deletions > 0 ? " " : ""}{deletions > 0 && <Text style={{ color: c.statusDanger }}>{`−${deletions}`}</Text>}
  </Text>;
}

/** A folder row (`a/b/c` when single-child folders fold together): presses fold and unfold what it holds. */
export function FolderRow({ ctx, row, open, first, onToggle }: { ctx: DetailCtx; row: Extract<TreeRow, { kind: "folder" }>; open: boolean; first: boolean; onToggle: () => void }) {
  const { theme, compact } = ctx; const c = theme.colors;
  return <View style={first ? undefined : { borderTopWidth: 1, borderTopColor: c.border }}>
    <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={`Folder ${row.path}, ${row.files} ${row.files === 1 ? "file" : "files"}, ${open ? "open" : "folded"}`} onPress={onToggle}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 7, minHeight: compact ? 44 : ROW_TREE, paddingLeft: indentOf(row.depth, compact), paddingRight: 10, paddingVertical: compact ? 4 : 2, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={c.foregroundMuted} />
      <Icon name={open ? "FolderOpen" : "Folder"} size={13} color={c.foregroundMuted} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 13, color: c.foregroundMuted }}>{row.label}</Text>
      {!open && <Text style={{ fontSize: 12, color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{String(row.files)}</Text>}
    </Pressable>
  </View>;
}

/** A file row: in the list its folder muted before its name, in the tree its name at its depth; +N −N; opens its patch. */
export function FileRow({ ctx, s, file: f, first, depth, label }: { ctx: DetailCtx; s: PrSubject; file: PrFile; first: boolean; depth?: number; label?: string }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const [open, setOpen] = useKept(`prs:${s.key}:file:${f.path}`, false);
  const { dir, name } = fileName(f.path);
  const words = f.additions === 0 && f.deletions === 0 ? `${f.change}, no line changes` : `${f.change}, ${f.additions} added, ${f.deletions} removed`;
  const inTree = depth !== undefined;
  return <View style={first ? undefined : { borderTopWidth: 1, borderTopColor: c.border }}>
    <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={`${f.path}, ${words}, ${open ? "patch shown" : "open the patch"}`} onPress={() => setOpen(v => !v)}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 7, minHeight: compact ? 44 : inTree ? ROW_TREE : ROW_LIST, paddingLeft: inTree ? indentOf(depth, compact) : 10, paddingRight: 10, paddingVertical: compact ? 4 : 2,
        backgroundColor: open ? withAlpha(c.accent, 0.1) : hovered(state) ? c.surface1 : "transparent" })}>
      {open && <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 2, backgroundColor: c.accent }} />}
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={c.foregroundMuted} />
      <Icon name={CHANGE_ICON[f.change] as never} size={13} color={changeTone(f, c)} />
      <Text numberOfLines={inTree ? 1 : compact ? 2 : 1} style={{ flex: 1, minWidth: 0, fontSize: 13, color: c.foreground, fontWeight: open ? "600" : "400" }}>
        {inTree ? label ?? name : <><Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{dir}</Text>{name}</>}
      </Text>
      <ChangeCounts c={c} f={f} />
    </Pressable>
    {open && <Patch ctx={ctx} s={s} file={f} />}
  </View>;
}

/**
 * Syntax colours by run kind (shared/highlight.ts), GitHub's for light and dark grounds: each reads at 4.5:1 on the
 * page ground and on an added or removed line's tint. Punctuation and plain text keep the foreground.
 */
const SYNTAX = {
  light: { k: "#cf222e", s: "#0a3069", c: "#6e7781", n: "#0550ae", t: "#953800", f: "#8250df", a: "#0550ae", m: "#116329" },
  dark: { k: "#ff7b72", s: "#a5d6ff", c: "#8b949e", n: "#79c0ff", t: "#ffa657", f: "#d2a8ff", a: "#79c0ff", m: "#7ee787" },
} as const;
export type Paint = (from: number, to: number) => ReactNode;
const CODE_FONT = { fontFamily: MONO, fontSize: 12, lineHeight: 18 };

/**
 * A line's painter: its text from `from` to `to` as runs of colour (the worker's `marks`), each changed range
 * (`changed`) on a stronger tint. Without either it is the plain text.
 */
export function linePainter(text: string, marks: string | undefined, changed: string | undefined, palette: Record<string, string>, strong: string | null): Paint | undefined {
  if (!marks && !changed) return undefined;
  const runs: { end: number; color?: string }[] = [];
  let at = 0;
  const re = /([a-z_])(\d+)/g;
  for (let m = re.exec(marks ?? ""); m; m = re.exec(marks ?? "")) {
    const len = Number(m[2]); if (!(len > 0)) continue;
    at += len; runs.push({ end: Math.min(at, text.length), color: palette[m[1]!] });
  }
  if (at < text.length) runs.push({ end: text.length });
  const ranges = strong ? (changed ?? "").split(" ").filter(Boolean).map(x => x.split(",").map(Number) as [number, number]).filter(([a, l]) => l > 0 && a >= 0) : [];
  return (from, to) => {
    const cuts = new Set<number>([from, to]);
    for (const r of runs) if (r.end > from && r.end < to) cuts.add(r.end);
    for (const [a, l] of ranges) { if (a > from && a < to) cuts.add(a); if (a + l > from && a + l < to) cuts.add(a + l); }
    const points = [...cuts].sort((x, y) => x - y);
    const out: ReactNode[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const p = points[i]!, q = points[i + 1]!;
      const run = runs.find(r => r.end > p);
      const hot = ranges.some(([a, l]) => p >= a && p < a + l);
      // Each span carries the code's own font: the client's Text sets the app's defaults on every node, nested too.
      const style = { ...CODE_FONT, ...(run?.color ? { color: run.color } : {}), ...(hot && strong ? { backgroundColor: strong, borderRadius: 2 } : {}) };
      out.push(run?.color || hot ? <Text key={p} style={style}>{text.slice(p, q)}</Text> : <Text key={p} style={CODE_FONT}>{text.slice(p, q)}</Text>);
    }
    return out;
  };
}

/**
 * One file's patch, read when it opens (follow.pr-patch) and kept for the PR's head. Coloured by the worker's runs and
 * changed words (invariant 434); added and removed lines carry a tint, a stronger gutter and their sign. Lines wrap:
 * nothing scrolls sideways (invariant 155).
 */
function Patch({ ctx, s, file: f }: { ctx: DetailCtx; s: PrSubject; file: PrFile }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const read = usePrRpc(prPatchRpc);
  const q = useQuery({ queryKey: ["follow-up", "pr-patch", s.key, s.headSha, f.path], queryFn: () => read({ key: s.key, path: f.path }), staleTime: 30 * 60_000 });
  const lines = useMemo(() => q.data?.patch ? patchLines(q.data.patch) : [], [q.data]);
  const all = q.data?.patch ? q.data.patch.split("\n").length : 0;
  const light = isLight(c);
  const palette = light ? SYNTAX.light : SYNTAX.dark;
  const pad = { paddingHorizontal: 10, paddingVertical: 8 };
  // Invariant 819: the patch's lines in skeleton at its line height, never a static line.
  if (q.isPending) return <View style={pad}><AfterDelay><SkeletonText lines={6} lineHeight={18} color={skeletonColor(c)} widths={["72%", "58%", "84%", "40%", "66%", "52%"]} label="Reading the patch" /></AfterDelay></View>;
  if (q.error) return <Text style={[pad, { color: c.statusDanger, fontSize: 12.5 }]}>{`Couldn't read the patch: ${errorText(q.error)}`}</Text>;
  if (!q.data?.patch) return <Text style={[pad, { color: c.foregroundMuted, fontSize: 12.5 }]}>{q.data?.why ?? "No patch."}</Text>;
  // Desktop: old | new, as a unified diff reads. A phone: one column of new numbers, a removed line's old one dimmed.
  const layout = compact ? "one" as const : "two" as const;
  const colPx = (digits: number) => digits * 7 + 12;
  const widths = layout === "two" ? [colPx(gutterDigits(lines, "old")), colPx(gutterDigits(lines, "new"))]
    : [colPx(Math.max(gutterDigits(lines, "new"), gutterDigits(lines.filter(l => l.kind === "del"), "old")))];
  const tint = (l: PatchLine, a: number) => l.kind === "add" ? withAlpha(c.statusSuccess, a) : l.kind === "del" ? withAlpha(c.statusDanger, a) : l.kind === "hunk" ? withAlpha(c.accent, a * 0.6) : "transparent";
  return <View testID="follow-up-pr-patch" style={{ borderTopWidth: 1, borderTopColor: c.border, paddingBottom: 4, backgroundColor: c.surface0 }}>
    {lines.map((l: PatchLine, i: number) => {
      const strong = l.kind === "add" ? withAlpha(c.statusSuccess, light ? 0.3 : 0.38) : l.kind === "del" ? withAlpha(c.statusDanger, light ? 0.28 : 0.38) : null;
      const paint = l.kind === "hunk" || l.kind === "note" ? undefined : linePainter(l.text, q.data?.marks?.[i], q.data?.changed?.[i], palette, strong);
      return <View key={i} style={{ flexDirection: "row", backgroundColor: tint(l, 0.12), ...(l.kind === "hunk" ? { marginTop: i ? 4 : 0, paddingVertical: 2 } : {}) }}>
        <View style={{ flexDirection: "row", backgroundColor: tint(l, 0.12) }}>
          {patchGutter(l, layout).map((cell, j) => <Text key={j} accessibilityElementsHidden importantForAccessibility="no" style={{ width: widths[j], textAlign: "right", paddingRight: 6, fontFamily: MONO, fontSize: 11.5, lineHeight: 18, color: c.foregroundMuted, opacity: cell.dim ? 0.5 : 0.85 }}>{cell.text}</Text>)}
        </View>
        <Text style={{ width: 16, textAlign: "center", fontFamily: MONO, fontSize: 12, lineHeight: 18, fontWeight: "600", color: l.kind === "add" ? c.statusSuccess : l.kind === "del" ? c.statusDanger : c.foregroundMuted }}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</Text>
        <CodeText text={l.text} code={l.kind !== "hunk" && l.kind !== "note"} cap={compact ? HANG_CAP_PHONE : HANG_CAP} color={l.kind === "hunk" || l.kind === "note" ? c.foregroundMuted : c.foreground} paint={paint} />
      </View>;
    })}
    {all > PATCH_LINES && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(`${s.url}/files`)} style={state => ({ ...focusRing(focused(state), c, true), ...pad, minHeight: compact ? 44 : undefined })}>
      <Text style={{ color: c.foregroundMuted, fontSize: 12.5 }}>{`${all - PATCH_LINES} more lines · `}<Text style={{ color: c.accent }}>{`Open on ${changeNoun([s.repo]).site}`}</Text></Text>
    </Pressable>}
  </View>;
}

/** Columns a wrapped line may hang by before its rest keeps its own spaces: enough for deep code, and room left on a phone. */
const HANG_CAP = 40, HANG_CAP_PHONE = 16;
/**
 * One diff line's code. On the web a wrapped continuation hangs under the line's own indent (`hangingIndent`): the
 * line is one selectable text whose start is padded by the indent's columns, and its real leading whitespace is an
 * inline box as wide as those columns pulled back over the padding, so a copy gives the patch line, tabs and spaces
 * as written. A phone app's text can't size an inline box, so there the line wraps from the code's edge. `paint`
 * colours a range of the line (syntax and changed words); without it the text is plain.
 */
export function CodeText({ text, code, cap, color, paint }: { text: string; code: boolean; cap: number; color: string; paint?: Paint }) {
  const style = { fontFamily: MONO, fontSize: 12, lineHeight: 18, color, ...(Platform.OS === "web" ? { tabSize: 4 } as object : {}) };
  const box = { flex: 1, minWidth: 0, paddingRight: 8 };
  const hang = code && Platform.OS === "web" ? hangingIndent(text, 4, cap) : { columns: 0, rest: text };
  if (hang.columns === 0) return <Text selectable style={[style, box]}>{text ? paint ? paint(0, text.length) : text : " "}</Text>;
  const w = `${hang.columns}ch`;
  const lead = text.slice(0, text.length - hang.rest.length);
  return <Text selectable style={[style, box, { paddingLeft: w } as object]}>
    <Text style={{ display: "inline-block", width: w, marginLeft: `-${w}`, overflow: "hidden", whiteSpace: "pre", tabSize: 4 } as object}>{lead}</Text>
    {paint ? paint(lead.length, text.length) : hang.rest}
  </Text>;
}

/**
 * A review someone sent, with its words (invariant 386): who, the verdict and when, then the body with Follow-up's
 * sections drawn back (ReviewBodyView). Open on GitHub for the rest (replies to a review live there).
 */
function SentReviewCard({ ctx, s, review: r, description, shown }: { ctx: DetailCtx; s: PrSubject; review: SubmittedReview; description: string; shown: Record<string, string> }) {
  const { theme, compact, now } = ctx; const c = theme.colors; const tx = text(c, compact);
  const who = reviewerName({ login: r.author, name: r.name }, s.me ?? []);
  const tone = r.state === "approved" ? c.statusSuccess : r.state === "changes_requested" ? c.statusDanger : c.foregroundMuted;
  const glyph = r.state === "approved" ? "CircleCheck" : r.state === "changes_requested" ? "FileDiff" : "MessageSquare";
  return <View accessibilityLabel={`Review by ${who}, ${REVIEW_STATE_WORDS[r.state]}`} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Disc theme={theme} name={r.name ?? r.author} login={r.author} repo={s.repo} size={20} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, fontWeight: "600" }}>{who}<Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` · ${ago(now - r.at)}`}</Text></Text>
      <Icon name={glyph} size={13} color={tone} />
      <Text style={{ color: tone, fontSize: 12, fontWeight: "600" }}>{REVIEW_STATE_WORDS[r.state].replace(/^./, m => m.toUpperCase())}</Text>
      {r.url ? <IconButton theme={theme} compact={compact} icon="ExternalLink" label={`Open on ${changeNoun([s.repo]).site}`} tooltip onPress={() => ctx.openLink(r.url)} /> : null}
    </View>
    <View style={{ paddingHorizontal: 12, paddingVertical: 10 }}>
      <ReviewBodyView c={c} style={tx.body} body={r.body} description={description} shown={shown} />
    </View>
  </View>;
}

function ThreadCard({ ctx, s, thread: t, onAct }: { ctx: DetailCtx; s: PrSubject; thread: ReviewThread; onAct: (t: ReviewThread, action: ThreadAction, body?: string) => Promise<boolean> }) {
  const { theme, compact, now } = ctx; const c = theme.colors; const tx = text(c, compact);
  // The reply field and its words survive a view rebuild (invariant 184).
  const [replying, setReplying] = useKept(`prs:${s.key}:${t.id}:replying`, false);
  const [words, setWords] = useKept(`prs:${s.key}:${t.id}:reply`, "");
  const [sending, setSending] = useState(false);
  const site = changeNoun([s.repo]).site;
  const send = async () => {
    const body = words.trim(); if (!body || sending) return;
    setSending(true);
    const ok = await onAct(t, "reply", body);
    setSending(false);
    if (ok) { setWords(""); setReplying(false); }
  };
  const replyWhy = threadRefusal(t, "reply");
  const flip: ThreadAction = t.resolved ? "unresolve" : "resolve";
  const flipWhy = threadRefusal(t, flip);
  const first = t.comments[0];
  return <View accessibilityLabel={`Thread on ${threadWhere(t)}${t.resolved ? ", resolved" : ""}`} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden", opacity: t.resolved ? 0.85 : 1 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Icon name="FileCode" size={13} color={c.foregroundMuted} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, fontFamily: MONO }}>{threadWhere(t)}</Text>
      {t.resolved && <Text style={{ color: c.statusSuccess, fontSize: 12, fontWeight: "600" }}>Resolved</Text>}
    </View>
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 12 }}>
      {t.comments.map((m, i) => <View key={m.id} style={{ flexDirection: "row", gap: 8 }}>
        <Disc theme={theme} name={m.name ?? m.author} login={m.author} repo={s.repo} size={20} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{reviewerName({ login: m.author, name: m.name }, s.me ?? [])}<Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` · ${ago(now - m.at)}`}</Text></Text>
          <RichText markdown={c} style={tx.body}>{bodyMarkdown(m.body)}</RichText>
          {i === 0 && t.more > 0 && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(first!.url || s.url)} style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 24, justifyContent: "center" }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 12, textDecorationLine: "underline" }}>{`${t.more} more on ${site}`}</Text>
          </Pressable>}
        </View>
      </View>)}
      {replying && <SubmitScope enabled={!!words.trim() && !sending} onSubmit={() => void send()} compact={compact} style={{ gap: 8 }}>
        <DictatedField theme={theme} compact={compact} multiline autoFocus value={words} onChangeText={setWords} placeholder={["Reply…"]} accessibilityLabel={`Reply on ${threadWhere(t)}`} editable={!sending}
          onKeyPress={e => { if (e.nativeEvent.key === "Escape") setReplying(false); }}
          style={{ minHeight: compact ? 88 : 72, borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, color: c.foreground, backgroundColor: c.surface0, fontSize: compact ? 15 : 13, lineHeight: compact ? 20 : 18, textAlignVertical: "top" }} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Button theme={theme} compact={compact} kind="primary" icon="Send" title="Reply" shortcut loading={sending} disabled={!words.trim() || sending} onPress={() => void send()} />
          <Button theme={theme} compact={compact} kind="ghost" title="Cancel" disabled={sending} onPress={() => setReplying(false)} />
        </View>
      </SubmitScope>}
      {!replying && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {!replyWhy && <Button theme={theme} compact={compact} kind="secondary" icon="Reply" title={words.trim() ? "Reply · draft" : "Reply"} onPress={() => setReplying(true)} />}
        {!flipWhy && <Button theme={theme} compact={compact} kind="ghost" icon={t.resolved ? "RotateCcw" : "Check"} title={t.resolved ? "Unresolve" : "Resolve"} onPress={() => void onAct(t, flip)} />}
        {replyWhy && flipWhy && <Text style={tx.meta}>{replyWhy}</Text>}
      </View>}
    </View>
  </View>;
}

/** Whether children draw anything: null, false, undefined and "" (at any depth of arrays) draw nothing. */
export const drawsSomething = (children: ReactNode): boolean => Children.toArray(children).some(ch => ch !== "");

/**
 * A labelled block of the pane's side column. A block with nothing under its label draws nothing (invariant 424,
 * `a-block-has-content`): never a bare head.
 */
export function Block({ theme, label, children, action }: { theme: Theme; label: string; children: ReactNode; action?: ReactNode }) {
  const c = theme.colors;
  if (!drawsSomething(children)) return null;
  const head = <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</Text>;
  return <View style={{ gap: 8 }}>
    {action ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 }}><View style={{ flex: 1 }}>{head}</View>{action}</View> : head}
    {children}
  </View>;
}

/**
 * A person's face, the one drawing of a person on every surface (invariant 393, `every-person-draws-one-face`): their
 * forge picture (`useAvatar`, read through the worker) over their initials, which show while it loads and whenever
 * there is none or it fails to draw. A team draws the team glyph, never a picture. `mark` is a reviewer's state dot.
 */
export function Disc({ theme, name, login, repo, size, mark, team }: { theme: Theme; name: string; login: string | null; repo: string | null; size: number; mark?: Reviewer["state"]; team?: boolean }) {
  const c = theme.colors;
  const face = useAvatar(repo, team ? null : login);
  const markColor = mark === "approved" ? c.statusSuccess : mark === "changes" ? c.statusWarning : mark === "commented" ? c.foregroundMuted : null;
  return <View style={{ width: size, height: size }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.14 : 0.22) }}>
      {team ? <Icon name="Users" size={Math.round(size * 0.55)} color={c.foregroundMuted} /> : <Text style={{ color: c.foreground, fontSize: Math.max(8, Math.round(size * 0.42)), fontWeight: "600", letterSpacing: -0.2 }}>{initials(name)}</Text>}
      {face.src && <Image source={{ uri: face.src }} onError={face.broken} accessibilityIgnoresInvertColors style={{ position: "absolute", left: 0, top: 0, width: size, height: size, borderRadius: size / 2 }} />}
    </View>
    {mark && <View style={{ position: "absolute", right: -2, bottom: -2, width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: c.surface0, backgroundColor: markColor ?? c.surface0, ...(markColor ? {} : { borderColor: c.foregroundMuted, borderWidth: 1.5 }) }} />}
  </View>;
}

/** What the pane's facts act through: the page's row actions, the reviewer picker and its fresh read (client/prs.tsx). */
export type FactsCtx = DetailCtx & {
  outcomes: Record<string, Outcome>; act: (action: BatchKind, keys: string[]) => void;
  picking: string | null; setPicking: (key: string | null) => void;
  pickReviewers: (key: string, reviewers: { login: string; name: string | null }[], remember: boolean) => void;
  refresh: () => void; refreshing: boolean;
  /** The hover preview (invariant 461): the facts as words, without the switch, the picker or Refresh (those are the page's). */
  readOnly?: boolean;
};

/**
 * The facts only the detail read knows (Linked, Assignees), each a block when there is something to show. The pane
 * draws them under its Checks and Reviewers; the workspace sheet draws them under its own status, which already says
 * the checks and reviewers (one place per fact, invariant 377).
 */
export function DetailFacts({ ctx, detail }: { ctx: DetailCtx; detail: PrDetail | undefined }) {
  const { theme, compact } = ctx; const t = text(theme.colors, compact);
  return <>
    {!!detail?.linked.length && <Block theme={theme} label="Linked"><LinkedFacts ctx={ctx} detail={detail} compact={compact} /></Block>}
    {!!detail?.assignees.length && <Block theme={theme} label="Assignees"><People theme={theme} repo={parsePrKey(detail.key)?.repo ?? null} people={detail.assignees} t={t} /></Block>}
  </>;
}

export const GLYPH_ICON: Record<string, string> = { approved: "CircleCheck", changes: "CircleAlert", required: "CircleDashed", none: "Minus", merged: "GitMerge", passed: "Check", failed: "X", cancelled: "CircleSlash", running: "LoaderCircle", clean: "GitMerge", conflicts: "TriangleAlert", behind: "ArrowDown", blocked: "Lock" };

export const toneInk = (c: Colors, t: Tone) => t === "danger" ? c.statusDanger : t === "warning" ? warnInk(c) : t === "approved" ? c.statusSuccess : t === "merged" ? mergedColor(c) : c.foregroundMuted;

/** Amber text on a light page needs a darker ink to read (DESIGN.md's readable rule). */
export const warnInk = (c: Colors) => isLight(c) ? "#a15c00" : c.statusWarning;

/**
 * Rerun failed checks on the Pull requests page (invariant 476): one click beside the pane head's "N checks failed",
 * the page's own pr_batch action and the same server path as every surface's. Null when the rule refuses it.
 */
export function PaneRerun({ theme, compact, row, outcome, act }: { theme: Theme; compact: boolean; row: Row; outcome: { action: string; phase: string } | undefined; act: (action: "rerun_checks", keys: string[]) => void }) {
  const tr = useText();
  if (refuseWhy("rerun_checks", row) !== null) return null;
  const mine = outcome?.action === "rerun_checks" ? outcome.phase : null;
  return <SmallButton theme={theme} compact={compact} title={tr(mine === "running" ? "prs.rerun.running" : mine === "done" ? "prs.rerun.done" : "prs.rerun.label")}
    icon={mine === "done" ? "Check" : "RotateCcw"} spinning={mine === "running"} disabled={mine === "running" || mine === "done"} onPress={() => act("rerun_checks", [row.key])} />;
}

/**
 * `iconOnly`: the icon alone at the same 44 px target (a narrow card row); `title` stays the button's accessible name
 * unless `accessibilityLabel` says more (which PR a card row's Add asks on). Its outline is a step stronger than the
 * hairline border, which all but vanished on a dark card. `height`: a desktop control's height where DESIGN.md's 32 px
 * applies (a card's buttons); 28 by default. `wrap`: a long label takes two lines instead of an ellipsis (a phone's full-width bulk button that names people).
 */
export function SmallButton({ theme, compact, title, onPress, kind = "secondary", icon, spinning, disabled, iconOnly, accessibilityLabel, height, wrap }: { theme: Theme; compact: boolean; title: string; onPress: () => void; kind?: "primary" | "secondary"; icon?: string; spinning?: boolean; disabled?: boolean; iconOnly?: boolean; accessibilityLabel?: string; height?: number; wrap?: boolean }) {
  const c = theme.colors;
  const primary = kind === "primary";
  const fg = primary ? c.accentForeground : c.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} accessibilityState={{ disabled: !!disabled, busy: !!spinning }} onPress={onPress} disabled={disabled}
    style={state => ({ ...focusRing(focused(state), c), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: compact ? 44 : height ?? 28, minWidth: compact ? 44 : undefined, paddingHorizontal: compact ? 12 : 10, borderRadius: 6,
      backgroundColor: primary ? (hovered(state) ? withAlpha(c.accent, 0.9) : c.accent) : hovered(state) ? c.surface2 : c.surface1, borderWidth: primary ? 0 : 1, borderColor: iconOnly ? withAlpha(c.foreground, 0.18) : c.border, opacity: disabled && !spinning ? 0.5 : 1 })}>
    {spinning ? <Icon name="LoaderCircle" size={iconOnly ? 16 : 13} color={c.foregroundMuted} /> : icon ? <Icon name={icon} size={iconOnly ? 16 : 13} color={fg} /> : null}
    {!iconOnly && <Text numberOfLines={wrap ? 2 : 1} style={{ flexShrink: 1, textAlign: "center", color: spinning ? c.foregroundMuted : fg, fontSize: compact ? 14 : 12, fontWeight: "600" }}>{title}</Text>}
  </Pressable>;
}

/**
 * A PR's title and the line under it (author, branches, files and lines, age): the Pull requests pane's head and the
 * hover preview's (invariant 461), one component. `p` absent (a closed PR, which has no list row): its title alone.
 */
export function PrHeadline({ theme, compact, p, title, now }: { theme: Theme; compact: boolean; p: InboxPr | null; title: string; now: number }) {
  const c = theme.colors; const t = text(c, compact);
  return <>
    <Text selectable accessibilityRole="header" style={compact ? t.title : t.headline}>{p?.title ?? title}</Text>
    {p && <Text selectable numberOfLines={2} style={t.meta}>{`${p.author.name} · ${p.headRef} → ${p.baseRef} · `}{p.files + p.additions + p.deletions > 0 && <>{`${p.files} files · `}<Text style={{ color: c.statusSuccess }}>{`+${p.additions}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${p.deletions}`}</Text>{" · "}</>}{age(p, now)}</Text>}
  </>;
}

/** The pane's facts (invariant 376). Status reads the row's three glyphs in the same words as their hover tips (paneFacts). */
export function Facts({ ctx, row, state, compact, folded, detail }: { ctx: FactsCtx; row: Row; state: { text: string; tone: Tone }; compact: boolean; folded: boolean; detail: PrDetail | undefined }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr; const ck = p.checks;
  const glyphs = paneFacts(row);
  // Narrow pane and phone: the column folds into lines (invariant 376), each opening its block in place. Pick
  // reviewers… from the row menu opens Reviewers, where the picker is.
  const [opened, setOpened] = useKept<string | null>(`prs:${row.key}:fact`, null);
  const showing = (id: string) => opened === id || (id === "reviewers" && ctx.picking === row.key);
  const canAuto = !ctx.readOnly && mergeWhenReadyShown(row);
  const statusLines = glyphs.length > 0 && <View style={{ gap: compact ? 4 : 2 }}>
    {glyphs.map(g => <View key={g.what} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 32 : 24 }}>
      <Icon name={GLYPH_ICON[g.kind] ?? "Minus"} size={13} color={g.kind === "none" ? c.foregroundMuted : toneInk(c, g.tone)} />
      <Text numberOfLines={2} style={[t.meta, { flex: 1, color: g.tone === "muted" ? c.foregroundMuted : toneInk(c, g.tone) }]}>{g.words}</Text>
    </View>)}
  </View>;
  const blocks: Record<FoldedFact["id"], ReactNode> = {
    checks: ck.state !== "none" ? <ChecksFacts ctx={ctx} row={row} detail={detail} compact={compact} /> : null,
    reviewers: <ReviewersFacts ctx={ctx} row={row} detail={detail} compact={compact} folded={folded} />,
    linked: <LinkedFacts ctx={ctx} detail={detail} compact={compact} />,
    assignees: detail?.assignees.length ? <People theme={theme} repo={p.repo} people={detail.assignees} t={t} /> : null,
  };
  // With nothing left for Status to say, the folded lines start right under the head's own divider: no second rule.
  if (folded) return <View style={{ gap: 6 }}>
    {glyphs.length > 0 && statusLines}
    <View style={glyphs.length ? { borderTopWidth: 1, borderTopColor: c.border } : undefined}>
      {foldedFacts(p, detail, row.me ?? []).map(f => {
        const on = showing(f.id);
        return <View key={f.id} style={{ borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Pressable accessibilityRole="button" aria-expanded={on} accessibilityState={{ expanded: on }} accessibilityLabel={`${f.label}: ${f.text}`}
            onPress={() => { if (on && ctx.picking === row.key && f.id === "reviewers") ctx.setPicking(null); setOpened(on ? null : f.id); }}
            style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 32, paddingHorizontal: 2, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
            <Icon name={on ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
            <Text style={{ width: compact ? 82 : 76, color: c.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{f.label}</Text>
            <Text numberOfLines={1} style={[t.meta, { flex: 1, color: c.foreground }]}>{f.text}</Text>
          </Pressable>
          {on && <View style={{ paddingLeft: 23, paddingRight: 2, paddingBottom: 10, paddingTop: 2 }}>{blocks[f.id]}</View>}
        </View>;
      })}
    </View>
    {canAuto && <View style={{ alignSelf: "flex-start" }}><Switch theme={theme} compact={compact} label="Merge when ready" value={p.autoMerge} onChange={on => ctx.act(on ? "auto_merge" : "auto_merge_off", [row.key])} /></View>}
  </View>;
  return <View style={{ gap: 18 }}>
    <Block theme={theme} label="Status">
      {statusLines}
      {canAuto && <View style={{ alignSelf: "flex-start" }}><Switch theme={theme} label="Merge when ready" value={p.autoMerge} onChange={on => ctx.act(on ? "auto_merge" : "auto_merge_off", [row.key])} hint={`${changeNoun([p.repo]).site} merges it once checks and reviews pass.`} /></View>}
    </Block>
    {blocks.checks && <Block theme={theme} label="Checks">{blocks.checks}</Block>}
    <Block theme={theme} label="Reviewers" action={ctx.readOnly ? undefined : <IconButton theme={theme} compact={compact} icon="RefreshCw" label={`Read ${changeNoun([p.repo]).site} again`} tooltip spinning={ctx.refreshing} disabled={ctx.refreshing} onPress={ctx.refresh} />}>{blocks.reviewers}</Block>
    <DetailFacts ctx={ctx} detail={detail} />
    {!!p.labels?.length && <Block theme={theme} label="Labels">
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{p.labels.map(l => <View key={l} style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: c.border }}><Text style={{ color: c.foreground, fontSize: 12 }}>{l}</Text></View>)}</View>
    </Block>}
  </View>;
}

function People({ theme, repo, people, t }: { theme: Theme; repo: string | null; people: { login: string; name?: string }[]; t: ReturnType<typeof text> }) {
  return <View style={{ gap: 6 }}>{people.map(a => <View key={a.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
    <Disc theme={theme} name={a.name ?? a.login} login={a.login} repo={repo} size={20} />
    <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{a.name ?? a.login}</Text>
  </View>)}</View>;
}

/** Checks: the bar, the failed ones by name, and View all (every check in place from the pane's read, else the forge's tab). */
function ChecksFacts({ ctx, row, detail, compact }: { ctx: FactsCtx; row: Row; detail: PrDetail | undefined; compact: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact); const tr = useText();
  const p = row.pr; const ck = p.checks;
  const total = Math.max(1, ck.passed + ck.failed + ck.running);
  const [all, setAll] = useKept(`prs:${row.key}:checks-all`, false);
  const listed = detail?.checks.length ? checksInOrder(detail.checks) : null;
  const more = detail ? detail.checksTotal - detail.checks.length : 0;
  // View all is the fold; opened, the rows page through the shared list (every list that grows draws one page at a time).
  const paged = usePagedList({ items: listed ?? [], resetKey: row.key, theme, compact, noun: "checks" });
  const site = changeNoun([p.repo]).site;
  const ink = (s: PrCheck["state"]) => s === "failed" ? c.statusDanger : s === "passed" ? c.statusSuccess : c.foregroundMuted;
  const icon = (s: PrCheck["state"]) => s === "failed" ? "CircleX" : s === "passed" ? "CircleCheck" : s === "running" ? "LoaderCircle" : "CircleMinus";
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: withAlpha(c.foregroundMuted, 0.18) }}>
      <View style={{ flex: ck.passed / total, backgroundColor: c.statusSuccess }} /><View style={{ flex: ck.failed / total, backgroundColor: c.statusDanger }} /><View style={{ flex: ck.running / total, backgroundColor: withAlpha(c.foregroundMuted, 0.5) }} />
    </View>
    <Text style={t.meta}>{checksWords(ck)}</Text>
    {/* Each failing optional check of a tracked PR with Add to repairs (invariant 222), as on the workspace sheet. */}
    {!ctx.readOnly && p.workspace && p.optionalChecks?.failed.map(check => <View key={check} style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <Icon name="CircleX" size={13} color={warnInk(c)} />
      <Text style={[t.meta, { flex: 1, minWidth: 140, color: c.foreground }]}>{check}<Text style={{ color: c.foregroundMuted }}>{tr("prs.checks.optionalTag")}</Text></Text>
      <AddCheckToRepairs workspaceId={p.workspace!} prKey={row.key} prRef={refOf(p.repo, p.number)} check={check} added={p.optionalChecks!.added.includes(check)} theme={theme} compact={compact} />
    </View>)}
    {all && listed && <View accessibilityLabel="Every check" style={{ gap: 2 }}>
      {paged.shown.map((k, i) => <Pressable key={`${k.name}-${(paged.info?.from ?? 0) + i}`} accessibilityRole={k.url ? "link" : undefined} disabled={!k.url} onPress={() => k.url && ctx.openLink(k.url)}
        accessibilityLabel={`${k.name}, ${k.state}`}
        style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 40 : 24, borderRadius: 4, backgroundColor: hovered(state) && k.url ? c.surface1 : "transparent" })}>
        <Icon name={icon(k.state) as never} size={13} color={ink(k.state)} />
        <Text numberOfLines={1} style={[t.meta, { flex: 1, color: k.state === "failed" ? c.statusDanger : c.foreground }]}>{k.name}</Text>
        {k.url && <Icon name="ExternalLink" size={11} color={c.foregroundMuted} />}
      </Pressable>)}
      {paged.footer}
      {more > 0 && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(checksUrl(p))}
        style={state => ({ ...focusRing(focused(state), c, true), alignSelf: "flex-start", minHeight: compact ? 44 : 22, justifyContent: "center" })}>
        <Text style={{ color: c.accent, fontSize: 12.5 }}>{`${more} more on ${site}`}</Text>
      </Pressable>}
    </View>}
    <Pressable accessibilityRole={listed ? "button" : "link"} aria-expanded={listed ? all : undefined}
      onPress={() => listed ? setAll(!all) : ctx.openLink(checksUrl(p))}
      style={state => ({ ...focusRing(focused(state), c, true), alignSelf: "flex-start", minHeight: compact ? 44 : 22, justifyContent: "center" })}>
      <Text style={{ color: c.accent, fontSize: 12.5 }}>{listed ? all ? "Show fewer" : `View all ${detail!.checksTotal}` : `View all on ${site}`}</Text>
    </Pressable>
  </View>;
}

/** Reviewers: people and bots with their state, Add (the picker in place) on the developer's own PR. */
function ReviewersFacts({ ctx, row, detail, compact, folded }: { ctx: FactsCtx; row: Row; detail: PrDetail | undefined; compact: boolean; folded: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr;
  const picking = ctx.picking === row.key;
  return <View style={{ gap: 6 }}>
    {p.reviewers.length ? p.reviewers.map(r => <View key={r.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Disc theme={theme} name={r.name ?? r.login} login={r.login} repo={p.repo} size={20} mark={r.state} team={r.team} />
      <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{reviewerName(r, row.me ?? [])}{r.bot ? <Text style={{ color: c.foregroundMuted }}> · bot</Text> : null}</Text>
      {/* The decision's own reviewers show no state word: Status already says it with who (reviewWords). */}
      {reviewerStateWord(r, p) && <Text style={{ flexShrink: 0, color: r.state === "approved" ? c.statusSuccess : r.state === "changes" ? warnInk(c) : c.foregroundMuted, fontSize: 12 }}>{reviewerStateWord(r, p)}</Text>}
    </View>) : folded ? null : <Text style={t.meta}>Nobody asked yet</Text>}
    {picking && <ReviewerPicker key={row.key} repo={p.repo} author={p.author.login} suggested={row.preset?.reviewers} theme={theme} compact={compact} busy={ctx.outcomes[row.key]?.phase === "running"}
      onCancel={() => ctx.setPicking(null)} onRequest={(picked, remember) => ctx.pickReviewers(row.key, picked, remember)} />}
    {!picking && <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {!ctx.readOnly && canAddReviewers(row) && <SmallButton theme={theme} compact={compact} title="Add" icon="UserPlus" kind="secondary" disabled={ctx.outcomes[row.key]?.phase === "running"} onPress={() => ctx.setPicking(row.key)} />}
      {folded && !ctx.readOnly && <SmallButton theme={theme} compact={compact} title="Refresh" icon="RefreshCw" kind="secondary" spinning={ctx.refreshing} disabled={ctx.refreshing} onPress={ctx.refresh} />}
    </View>}
  </View>;
}

/** Linked: the issues the PR is about (invariant 376), each opening where it lives; one nobody located is plain words. */
function LinkedFacts({ ctx, detail, compact }: { ctx: DetailCtx; detail: PrDetail | undefined; compact: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const items = detail?.linked ?? [];
  if (!items.length) return <Text style={t.meta}>Nothing linked</Text>;
  // Colour carries meaning (DESIGN.md): done is green, anything else pending; never the merged purple.
  const tone = (x: PrIssue["tone"]) => toneInk(c, issueTone(x));
  return <View style={{ gap: 4 }}>{items.map(issue => <Pressable key={issue.key} accessibilityRole={issue.url ? "link" : undefined} disabled={!issue.url} onPress={() => issue.url && ctx.openLink(issue.url)}
    accessibilityLabel={[issue.key, issue.title, issue.status].filter(Boolean).join(", ")}
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 26, borderRadius: 4, backgroundColor: hovered(state) && issue.url ? c.surface1 : "transparent" })}>
    <Icon name={issue.kind === "issue" ? "CircleDot" : "SquareKanban"} size={13} color={tone(issue.tone)} />
    <Text numberOfLines={1} style={[t.body, { flex: 1, minWidth: 0 }]}>
      <Text style={{ color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{issueRef(issue)}</Text>
      {issue.title ? <RichText plain>{` ${issue.title}`}</RichText> : null}
    </Text>
    {/* The state is whole; the title gives way (a Text shrinks by default on the web, cutting "Open" to "Ope"). */}
    {issue.status && <Text numberOfLines={1} style={{ flexShrink: 0, color: tone(issue.tone), fontSize: 12 }}>{issueStateWord(issue.status)}</Text>}
  </Pressable>)}</View>;
}
