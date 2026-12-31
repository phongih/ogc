/*
 * WS-9: the Import from WordPress tab of the website — check a WordPress site, bring its news in as
 * drafts (the page runs the import step by step while it is open; it can stop and carry on later),
 * then the 301 table from the old addresses, with files for the old server.
 * WS-9b: choose the categories (one OGC category per topic, whatever the language), the pictures
 * (to the Shared Drive: covers only by default), and undo (delete the drafts never published).
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SiteView, SiteWpCheck, SiteWpView } from "@ogc/contracts";
import { Button, Card, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { INPUT } from "./websiteFields";

const REASON: Record<string, string> = {
  bad_url: "This is not a web address.",
  https_only: "The site must use https.",
  private_address: "This address is not on the public internet.",
  credentials: "Leave the user name and password out of the address.",
  port: "Use the site's normal address (no port).",
  unreachable: "The site could not be reached.",
  not_wordpress: "No WordPress REST API was found at this address.",
  rest_disabled: "The site's WordPress REST API is turned off or blocked.",
  http_404: "Not found on the old site",
  http_403: "Refused by the old site",
  too_large: "Larger than 5 MB in every size",
  drive: "Could not be saved to the Shared Drive",
  no_drive: "The Shared Drive is not set up on this server.",
  no_categories: "Choose at least one category.",
  not_an_image: "Not a JPEG, PNG or WebP picture",
  library_full: "The picture library is full (300)",
  timeout: "Took too long",
  plain_text: "Kept as plain text",
  skipped: "Left out",
  too_many_categories: "More than 30 categories",
};

/** WS-9b: the OGC category a WordPress category goes to, by default — its name without the
 *  language mark ("News (ko)", "Tin tức - VI", "EN | News" → "News", "Tin tức", "News") */
export function categoryTarget(name: string): string {
  return name
    .replace(/\s*[([]\s*(vi|vn|en|ko|kr|kor|ja|zh)\s*[)\]]\s*$/i, "")
    .replace(/\s*[-–|/]\s*(vi|vn|en|ko|kr)\s*$/i, "")
    .replace(/^\s*(vi|vn|en|ko|kr)\s*[-–|/:]\s*/i, "")
    .trim()
    .slice(0, 60);
}
const OTHER_LANG =
  /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u3040-\u30ff\u4e00-\u9fff]|[([]\s*(ko|kr|kor|ja|zh)\s*[)\]]\s*$|[-–|/]\s*(ko|kr)\s*$/i;
const NO_CATEGORY = /^(uncategori[sz]ed|chưa phân loại|미분류)$/i;

type Pick = { on: boolean; target: string };

export function WordPressTab({ v }: { v: SiteView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["site-wp"], queryFn: () => platformApi.siteWp(s) });
  const [url, setUrl] = useState("");
  const [lang, setLang] = useState<"vi" | "en">("vi");
  const [images, setImages] = useState<"none" | "covers" | "all">("covers");
  const [checked, setChecked] = useState<SiteWpCheck | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [undoAsk, setUndoAsk] = useState(false);
  const [undone, setUndone] = useState<string | null>(null);
  const stop = useRef(false);
  const view = q.data;
  const job = view?.job ?? null;

  const run = async () => {
    stop.current = false;
    setRunning(true);
    try {
      for (let k = 0; k < 2000 && !stop.current; k++) {
        const r = await platformApi.siteWpStep(s);
        if (!r.ok) {
          setMsg(t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }));
          break;
        }
        qc.setQueryData(["site-wp"], r);
        if (r.job?.status !== "running") break;
      }
    } catch {
      setMsg(t("The import stopped. Press Continue to carry on."));
    } finally {
      setRunning(false);
      await qc.invalidateQueries({ queryKey: ["site"] });
    }
  };
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !view)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;

  const check = async () => {
    setBusy(true);
    setMsg(null);
    setUndone(null);
    setChecked(null);
    const r = await platformApi.siteWpCheck(s, url);
    setBusy(false);
    if (!r.ok) return setMsg(t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }));
    setChecked(r);
    setPicks(
      Object.fromEntries(
        r.categories.map((c) => [
          c.id,
          {
            on: c.count > 0 && !OTHER_LANG.test(c.name) && !NO_CATEGORY.test(c.name.trim()),
            target: categoryTarget(c.name) || c.name.slice(0, 60),
          },
        ]),
      ),
    );
    if (!r.drive) setImages("none");
  };
  const chosen = checked
    ? checked.categories.filter((c) => picks[c.id]?.on && picks[c.id]!.target.trim())
    : [];
  const merged = new Set(chosen.map((c) => picks[c.id]!.target.trim().toLowerCase())).size;
  const start = async () => {
    if (!checked || !chosen.length) return;
    setBusy(true);
    const r = await platformApi.siteWpStart(s, {
      url: checked.source,
      lang,
      images,
      categories: chosen.map((c) => ({ id: c.id, target: picks[c.id]!.target.trim() })),
    });
    setBusy(false);
    if (!r.ok) return setMsg(t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }));
    qc.setQueryData(["site-wp"], r);
    setChecked(null);
    void run();
  };
  const undo = async () => {
    setBusy(true);
    const r = await platformApi.siteWpUndo(s);
    setBusy(false);
    setUndoAsk(false);
    if (!r.ok) return setMsg(t(REASON[r.reason] ?? "Could not save: {r}", { r: r.reason }));
    qc.setQueryData(["site-wp"], r);
    setUndone(
      t("{a} draft posts and {b} empty categories were deleted.", {
        a: r.posts,
        b: r.categories,
      }),
    );
    await qc.invalidateQueries({ queryKey: ["site"] });
  };
  const set = (id: number, p: Partial<Pick>) =>
    setPicks((x) => ({ ...x, [id]: { ...x[id]!, ...p } }));
  const done = job ? job.imported + job.skipped : 0;
  const pct = job && job.total ? Math.min(100, Math.round((done / job.total) * 100)) : 0;

  return (
    <div className="space-y-4">
      <Card>
        <h3 className="font-semibold">{t("Import news from WordPress")}</h3>
        <p className="text-xs text-muted">
          {t(
            "OGC reads the site's public WordPress REST API (/wp-json): the posts of the categories you choose. Posts come in as drafts; their text becomes the website's own text blocks (no HTML is kept), the pictures go to the school's Shared Drive (not the database). Nothing changes on the old site.",
          )}
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Address of the WordPress site")}</span>
            <input
              className={INPUT}
              placeholder="https://truong.edu.vn"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <div className="flex items-end">
            <Button
              variant="ghost"
              disabled={busy || running || url.trim().length < 4}
              onClick={check}
            >
              {t("Check")}
            </Button>
          </div>
        </div>
        {msg ? <p className="mt-2 text-sm text-danger">{msg}</p> : null}
        {undone ? <p className="mt-2 text-sm text-success-ink">{undone}</p> : null}
        {checked ? (
          <div className="mt-3 space-y-3 rounded-ogc border border-brand bg-brand-weak p-3 text-sm">
            <p className="font-semibold">
              {checked.name || checked.source} · {t("{n} posts", { n: checked.posts })} ·{" "}
              {t("{n} categories", { n: checked.categories.filter((c) => c.count > 0).length })}
            </p>
            <div>
              <p className="text-xs font-semibold">{t("Categories to import")}</p>
              <p className="text-xs text-muted">
                {t(
                  "Give the same OGC category to the same topic in each language: they become one category.",
                )}
              </p>
              <div className="mt-1 max-h-80 overflow-auto rounded-ogc border border-border bg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-surface-2">
                    <tr>
                      <th className="w-8 px-2 py-1" />
                      <th className="px-2 py-1">{t("WordPress category")}</th>
                      <th className="px-2 py-1">{t("OGC category")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checked.categories.map((c) => {
                      const p = picks[c.id] ?? { on: false, target: "" };
                      return (
                        <tr key={c.id} className="border-t border-border align-middle">
                          <td className="px-2 py-1">
                            <input
                              type="checkbox"
                              aria-label={c.name}
                              checked={p.on}
                              disabled={!c.count}
                              onChange={(e) => set(c.id, { on: e.target.checked })}
                            />
                          </td>
                          <td className="px-2 py-1">
                            <span className={p.on ? "" : "text-muted"}>{c.name}</span>{" "}
                            <span className="text-muted">({c.count})</span>
                          </td>
                          <td className="px-2 py-1">
                            <input
                              className={`${INPUT} py-1 text-xs`}
                              aria-label={t("OGC category for {name}", { name: c.name })}
                              value={p.target}
                              maxLength={60}
                              disabled={!p.on}
                              list="wp-targets"
                              onChange={(e) => set(c.id, { target: e.target.value })}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <datalist id="wp-targets">
                  {[
                    ...new Set([
                      ...(v.categories ?? []).map((c) => c.name.vi || c.name.en),
                      ...chosen.map((c) => picks[c.id]!.target.trim()),
                    ]),
                  ]
                    .filter(Boolean)
                    .map((x) => (
                      <option key={x} value={x} />
                    ))}
                </datalist>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">
                  {t("Posts without /vi/ or /en/ in the address are in")}
                </span>
                <select
                  className={INPUT}
                  value={lang}
                  onChange={(e) => setLang(e.target.value as "vi" | "en")}
                >
                  <option value="vi">{t("Vietnamese")}</option>
                  <option value="en">{t("English")}</option>
                </select>
                <span className="text-xs text-muted">
                  {t("/vi/ → Vietnamese, /en/ → English; /kr/ and other languages are left out.")}
                </span>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-muted">{t("Pictures of the posts")}</span>
                <select
                  className={INPUT}
                  value={images}
                  onChange={(e) => setImages(e.target.value as "none" | "covers" | "all")}
                >
                  {checked.drive ? (
                    <>
                      <option value="covers">{t("Cover pictures only (Shared Drive)")}</option>
                      <option value="all">
                        {t("Covers and pictures in the text (Shared Drive)")}
                      </option>
                    </>
                  ) : null}
                  <option value="none">{t("No pictures")}</option>
                </select>
                {!checked.drive ? (
                  <span className="text-xs text-amber-ink">
                    {t("The Shared Drive is not set up on this server: pictures are left out.")}
                  </span>
                ) : null}
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={busy || !chosen.length} onClick={start}>
                {t("Import the posts of {n} categories as drafts", { n: chosen.length })}
              </Button>
              {chosen.length ? (
                <span className="text-xs text-muted">
                  {t("→ {n} OGC categories · about {p} posts", {
                    n: merged,
                    p: chosen.reduce((a, c) => a + c.count, 0),
                  })}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </Card>

      {job ? (
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex-1 font-semibold">
              {job.status === "done" ? t("Import finished") : t("Importing…")}{" "}
              <span className="font-normal text-muted">· {job.source}</span>
            </h3>
            {job.status === "running" ? (
              running ? (
                <Button variant="ghost" onClick={() => (stop.current = true)}>
                  {t("Stop")}
                </Button>
              ) : (
                <Button onClick={() => void run()}>{t("Continue")}</Button>
              )
            ) : null}
          </div>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full bg-brand transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {t("{a} of {b} posts · {c} pictures", {
              a: job.imported,
              b: job.total,
              c: job.images,
            })}
            {job.skipped ? ` · ${t("{n} in other languages left out", { n: job.skipped })}` : ""} ·{" "}
            {job.startedBy}
          </p>
          {job.status === "done" ? (
            <p className="mt-2 text-sm">
              {t("The posts are drafts in News: check them, then send them for review.")}{" "}
              <Link to="/website?tab=news" className="underline">
                {t("News")}
              </Link>
            </p>
          ) : null}
          {job.warnings.length ? (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-amber-ink">
                {t("{n} things to look at", { n: job.warnings.length })}
              </summary>
              <ul className="mt-1 space-y-0.5">
                {job.warnings.map((w, i) => (
                  <li key={i} className="break-all">
                    <span className="text-muted">{t(REASON[w.reason] ?? w.reason)}:</span> {w.what}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {!running ? (
            <div className="mt-3 border-t border-border pt-2">
              {undoAsk ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    {t(
                      "Delete every imported post that was never published, and the categories left empty? Published posts stay.",
                    )}
                  </span>
                  <Button disabled={busy} onClick={undo} className="!bg-danger !text-white">
                    {t("Delete the drafts")}
                  </Button>
                  <Button variant="ghost" onClick={() => setUndoAsk(false)}>
                    {t("Cancel")}
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" onClick={() => setUndoAsk(true)}>
                  {t("Delete the imported drafts")}
                </Button>
              )}
            </div>
          ) : null}
        </Card>
      ) : null}

      {view.redirects.length ? <Redirects view={view} live={v.settings.live} /> : null}
    </div>
  );
}

function Redirects({ view, live }: { view: SiteWpView; live: boolean }) {
  const { t } = useI18n();
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://app.ogc.eduos.vn";
  const rows = view.redirects;
  const ready = rows.filter((r) => r.to);
  const file = (name: string, body: string, type = "text/plain") => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: `${type};charset=utf-8` }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const enc = (p: string) => encodeURI(p);
  const apache = () =>
    file(
      "ogc-redirects.htaccess",
      [
        "# OGC: 301 from the old WordPress addresses (put before the WordPress rules)",
        "RewriteEngine On",
        ...ready.flatMap((r) => {
          const to = `${origin}${r.to}`;
          const [p, q] = r.from.split("?");
          return q
            ? [
                `RewriteCond %{QUERY_STRING} ^${q.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}$`,
                `RewriteRule ^${p === "/" ? "" : enc(p!.slice(1))}$ ${to}? [R=301,L]`,
              ]
            : [`Redirect 301 ${enc(p!)} ${to}`];
        }),
      ].join("\n") + "\n",
    );
  const nginx = () =>
    file(
      "ogc-redirects.nginx.conf",
      [
        "# OGC: 301 from the old WordPress addresses (inside the old site's server { } block)",
        ...ready.map((r) => {
          const to = `${origin}${r.to}`;
          const [p, q] = r.from.split("?");
          return q
            ? `# ${r.from} → ${to}  (an address with ?${q.split("=")[0]}=: add it to the "location = /" block with if ($arg_${q.split("=")[0]} = ${q.split("=")[1]}) { return 301 ${to}; })`
            : `location = ${p} { return 301 ${to}; }`;
        }),
      ].join("\n") + "\n",
    );
  const csv = () =>
    file(
      "ogc-redirects.csv",
      "\uFEFF" +
        [
          ["from", "to", "title"],
          ...rows.map((r) => [r.from, r.to ? `${origin}${r.to}` : "", r.title]),
        ]
          .map((l) => l.map((x) => `"${x.replace(/"/g, '""')}"`).join(","))
          .join("\n"),
      "text/csv",
    );
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 font-semibold">{t("Redirects (301) from the old addresses")}</h3>
        <Button variant="ghost" disabled={!ready.length} onClick={apache}>
          Apache (.htaccess)
        </Button>
        <Button variant="ghost" disabled={!ready.length} onClick={nginx}>
          nginx
        </Button>
        <Button variant="ghost" onClick={csv}>
          CSV
        </Button>
      </div>
      <p className="text-xs text-muted">
        {t(
          "Each old address moves to its new one with a 301, so search engines keep the ranking. The website does it by itself for addresses under its own name; while the school's domain still points to the old server, put one of these files there. A post's redirect starts when it is published.",
        )}
        {!live ? ` ${t("The website is not open to visitors yet.")}` : ""}
      </p>
      <p className="mt-1 text-xs">{t("{a} of {b} ready", { a: ready.length, b: rows.length })}</p>
      <div className="mt-2 max-h-96 overflow-auto rounded-ogc border border-border">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-surface-2">
            <tr>
              <th className="px-2 py-1">{t("Old address")}</th>
              <th className="px-2 py-1">{t("New address")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.from} className="border-t border-border align-top">
                <td className="break-all px-2 py-1 font-mono">{r.from}</td>
                <td className="px-2 py-1">
                  {r.to ? (
                    <a className="break-all underline" href={r.to} target="_blank" rel="noreferrer">
                      {r.to}
                    </a>
                  ) : (
                    <span className="text-amber-ink">{t("waiting: the post is a draft")}</span>
                  )}
                  <div className="text-muted">
                    {r.kind === "category" ? `${t("News category")}: ` : ""}
                    {r.title}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
