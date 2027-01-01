/*
 * WS-1: the page editor of the school website — the Course Studio way: a list of typed blocks,
 * each a card with its fields; add from a palette by group; move, duplicate, delete; a sticky save
 * bar. One switch chooses the language being written (VI / EN). Save keeps the draft (a newer save
 * by someone else is not overwritten); Preview opens the draft as visitors would see it; Publish
 * makes a fixed version that visitors see. Blocks that would not show are flagged.
 */
import { useContext, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SITE_BLOCKS,
  SITE_BLOCK_KINDS,
  SITE_LIMITS,
  SITE_SLUG,
  SITE_STAT_ICONS,
  siteBlockIssue,
  txt,
  type SiteBlock,
  type SiteBlockGroup,
  type SiteEventFields,
  type SiteReviewAction,
  type SiteLang,
  type SiteStatIcon,
  type SitePage,
  type SitePageInput,
} from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner, useNarrow } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import {
  INPUT,
  CategoriesCtx,
  ImageField,
  ItemList,
  LangCtx,
  LinkField,
  PagesCtx,
  PlainField,
  TxtField,
} from "./websiteFields";
import { RichTextBlock } from "./websiteRich";

/** WS-11: how a block shows its items */
function LayoutPick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs">
      {t(label)}
      <select
        className="rounded border border-border bg-surface px-1 py-0.5"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {t(l)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** WS-10: the names of the icons of the numbers */
const STAT_ICON_LABEL: Record<SiteStatIcon, string> = {
  calendar: "Icon: calendar",
  award: "Icon: medal",
  graduation: "Icon: graduation cap",
  globe: "Icon: globe",
  users: "Icon: people",
  star: "Icon: star",
  book: "Icon: book",
  home: "Icon: house",
  heart: "Icon: heart",
  trophy: "Icon: trophy",
  school: "Icon: school",
  chart: "Icon: chart",
};

const GROUPS: [SiteBlockGroup, string][] = [
  ["basic", "Basic"],
  ["layout", "Layout"],
  ["showcase", "Showcase"],
  ["live", "From OGC"],
];
const newId = () => `b${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const inputOf = (p: SitePage): SitePageInput => ({
  categoryId: p.categoryId,
  postDate: p.postDate,
  cover: p.cover,
  excerpt: p.excerpt,
  pinned: p.pinned,
  event: p.event,
  slug: p.slug,
  title: p.title,
  description: p.description,
  shareImage: p.shareImage,
  doc: p.doc,
  rev: p.rev,
});
const REASON: Record<string, string> = {
  conflict: "Someone else saved this page meanwhile. Reload to see their version.",
  slug_taken: "Another page has this address.",
  blocks_with_errors: "Fix the blocks marked in red first.",
  unknown_image: "An image is no longer in the library.",
  no_title: "The page needs a title.",
  in_review: "It is waiting for review. Withdraw it to edit.",
  not_in_review: "It is no longer waiting for review. Reload.",
  own_submission: "You sent it for review: another person publishes it.",
  nothing_to_publish: "Nothing new to publish since the last version.",
  note_required: "Write what to change.",
  access_policy: "Your role does not allow this.",
};
const DONE: Record<string, string> = {
  submit: "Sent for review. A publisher will look at it.",
  withdraw: "Withdrawn: you can edit again.",
  approve: "Published: visitors see this version",
  "request-changes": "Sent back with your note.",
  unpublish: "Hidden from visitors",
};
type Step = "submit" | "withdraw" | "approve" | "request-changes" | "unpublish" | "preview";

export function WebsiteEditor() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const nav = useNavigate();
  const narrow = useNarrow();
  const { id = "" } = useParams();
  const q = useQuery({ queryKey: ["site-page", id], queryFn: () => platformApi.sitePage(s, id) });
  const site = useQuery({ queryKey: ["site"], queryFn: () => platformApi.site(s) });
  const [d, setD] = useState<SitePageInput | null>(null);
  const [dirty, setDirty] = useState(false);
  const [lang, setLang] = useState<SiteLang>("vi");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // the draft's HTML, shown in the frame itself (srcdoc): nothing to load into a frame, so no
  // framing header on the way (nginx, the browser's rules for sandboxed frames) can block it
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (q.data && !dirty) setD(inputOf(q.data));
  }, [q.data, dirty]);
  const pages = useMemo(() => site.data?.pages ?? [], [site.data]);
  const cats = useMemo(() => site.data?.categories ?? [], [site.data]);
  if (q.isLoading || !d) return <Spinner label="Loading" />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const p = q.data;
  const edit = (f: (x: SitePageInput) => SitePageInput) => {
    setDirty(true);
    setMsg(null);
    setD((x) => (x ? f(x) : x));
  };
  const setBlocks = (f: (bs: SiteBlock[]) => SiteBlock[]) =>
    edit((x) => ({ ...x, doc: { ...x.doc, blocks: f(x.doc.blocks) } }));
  const setBlock = (i: number, b: SiteBlock) =>
    setBlocks((bs) => bs.map((x, k) => (k === i ? b : x)));
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["site-page", id] }),
      qc.invalidateQueries({ queryKey: ["site"] }),
    ]);
  /** saves the draft if needed; the revision saved, or false */
  const save = async (): Promise<number | false> => {
    if (!dirty) return p.rev;
    setBusy(true);
    const r = await platformApi.sitePageSave(s, id, d);
    setBusy(false);
    if (!r.ok) {
      setMsg({ ok: false, text: t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }) });
      return false;
    }
    setDirty(false);
    setMsg({ ok: true, text: t("Saved") });
    await refresh();
    return r.rev;
  };
  const step = async (k: Step, body: object = {}) => {
    let rev = p.rev;
    if (k === "submit" || k === "preview") {
      const r = await save();
      if (r === false) return;
      rev = r;
    }
    setBusy(true);
    const r = await platformApi.sitePageStep(
      s,
      id,
      k,
      k === "submit" || k === "approve" ? { rev, ...body } : body,
    );
    setBusy(false);
    if (!r.ok)
      return setMsg({
        ok: false,
        text: t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }),
      });
    if (k === "preview" && r.url) {
      const url = `${r.url}${lang === "en" ? "?lang=en" : ""}`;
      if (narrow) {
        window.open(url, "_blank", "noopener");
        return;
      }
      setPreview(url);
      setPreviewHtml(null);
      try {
        const res = await fetch(url, { credentials: "omit" });
        // links open in a new tab: a page of the site cannot be framed (frame-ancestors)
        const html = (await res.text()).replace(/<head>/i, '<head><base target="_blank">');
        setPreviewHtml(res.ok ? html : null);
      } catch {
        setPreviewHtml(null);
      }
      return;
    }
    setMsg({ ok: true, text: t(DONE[k] ?? "Saved") });
    setAsking(false);
    setNote("");
    await refresh();
  };
  const canEdit = site.data?.canEdit ?? true;
  const canPublish = site.data?.canPublish ?? false;
  const locked = p.review?.state === "review";
  const errors = d.doc.blocks.filter((b) => siteBlockIssue(b)?.level === "error").length;
  const status = dirty ? "unsaved" : p.status;
  const slugOk = SITE_SLUG.test(d.slug) && d.slug !== "en";
  const post = p.kind === "post";
  const isEvent = p.kind === "event";
  const publicUrl =
    site.data?.slug && p.version !== null
      ? `/s/${site.data.slug}${lang === "en" ? "/en" : ""}${
          post
            ? `/${lang === "en" ? "news" : "tin-tuc"}/${p.slug}`
            : isEvent
              ? `/${lang === "en" ? "events" : "su-kien"}/${p.slug}`
              : site.data.settings.homeId === id
                ? ""
                : `/${p.slug}`
        }`
      : null;

  return (
    <LangCtx.Provider value={lang}>
      <PagesCtx.Provider value={pages}>
        <CategoriesCtx.Provider value={cats}>
          <section className="space-y-4 pb-24">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={post ? "/website?tab=news" : isEvent ? "/website?tab=events" : "/website"}
                className="text-sm underline"
              >
                ← {post ? t("News") : isEvent ? t("Events") : t("Website")}
              </Link>
              <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">
                {d.title[lang] || d.title.vi || d.slug}
              </h1>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  status === "published"
                    ? "bg-success-weak text-success-ink"
                    : status === "draft"
                      ? "bg-surface-2 text-muted"
                      : "bg-amber-weak text-amber-ink"
                }`}
              >
                {t(
                  status === "unsaved"
                    ? "Unsaved changes"
                    : status === "published"
                      ? "Published v{n}"
                      : status === "changed"
                        ? "Changed since v{n}"
                        : "Draft",
                  { n: p.version ?? 0 },
                )}
              </span>
              <div
                className="flex rounded-full border border-border bg-surface p-0.5 text-xs"
                role="group"
                aria-label={t("Writing in")}
              >
                {(["vi", "en"] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={lang === l}
                    onClick={() => setLang(l)}
                    className={`rounded-full px-3 py-1 font-semibold uppercase ${lang === l ? "bg-brand text-white" : "text-muted"}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              {publicUrl && site.data?.settings.live ? (
                <a className="text-xs underline" href={publicUrl} target="_blank" rel="noreferrer">
                  {t("Open the live page")}
                </a>
              ) : null}
            </div>

            {p.review ? (
              <Card
                className={
                  p.review.state === "review" ? "border-brand bg-brand-weak" : "border-danger"
                }
              >
                <p className="text-sm font-semibold">
                  {p.review.state === "review"
                    ? t("Waiting for review: sent by {who}, {at}", {
                        who: p.review.by,
                        at: when(p.review.at),
                      })
                    : t("Changes asked by {who}, {at}", {
                        who: p.review.by,
                        at: when(p.review.at),
                      })}
                </p>
                {p.review.note ? (
                  <p className="mt-1 whitespace-pre-line text-sm">{p.review.note}</p>
                ) : null}
                {p.review.state === "review" ? (
                  <p className="mt-1 text-xs text-muted">
                    {p.publishBlock === null
                      ? t(
                          "Check both languages with Preview (VI / EN), the photos and the details, then publish or ask for changes.",
                        )
                      : t("The draft is locked while it waits. Withdraw it to edit.")}
                  </p>
                ) : null}
              </Card>
            ) : null}
            <div
              className={
                preview && !narrow
                  ? "grid gap-4 xl:grid-cols-2"
                  : "grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
              }
            >
              <fieldset disabled={locked || !canEdit} className="min-w-0 space-y-3">
                {d.doc.blocks.length === 0 ? (
                  <Card>
                    <p className="text-sm text-muted">
                      {t("An empty page. Add a Hero to start, then text, photos, numbers…")}
                    </p>
                  </Card>
                ) : null}
                {d.doc.blocks.map((b, i) => (
                  <div key={b.id}>
                    <BlockCard
                      b={b}
                      i={i}
                      n={d.doc.blocks.length}
                      open={open === b.id}
                      onToggle={() => setOpen(open === b.id ? null : b.id)}
                      onChange={(x) => setBlock(i, x)}
                      onMove={(dir) =>
                        setBlocks((bs) => {
                          const j = i + dir;
                          if (j < 0 || j >= bs.length) return bs;
                          const xs = [...bs];
                          [xs[i], xs[j]] = [xs[j]!, xs[i]!];
                          return xs;
                        })
                      }
                      onDuplicate={() =>
                        setBlocks((bs) => [
                          ...bs.slice(0, i + 1),
                          { ...structuredClone(b), id: newId() },
                          ...bs.slice(i + 1),
                        ])
                      }
                      onDelete={() => setBlocks((bs) => bs.filter((_, k) => k !== i))}
                    />
                    <InsertHere
                      open={adding === i + 1}
                      onOpen={() => setAdding(adding === i + 1 ? null : i + 1)}
                      full={d.doc.blocks.length >= SITE_LIMITS.blocks}
                      onPick={(k) => {
                        const nb = SITE_BLOCKS[k].make(newId()) as SiteBlock;
                        setBlocks((bs) => [...bs.slice(0, i + 1), nb, ...bs.slice(i + 1)]);
                        setAdding(null);
                        setOpen(nb.id);
                      }}
                    />
                  </div>
                ))}
                {d.doc.blocks.length === 0 ? (
                  <InsertHere
                    open={adding === 0}
                    onOpen={() => setAdding(adding === 0 ? null : 0)}
                    full={false}
                    onPick={(k) => {
                      const nb = SITE_BLOCKS[k].make(newId()) as SiteBlock;
                      setBlocks(() => [nb]);
                      setAdding(null);
                      setOpen(nb.id);
                    }}
                  />
                ) : null}
              </fieldset>
              <div className="min-w-0 space-y-3">
                {preview && !narrow ? (
                  <Card className="lg:sticky lg:top-4">
                    <div className="mb-2 flex items-center gap-2">
                      <p className="flex-1 text-sm font-semibold">{t("Preview of the draft")}</p>
                      <button
                        type="button"
                        className="text-xs underline"
                        onClick={() => step("preview")}
                      >
                        {t("Refresh")}
                      </button>
                      <a
                        className="text-xs underline"
                        href={preview}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("New tab")}
                      </a>
                      <button
                        type="button"
                        className="text-xs underline"
                        onClick={() => {
                          setPreview(null);
                          setPreviewHtml(null);
                        }}
                      >
                        {t("Close")}
                      </button>
                    </div>
                    <iframe
                      title={t("Preview of the draft")}
                      {...(previewHtml !== null ? { srcDoc: previewHtml } : { src: "about:blank" })}
                      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
                      className="h-[75vh] w-full rounded-ogc border border-border bg-white"
                    />
                  </Card>
                ) : (
                  <fieldset disabled={locked || !canEdit} className="min-w-0">
                    <Card>
                      <h3 className="text-sm font-semibold">
                        {post ? t("News post") : isEvent ? t("Event") : t("Page")}
                      </h3>
                      <div className="mt-2 space-y-2">
                        <TxtField
                          label="Headline"
                          value={d.title}
                          onChange={(v) => edit((x) => ({ ...x, title: v }))}
                        />
                        <label className="flex flex-col gap-1">
                          <span className="text-xs text-muted">{t("Address")}</span>
                          <div className="flex items-center gap-1 text-sm">
                            <span className="text-muted">
                              /{site.data?.slug ?? "…"}/
                              {post ? "tin-tuc/" : isEvent ? "su-kien/" : ""}
                            </span>
                            <input
                              className={`${INPUT} ${slugOk ? "" : "border-danger"}`}
                              value={d.slug}
                              maxLength={SITE_LIMITS.slug}
                              onChange={(e) =>
                                edit((x) => ({ ...x, slug: e.target.value.toLowerCase() }))
                              }
                            />
                          </div>
                          {!slugOk ? (
                            <span className="text-[11px] text-danger">
                              {t("Letters a–z, digits and dashes")}
                            </span>
                          ) : null}
                        </label>
                        {isEvent && d.event ? (
                          <EventCard
                            e={d.event}
                            catalog={site.data?.catalog ?? []}
                            onChange={(e) => edit((x) => ({ ...x, event: e }))}
                          />
                        ) : null}
                        {isEvent ? (
                          <>
                            <ImageField
                              label="Cover"
                              value={d.cover}
                              onChange={(v) => edit((x) => ({ ...x, cover: v }))}
                            />
                            <TxtField
                              label="Summary (in lists)"
                              value={d.excerpt}
                              long
                              rows={2}
                              max={400}
                              onChange={(v) => edit((x) => ({ ...x, excerpt: v }))}
                            />
                          </>
                        ) : null}
                        {post ? (
                          <>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs text-muted">{t("News category")}</span>
                              <select
                                className={INPUT}
                                value={d.categoryId ?? ""}
                                onChange={(e) =>
                                  edit((x) => ({ ...x, categoryId: e.target.value || null }))
                                }
                              >
                                <option value="">{t("No category")}</option>
                                {cats.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {lang === "en"
                                      ? c.name.en || c.name.vi
                                      : c.name.vi || c.name.en}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs text-muted">{t("Date shown")}</span>
                              <input
                                className={INPUT}
                                type="date"
                                value={d.postDate ?? ""}
                                onChange={(e) =>
                                  edit((x) => ({ ...x, postDate: e.target.value || null }))
                                }
                              />
                              {!d.postDate ? (
                                <span className="text-[11px] text-muted">
                                  {t("Empty: the day it is first published")}
                                </span>
                              ) : null}
                            </label>
                            <ImageField
                              label="Cover"
                              value={d.cover}
                              onChange={(v) => edit((x) => ({ ...x, cover: v }))}
                            />
                            <TxtField
                              label="Summary (in lists)"
                              value={d.excerpt}
                              long
                              rows={3}
                              max={400}
                              onChange={(v) => edit((x) => ({ ...x, excerpt: v }))}
                            />
                            <label className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={d.pinned}
                                onChange={(e) => edit((x) => ({ ...x, pinned: e.target.checked }))}
                              />
                              {t("Pinned at the top of the news")}
                            </label>
                          </>
                        ) : null}
                        <TxtField
                          label="Description for Google and sharing"
                          value={d.description}
                          long
                          rows={3}
                          max={300}
                          onChange={(v) => edit((x) => ({ ...x, description: v }))}
                        />
                        <ImageField
                          label="Image when shared (Zalo, Facebook)"
                          value={d.shareImage}
                          onChange={(v) => edit((x) => ({ ...x, shareImage: v }))}
                        />
                      </div>
                    </Card>
                  </fieldset>
                )}
                {!preview ? (
                  <Card>
                    <h3 className="text-sm font-semibold">{t("Versions")}</h3>
                    {p.versions.length ? (
                      <ul className="mt-2 space-y-1 text-xs">
                        {p.versions.map((v) => (
                          <li key={v.version} className="flex items-center gap-2">
                            <span className="font-semibold">v{v.version}</span>
                            <span className="flex-1 text-muted">
                              {v.by} · {v.at.slice(0, 10)}
                            </span>
                            <button
                              type="button"
                              className="underline disabled:opacity-40"
                              disabled={locked || !canEdit}
                              onClick={async () => {
                                if (dirty && !window.confirm(t("Discard unsaved changes?"))) return;
                                const r = await platformApi.sitePageStep(s, id, "restore", {
                                  version: v.version,
                                });
                                if (r.ok) {
                                  setDirty(false);
                                  await refresh();
                                  setMsg({
                                    ok: true,
                                    text: t(
                                      "Version {n} is back in the draft. Send it for review to show it.",
                                      {
                                        n: v.version,
                                      },
                                    ),
                                  });
                                }
                              }}
                            >
                              {t("Restore")}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-xs text-muted">{t("Not published yet.")}</p>
                    )}
                    {p.version !== null && canPublish ? (
                      <button
                        type="button"
                        className="mt-2 text-xs text-danger underline"
                        onClick={() => {
                          if (window.confirm(t("Hide this page from visitors now?")))
                            void step("unpublish");
                        }}
                      >
                        {t("Hide from visitors")}
                      </button>
                    ) : null}
                    {p.reviews.length ? (
                      <>
                        <h3 className="mt-4 text-sm font-semibold">{t("Review history")}</h3>
                        <ul className="mt-2 space-y-2 text-xs">
                          {p.reviews.map((x, k) => (
                            <li key={k}>
                              <span className="font-semibold">
                                {t(REVIEW_LABEL[x.action])}
                                {x.version ? ` v${x.version}` : ""}
                              </span>
                              <span className="text-muted">
                                {" "}
                                · {x.by} · {when(x.at)}
                              </span>
                              {x.note ? <p className="whitespace-pre-line">{x.note}</p> : null}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                  </Card>
                ) : null}
              </div>
            </div>

            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 py-2 backdrop-blur">
              {asking ? (
                <div className="mx-auto mb-2 flex max-w-6xl flex-wrap items-end gap-2">
                  <label className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-xs text-muted">
                      {t("What to change (the writer sees this)")}
                    </span>
                    <textarea
                      className={INPUT}
                      rows={2}
                      maxLength={600}
                      autoFocus
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <Button
                    disabled={busy || !note.trim()}
                    onClick={() => step("request-changes", { note: note.trim() })}
                  >
                    {t("Send back to the writer")}
                  </Button>
                </div>
              ) : null}
              <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
                <span
                  className={`min-w-0 flex-1 truncate text-sm ${msg ? (msg.ok ? "text-success-ink" : "text-danger") : "text-muted"}`}
                >
                  {msg?.text ??
                    (errors
                      ? t("{n} blocks need fixing before publishing", { n: errors })
                      : dirty
                        ? t("Unsaved changes")
                        : t("All saved"))}
                </span>
                {msg && !msg.ok && msg.text === t(REASON.conflict!) ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDirty(false);
                      void q.refetch();
                    }}
                  >
                    {t("Reload")}
                  </Button>
                ) : null}
                <Button variant="ghost" disabled={busy || !slugOk} onClick={() => step("preview")}>
                  {t("Preview")}
                </Button>
                {!locked && canEdit ? (
                  <>
                    <Button variant="ghost" disabled={busy || !dirty || !slugOk} onClick={save}>
                      {t("Save")}
                    </Button>
                    <Button
                      disabled={busy || !!errors || !slugOk || (!dirty && p.status === "published")}
                      onClick={() => step("submit")}
                    >
                      {t("Send for review")}
                    </Button>
                  </>
                ) : null}
                {locked && canEdit ? (
                  <Button variant="ghost" disabled={busy} onClick={() => step("withdraw")}>
                    {t("Withdraw to edit")}
                  </Button>
                ) : null}
                {locked && p.publishBlock === null ? (
                  <>
                    <Button variant="ghost" disabled={busy} onClick={() => setAsking(!asking)}>
                      {t("Ask for changes")}
                    </Button>
                    <Button disabled={busy || !!errors} onClick={() => step("approve")}>
                      {t("Approve and publish")}
                    </Button>
                  </>
                ) : null}
                {locked && p.publishBlock === "own_submission" ? (
                  <span className="text-xs text-muted">
                    {t("You sent it for review: another person publishes it.")}
                  </span>
                ) : null}
                <button type="button" className="sr-only" onClick={() => nav("/website")}>
                  {t("Website")}
                </button>
              </div>
            </div>
          </section>
        </CategoriesCtx.Provider>
      </PagesCtx.Provider>
    </LangCtx.Provider>
  );
}

const REVIEW_LABEL: Record<SiteReviewAction, string> = {
  submitted: "Sent for review",
  withdrawn: "Withdrawn",
  approved: "Published version",
  changes: "Changes asked",
  unpublished: "Hidden from visitors",
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "short",
  });

function InsertHere({
  open,
  onOpen,
  onPick,
  full,
}: {
  open: boolean;
  onOpen: () => void;
  onPick: (k: SiteBlock["kind"]) => void;
  full: boolean;
}) {
  const { t } = useI18n();
  if (full) return null;
  return (
    <div className="py-1">
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        className="w-full rounded-ogc border border-dashed border-border py-1 text-xs text-muted hover:bg-surface-2"
      >
        + {t("Add a block")}
      </button>
      {open ? (
        <div className="mt-2 space-y-2 rounded-ogc border border-border bg-surface p-3 shadow-sm">
          {GROUPS.map(([g, label]) => (
            <div key={g}>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                {t(label)}
              </p>
              <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {SITE_BLOCK_KINDS.filter((k) => SITE_BLOCKS[k].group === g).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => onPick(k)}
                    className="flex items-start gap-2 rounded-ogc border border-border p-2 text-left hover:border-brand hover:bg-brand-weak"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-sm font-bold">
                      {SITE_BLOCKS[k].icon}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{t(SITE_BLOCKS[k].label)}</span>
                      <span className="block text-[11px] leading-tight text-muted">
                        {t(SITE_BLOCKS[k].hint)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const lineOf = (b: SiteBlock, lang: SiteLang): string => {
  const pick = (x: { vi: string; en: string } | undefined) =>
    x ? (lang === "en" ? x.en || x.vi : x.vi || x.en) : "";
  const o = b as unknown as Record<string, unknown>;
  for (const k of ["title", "text", "caption"]) {
    const v = o[k] as { vi: string; en: string } | undefined;
    if (v && typeof v === "object" && "vi" in v && pick(v)) return pick(v).slice(0, 80);
  }
  if (b.kind === "button") return pick(b.button.label);
  if (b.kind === "video") return b.url;
  return "";
};

function BlockCard({
  b,
  i,
  n,
  open,
  onToggle,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
}: {
  b: SiteBlock;
  i: number;
  n: number;
  open: boolean;
  onToggle: () => void;
  onChange: (b: SiteBlock) => void;
  onMove: (d: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const spec = SITE_BLOCKS[b.kind];
  const issue = siteBlockIssue(b);
  const lang = useContext(LangCtx);
  return (
    <Card className={issue?.level === "error" ? "border-danger" : ""}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-weak text-sm font-bold text-brand">
            {spec.icon}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold">{t(spec.label)}</span>
            <span className="block truncate text-xs text-muted">
              {lineOf(b, lang) || t(spec.hint)}
            </span>
          </span>
        </button>
        {issue ? (
          <span
            className={`hidden rounded-full px-2 py-0.5 text-[11px] sm:inline ${issue.level === "error" ? "bg-danger-weak text-danger" : "bg-amber-weak text-amber-ink"}`}
          >
            {t(issue.text)}
          </span>
        ) : null}
        <div className="flex shrink-0 items-center gap-1 text-sm">
          <button
            type="button"
            className="ogc-iconbtn"
            aria-label={t("Move up")}
            disabled={!i}
            onClick={() => onMove(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="ogc-iconbtn"
            aria-label={t("Move down")}
            disabled={i === n - 1}
            onClick={() => onMove(1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="ogc-iconbtn"
            aria-label={t("Duplicate")}
            onClick={onDuplicate}
          >
            ⧉
          </button>
          <button
            type="button"
            className="ogc-iconbtn text-danger"
            aria-label={t("Delete")}
            onClick={() => window.confirm(t("Delete this block?")) && onDelete()}
          >
            ✕
          </button>
        </div>
      </div>
      {issue ? (
        <p
          className={`mt-1 text-[11px] sm:hidden ${issue.level === "error" ? "text-danger" : "text-amber-ink"}`}
        >
          {t(issue.text)}
        </p>
      ) : null}
      {open ? (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          <Fields b={b} onChange={onChange} />
          {b.kind !== "hero" ? (
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1">
                {t("Background")}
                <select
                  className="rounded border border-border bg-surface px-1 py-0.5"
                  value={b.bg ?? "white"}
                  onChange={(e) => onChange({ ...b, bg: e.target.value as SiteBlock["bg"] })}
                >
                  {(["white", "light", "dark", "brand"] as const).map((x) => (
                    <option key={x} value={x}>
                      {t(
                        { white: "White", light: "Light", dark: "Dark", brand: "Brand colour" }[x],
                      )}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                {t("Show on")}
                <select
                  className="rounded border border-border bg-surface px-1 py-0.5"
                  value={b.hide ?? ""}
                  onChange={(e) => {
                    const next = { ...b } as SiteBlock;
                    if (e.target.value) next.hide = e.target.value as "mobile" | "desktop";
                    else delete next.hide;
                    onChange(next);
                  }}
                >
                  <option value="">{t("Every screen")}</option>
                  <option value="mobile">{t("Wide screens only")}</option>
                  <option value="desktop">{t("Phones only")}</option>
                </select>
              </label>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function Fields({ b, onChange }: { b: SiteBlock; onChange: (b: SiteBlock) => void }) {
  const { t } = useI18n();
  const set = (k: string, v: unknown) => onChange({ ...b, [k]: v } as SiteBlock);
  const Align = ({ value }: { value: "left" | "center" }) => (
    <label className="flex items-center gap-2 text-xs">
      {t("Align")}
      <select
        className="rounded border border-border bg-surface px-1 py-0.5"
        value={value}
        onChange={(e) => set("align", e.target.value)}
      >
        <option value="left">{t("Left side")}</option>
        <option value="center">{t("Centre")}</option>
      </select>
    </label>
  );
  switch (b.kind) {
    case "heading":
      return (
        <div className="space-y-2">
          <TxtField label="Heading" value={b.text} onChange={(v) => set("text", v)} />
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-xs">
              {t("Size")}
              <select
                className="rounded border border-border bg-surface px-1 py-0.5"
                value={b.level}
                onChange={(e) => set("level", Number(e.target.value))}
              >
                <option value={2}>{t("Large")}</option>
                <option value={3}>{t("Small")}</option>
              </select>
            </label>
            <Align value={b.align} />
          </div>
        </div>
      );
    case "text":
      return (
        <div className="space-y-2">
          <RichTextBlock b={b} onChange={onChange} />
          <Align value={b.align} />
        </div>
      );
    case "callout":
      return (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs">
            {t("Kind")}
            <select
              className="rounded border border-border bg-surface px-1 py-0.5"
              value={b.tone}
              onChange={(e) => set("tone", e.target.value)}
            >
              <option value="info">{t("Information")}</option>
              <option value="tip">{t("Tip")}</option>
              <option value="warning">{t("Important")}</option>
            </select>
          </label>
          <TxtField label="Headline" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField label="Text" value={b.text} long max={4000} onChange={(v) => set("text", v)} />
        </div>
      );
    case "divider":
      return <p className="text-xs text-muted">{t("A line between sections.")}</p>;
    case "image":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <ImageField value={b.image} onChange={(v) => set("image", v)} />
          <div className="space-y-2">
            <TxtField label="Caption" value={b.caption} onChange={(v) => set("caption", v)} />
            <TxtField
              label="Description for screen readers"
              value={b.alt}
              onChange={(v) => set("alt", v)}
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={b.wide}
                onChange={(e) => set("wide", e.target.checked)}
              />
              {t("Full width")}
            </label>
          </div>
        </div>
      );
    case "video":
      return (
        <div className="space-y-2">
          <PlainField
            label="YouTube link"
            value={b.url}
            max={300}
            placeholder="https://www.youtube.com/watch?v=…"
            onChange={(v) => set("url", v)}
          />
          <TxtField label="Caption" value={b.caption} onChange={(v) => set("caption", v)} />
          <LayoutPick
            label="Show as"
            value={b.layout ?? "single"}
            options={[
              ["single", "One video"],
              ["slider", "Slider, 3 side by side"],
            ]}
            onChange={(v) => set("layout", v as "single" | "slider")}
          />
          {b.layout === "slider" ? (
            <div className="rounded-ogc border border-dashed border-border p-2">
              <p className="text-[11px] text-muted">
                {t(
                  "3 videos side by side on a computer, 1 on a phone, arrows when there are more. The player opens when a visitor presses play.",
                )}
              </p>
              <ItemList
                items={b.more ?? []}
                max={SITE_LIMITS.videosMore}
                make={() => ({ url: "", caption: txt() })}
                onChange={(v) => set("more", v)}
                addLabel="Add a video"
                render={(x, setX) => (
                  <>
                    <PlainField
                      label="YouTube link"
                      value={x.url}
                      max={300}
                      placeholder="https://www.youtube.com/watch?v=…"
                      onChange={(v) => setX({ ...x, url: v })}
                    />
                    <TxtField
                      label="Caption"
                      value={x.caption}
                      onChange={(v) => setX({ ...x, caption: v })}
                    />
                  </>
                )}
              />
            </div>
          ) : null}
        </div>
      );
    case "hero":
      return (
        <div className="space-y-2">
          <TxtField label="Headline" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField
            label="Subtitle"
            value={b.subtitle}
            long
            rows={2}
            max={400}
            onChange={(v) => set("subtitle", v)}
          />
          <ImageField label="Background photo" value={b.image} onChange={(v) => set("image", v)} />
          <ItemList
            items={b.buttons}
            max={2}
            make={() => ({ label: txt(), href: "" })}
            onChange={(v) => set("buttons", v)}
            addLabel="Add a button"
            render={(x, setX) => (
              <>
                <TxtField
                  label="Button label"
                  value={x.label}
                  onChange={(v) => setX({ ...x, label: v })}
                />
                <LinkField value={x.href} onChange={(v) => setX({ ...x, href: v })} />
              </>
            )}
          />
          <Align value={b.align} />
          <div className="rounded-ogc border border-dashed border-border p-2">
            <p className="text-xs font-semibold">{t("More slides")}</p>
            <p className="text-[11px] text-muted">
              {t(
                "With more slides the banner changes every 6 seconds (it stops under the pointer, and for visitors who turn off motion). The buttons stay the same.",
              )}
            </p>
            <ItemList
              items={b.slides ?? []}
              max={SITE_LIMITS.heroSlides}
              make={() => ({ image: null, title: txt(), subtitle: txt() })}
              onChange={(v) => set("slides", v)}
              addLabel="Add a slide"
              render={(x, setX) => (
                <>
                  <ImageField
                    label="Photo"
                    value={x.image}
                    onChange={(v) => setX({ ...x, image: v })}
                  />
                  <div className="space-y-2">
                    <TxtField
                      label="Headline"
                      value={x.title}
                      onChange={(v) => setX({ ...x, title: v })}
                    />
                    <TxtField
                      label="Subtitle"
                      value={x.subtitle}
                      long
                      rows={2}
                      max={400}
                      onChange={(v) => setX({ ...x, subtitle: v })}
                    />
                  </div>
                </>
              )}
            />
          </div>
        </div>
      );
    case "image_text":
      return (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <ImageField value={b.image} onChange={(v) => set("image", v)} />
            <label className="flex items-center gap-2 text-xs">
              {t("Photo on the")}
              <select
                className="rounded border border-border bg-surface px-1 py-0.5"
                value={b.side}
                onChange={(e) => set("side", e.target.value)}
              >
                <option value="left">{t("Left side")}</option>
                <option value="right">{t("Right")}</option>
              </select>
            </label>
          </div>
          <TxtField label="Headline" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField
            label="Text"
            value={b.text}
            long
            rows={5}
            max={4000}
            onChange={(v) => set("text", v)}
            hint={SITE_BLOCKS.text.hint}
          />
          {b.button ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <TxtField
                label="Button label"
                value={b.button.label}
                onChange={(v) => set("button", { ...b.button!, label: v })}
              />
              <LinkField
                value={b.button.href}
                onChange={(v) => set("button", { ...b.button!, href: v })}
              />
              <button
                type="button"
                className="text-left text-xs text-danger underline"
                onClick={() => set("button", null)}
              >
                {t("Remove the button")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="text-xs underline"
              onClick={() => set("button", { label: txt(), href: "" })}
            >
              + {t("Add a button")}
            </button>
          )}
        </div>
      );
    case "columns":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={4}
            make={() => ({ title: txt(), text: txt() })}
            onChange={(v) => set("items", v)}
            addLabel="Add a column"
            render={(x, setX) => (
              <>
                <TxtField
                  label="Headline"
                  value={x.title}
                  onChange={(v) => setX({ ...x, title: v })}
                />
                <TxtField
                  label="Text"
                  value={x.text}
                  long
                  rows={3}
                  max={4000}
                  onChange={(v) => setX({ ...x, text: v })}
                />
              </>
            )}
          />
        </div>
      );
    case "cards":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={12}
            make={() => ({ image: null, title: txt(), text: txt(), href: "" })}
            onChange={(v) => set("items", v)}
            addLabel="Add a card"
            render={(x, setX) => (
              <>
                <ImageField value={x.image} onChange={(v) => setX({ ...x, image: v })} />
                <div className="space-y-2">
                  <TxtField
                    label="Headline"
                    value={x.title}
                    onChange={(v) => setX({ ...x, title: v })}
                  />
                  <TxtField
                    label="Text"
                    value={x.text}
                    long
                    rows={2}
                    max={600}
                    onChange={(v) => setX({ ...x, text: v })}
                  />
                  <LinkField value={x.href} onChange={(v) => setX({ ...x, href: v })} />
                </div>
              </>
            )}
          />
        </div>
      );
    case "stats":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={6}
            make={() => ({ value: "", label: txt(), icon: null as SiteStatIcon | null })}
            onChange={(v) => set("items", v)}
            addLabel="Add a number"
            render={(x, setX) => (
              <>
                <PlainField
                  label="Number"
                  value={x.value}
                  max={20}
                  placeholder="25+"
                  onChange={(v) => setX({ ...x, value: v })}
                />
                <div className="space-y-2">
                  <TxtField
                    label="Label"
                    value={x.label}
                    onChange={(v) => setX({ ...x, label: v })}
                  />
                  <label className="flex items-center gap-2 text-xs">
                    {t("Icon")}
                    <select
                      className="rounded border border-border bg-surface px-1 py-0.5"
                      value={x.icon ?? ""}
                      onChange={(e) =>
                        setX({ ...x, icon: (e.target.value || null) as SiteStatIcon | null })
                      }
                    >
                      <option value="">{t("No icon")}</option>
                      {SITE_STAT_ICONS.map((k) => (
                        <option key={k} value={k}>
                          {t(STAT_ICON_LABEL[k])}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            )}
          />
        </div>
      );
    case "gallery":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={24}
            make={() => ({ image: null, caption: txt() })}
            onChange={(v) => set("items", v)}
            addLabel="Add a photo"
            render={(x, setX) => (
              <>
                <ImageField value={x.image} onChange={(v) => setX({ ...x, image: v })} />
                <TxtField
                  label="Caption"
                  value={x.caption}
                  onChange={(v) => setX({ ...x, caption: v })}
                />
              </>
            )}
          />
          <LayoutPick
            label="Show as"
            value={b.layout ?? "grid"}
            options={[
              ["grid", "Grid"],
              ["coverflow", "Coverflow (one photo in front, from 3 photos)"],
            ]}
            onChange={(v) => set("layout", v as "grid" | "coverflow")}
          />
        </div>
      );
    case "testimonial":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={8}
            make={() => ({ quote: txt(), name: "", role: txt() })}
            onChange={(v) => set("items", v)}
            addLabel="Add a quote"
            render={(x, setX) => (
              <>
                <TxtField
                  label="Quote"
                  value={x.quote}
                  long
                  rows={3}
                  max={800}
                  onChange={(v) => setX({ ...x, quote: v })}
                />
                <div className="space-y-2">
                  <PlainField
                    label="Name"
                    value={x.name}
                    max={80}
                    onChange={(v) => setX({ ...x, name: v })}
                  />
                  <TxtField
                    label="Who they are"
                    value={x.role}
                    onChange={(v) => setX({ ...x, role: v })}
                  />
                </div>
              </>
            )}
          />
          <p className="text-[11px] text-muted">
            {t("Only quotes the person agreed to show, in their words.")}
          </p>
        </div>
      );
    case "logos":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={24}
            make={() => ({ image: null, name: "", href: "" })}
            onChange={(v) => set("items", v)}
            addLabel="Add a logo"
            render={(x, setX) => (
              <>
                <ImageField
                  label="Logo"
                  value={x.image}
                  onChange={(v) => setX({ ...x, image: v })}
                />
                <div className="space-y-2">
                  <PlainField
                    label="Name"
                    value={x.name}
                    max={80}
                    onChange={(v) => setX({ ...x, name: v })}
                  />
                  <LinkField value={x.href} onChange={(v) => setX({ ...x, href: v })} />
                </div>
              </>
            )}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={!!b.scroll}
              onChange={(e) => set("scroll", e.target.checked)}
            />
            {t("Run along in a band (from 4 logos; it stops under the pointer)")}
          </label>
        </div>
      );
    case "faq":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <ItemList
            items={b.items}
            max={30}
            make={() => ({ q: txt(), a: txt() })}
            onChange={(v) => set("items", v)}
            addLabel="Add a question"
            render={(x, setX) => (
              <>
                <TxtField
                  label="Question"
                  value={x.q}
                  max={300}
                  onChange={(v) => setX({ ...x, q: v })}
                />
                <TxtField
                  label="Answer"
                  value={x.a}
                  long
                  rows={3}
                  max={4000}
                  onChange={(v) => setX({ ...x, a: v })}
                />
              </>
            )}
          />
        </div>
      );
    case "cta_band":
      return (
        <div className="space-y-2">
          <TxtField label="Headline" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField
            label="Text"
            value={b.text}
            long
            rows={2}
            max={400}
            onChange={(v) => set("text", v)}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <TxtField
              label="Button label"
              value={b.button?.label ?? txt()}
              onChange={(v) => set("button", { href: "", ...b.button, label: v })}
            />
            <LinkField
              value={b.button?.href ?? ""}
              onChange={(v) => set("button", { label: txt(), ...b.button, href: v })}
            />
          </div>
        </div>
      );
    case "button":
      return (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <TxtField
              label="Button label"
              value={b.button.label}
              onChange={(v) => set("button", { ...b.button, label: v })}
            />
            <LinkField
              value={b.button.href}
              onChange={(v) => set("button", { ...b.button, href: v })}
            />
          </div>
          <div className="flex gap-4">
            <label className="flex items-center gap-2 text-xs">
              {t("Style")}
              <select
                className="rounded border border-border bg-surface px-1 py-0.5"
                value={b.style}
                onChange={(e) => set("style", e.target.value)}
              >
                <option value="primary">{t("Filled")}</option>
                <option value="secondary">{t("Outline")}</option>
              </select>
            </label>
            <Align value={b.align} />
          </div>
        </div>
      );
    case "contact":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField
            label="Address"
            value={b.address}
            max={300}
            onChange={(v) => set("address", v)}
          />
          <PlainField label="Phone" value={b.phone} max={40} onChange={(v) => set("phone", v)} />
          <PlainField
            label="E-mail"
            value={b.email}
            max={120}
            type="email"
            onChange={(v) => set("email", v)}
          />
          <PlainField label="Zalo" value={b.zalo} max={40} onChange={(v) => set("zalo", v)} />
          <TxtField
            label="Opening hours"
            value={b.hours}
            max={200}
            onChange={(v) => set("hours", v)}
          />
        </div>
      );
    case "map":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <TxtField
            label="Address"
            value={b.address}
            max={300}
            onChange={(v) => set("address", v)}
          />
          <PlainField
            label="Google Maps link"
            value={b.url}
            max={600}
            placeholder="https://maps.app.goo.gl/…"
            onChange={(v) => set("url", v)}
          />
        </div>
      );
    case "news":
      return <NewsFields b={b} set={set} />;
    case "form":
      return <FormFields b={b} set={set} />;
    case "events":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <label className="flex items-center gap-2 text-xs">
            {t("At most")}
            <input
              className="w-16 rounded border border-border bg-surface px-1 py-0.5"
              type="number"
              min={1}
              max={12}
              value={b.max}
              onChange={(e) => set("max", Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
            />
          </label>
          <p className="text-[11px] text-muted">
            {t("Published events that have not ended, soonest first.")}
          </p>
        </div>
      );
    case "courses":
      return (
        <div className="space-y-2">
          <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
          <label className="flex items-center gap-2 text-xs">
            {t("At most")}
            <input
              className="w-16 rounded border border-border bg-surface px-1 py-0.5"
              type="number"
              min={1}
              max={12}
              value={b.max}
              onChange={(e) => set("max", Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
            />
            {t("courses")}
          </label>
          <p className="text-[11px] text-muted">
            {t(
              "The courses shown on the public showcase (Course Studio › Showcase), kept up to date by OGC.",
            )}
          </p>
        </div>
      );
  }
}

function NewsFields({
  b,
  set,
}: {
  b: Extract<SiteBlock, { kind: "news" }>;
  set: (k: string, v: unknown) => void;
}) {
  const { t } = useI18n();
  const cats = useContext(CategoriesCtx);
  const lang = useContext(LangCtx);
  return (
    <div className="space-y-2">
      <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-2">
          {t("News category")}
          <select
            className="rounded border border-border bg-surface px-1 py-0.5"
            value={b.category ?? ""}
            onChange={(e) => set("category", e.target.value || null)}
          >
            <option value="">{t("All")}</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {lang === "en" ? c.name.en || c.name.vi : c.name.vi || c.name.en}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          {t("At most")}
          <input
            className="w-16 rounded border border-border bg-surface px-1 py-0.5"
            type="number"
            min={1}
            max={12}
            value={b.max}
            onChange={(e) => set("max", Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
          />
        </label>
        <label className="flex items-center gap-2">
          {t("Style")}
          <select
            className="rounded border border-border bg-surface px-1 py-0.5"
            value={b.style}
            onChange={(e) => set("style", e.target.value)}
          >
            <option value="cards">{t("Cards")}</option>
            <option value="list">{t("List")}</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={b.more} onChange={(e) => set("more", e.target.checked)} />
          {t("Link to all news")}
        </label>
      </div>
      <p className="text-[11px] text-muted">
        {t("Published posts, pinned first, then the newest.")}
      </p>
    </div>
  );
}

/** a datetime-local value (Việt Nam time) ↔ ISO */
const toLocal = (iso: string | null) =>
  iso ? new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 16) : "";
const fromLocal = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : null);

function EventCard({
  e,
  catalog,
  onChange,
}: {
  e: SiteEventFields;
  catalog: { code: string; name: string }[];
  onChange: (e: SiteEventFields) => void;
}) {
  const { t } = useI18n();
  const bad = Date.parse(e.endsAt) < Date.parse(e.startsAt);
  return (
    <div className="space-y-2 rounded-ogc border border-border p-2">
      <div className="grid gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Starts (Việt Nam time)")}</span>
          <input
            className={INPUT}
            type="datetime-local"
            value={toLocal(e.startsAt)}
            onChange={(x) => onChange({ ...e, startsAt: fromLocal(x.target.value) ?? e.startsAt })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Ends")}</span>
          <input
            className={`${INPUT} ${bad ? "border-danger" : ""}`}
            type="datetime-local"
            value={toLocal(e.endsAt)}
            onChange={(x) => onChange({ ...e, endsAt: fromLocal(x.target.value) ?? e.endsAt })}
          />
        </label>
      </div>
      <TxtField
        label="Venue"
        value={e.venue}
        max={300}
        onChange={(venue) => onChange({ ...e, venue })}
      />
      <div className="grid gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t("Places (empty: no limit)")}</span>
          <input
            className={INPUT}
            type="number"
            min={1}
            value={e.capacity ?? ""}
            onChange={(x) =>
              onChange({
                ...e,
                capacity: x.target.value ? Math.max(1, Math.round(Number(x.target.value))) : null,
              })
            }
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">
            {t("Registration closes (empty: at the start)")}
          </span>
          <input
            className={INPUT}
            type="datetime-local"
            value={toLocal(e.closesAt)}
            onChange={(x) => onChange({ ...e, closesAt: fromLocal(x.target.value) })}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={e.open}
          onChange={(x) => onChange({ ...e, open: x.target.checked })}
        />
        {t("Registration open")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={e.askGrade}
          onChange={(x) => onChange({ ...e, askGrade: x.target.checked })}
        />
        {t("Ask the student's grade")}
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">{t("Also add to the admissions pipeline as")}</span>
        <select
          className={INPUT}
          value={e.leadCourse ?? ""}
          onChange={(x) => onChange({ ...e, leadCourse: x.target.value || null })}
        >
          <option value="">{t("Not added to the pipeline")}</option>
          {catalog.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </label>
      {bad ? <p className="text-[11px] text-danger">{t("It ends before it starts.")}</p> : null}
    </div>
  );
}

function FormFields({
  b,
  set,
}: {
  b: Extract<SiteBlock, { kind: "form" }>;
  set: (k: string, v: unknown) => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const site = useQuery({ queryKey: ["site"], queryFn: () => platformApi.site(s) });
  const catalog = site.data?.catalog ?? [];
  return (
    <div className="space-y-2">
      <TxtField label="Section title" value={b.title} onChange={(v) => set("title", v)} />
      <TxtField
        label="Text above the form"
        value={b.text}
        long
        rows={2}
        max={600}
        onChange={(v) => set("text", v)}
      />
      <p className="text-xs font-semibold">
        {t("Interests (each goes to a catalog course of the pipeline)")}
      </p>
      <ItemList
        items={b.interests}
        max={12}
        make={() => ({ label: txt(), course: catalog[0]?.code ?? "" })}
        onChange={(v) => set("interests", v)}
        addLabel="Add an interest"
        render={(x, setX) => (
          <>
            <TxtField
              label="Shown as"
              value={x.label}
              max={80}
              onChange={(v) => setX({ ...x, label: v })}
            />
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">{t("Catalog course")}</span>
              <select
                className={INPUT}
                value={x.course}
                onChange={(e) => setX({ ...x, course: e.target.value })}
              >
                <option value="">{t("— choose —")}</option>
                {catalog.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      />
      {!catalog.length ? (
        <p className="text-[11px] text-danger">
          {t("The catalog has no course yet: add one on the Brand page (Catalog) first.")}
        </p>
      ) : null}
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={b.askGrade}
          onChange={(e) => set("askGrade", e.target.checked)}
        />
        {t("Ask the student's grade")}
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <TxtField
          label="Button label"
          value={b.button}
          max={40}
          onChange={(v) => set("button", v)}
        />
        <TxtField
          label="Thank-you message"
          value={b.thanks}
          max={300}
          onChange={(v) => set("thanks", v)}
        />
      </div>
      <p className="text-[11px] text-muted">
        {t(
          "Parents leave the student's name, a phone (with consent) and a message; it arrives in Admissions › Pipeline as a website lead. The phone is deleted after 12 months unless the student enrols.",
        )}
      </p>
    </div>
  );
}
