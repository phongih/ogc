/*
 * SP-5a (owner 30/12): Student Profile › Portfolio, after ManageBac's portfolio (help centre, no
 * code): a timeline of notes, reflections, links, photos, files and videos, newest first, by
 * month; each item with one of three privacy levels. Files go to the school's Shared Drive in
 * 4 MiB chunks (a bar per file); photos and videos show through short signed links.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  PORTFOLIO_FILES,
  PORTFOLIO_MAX_FILES,
  type PortfolioItem,
  type PortfolioKind,
  type PortfolioPrivacy,
  type PortfolioSettings,
  type PortfolioView,
} from "@ogc/contracts";
import { Button, Card, EmptyState, ErrorState, Spinner } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { ApiError, platformApi } from "../client";

const INPUT = "rounded-ogc border border-border bg-surface px-2 py-1 text-sm";
const vnToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const KIND: Record<PortfolioKind, [string, string]> = {
  note: ["Note", "📝"],
  reflection: ["Reflection", "💭"],
  link: ["Website", "🔗"],
  photo: ["Photos", "🖼️"],
  file: ["Files", "📄"],
  video: ["Video", "🎬"],
};
const PRIVACY: Record<PortfolioPrivacy, [string, string]> = {
  all: ["Student, parents & teachers", "bg-success-weak text-success-ink"],
  family: ["Parents & teachers", "bg-brand-weak text-brand-ink"],
  school: ["Teachers only", "bg-surface-2 text-muted"],
};
const mb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

/** a short link to one file, kept about as long as it lives */
function useLink(fileId: string) {
  const s = useSignedIn();
  return useQuery({
    queryKey: ["portfolio-link", fileId],
    queryFn: () => platformApi.portfolioLink(s, fileId),
    staleTime: 20 * 60_000,
  });
}
function Photo({ id, name }: { id: string; name: string }) {
  const q = useLink(id);
  if (!q.data) return <div className="aspect-square animate-pulse rounded-ogc bg-surface-2" />;
  return (
    <a href={q.data} target="_blank" rel="noreferrer">
      <img
        src={q.data}
        alt={name}
        loading="lazy"
        className="aspect-square w-full rounded-ogc object-cover"
      />
    </a>
  );
}
function Video({ id }: { id: string }) {
  const q = useLink(id);
  if (!q.data) return <div className="aspect-video animate-pulse rounded-ogc bg-surface-2" />;
  return <video src={q.data} controls preload="metadata" className="w-full rounded-ogc bg-black" />;
}
function FileRow({ id, name, size }: { id: string; name: string; size: number }) {
  const { t } = useI18n();
  const s = useSignedIn();
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 rounded-ogc border border-border px-3 py-2 text-left text-sm hover:bg-surface-2"
      onClick={async () => {
        const url = await platformApi.portfolioLink(s, id);
        if (url) window.open(url, "_blank", "noopener");
      }}
    >
      <span aria-hidden>📄</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="text-xs text-muted">{mb(size)}</span>
      <span className="text-xs text-brand-ink">{t("Open")}</span>
    </button>
  );
}

export function StudentPortfolioTab({ learnerId }: { learnerId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const [filter, setFilter] = useState<"all" | "starred" | PortfolioKind>("all");
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const q = useQuery({
    queryKey: ["portfolio", learnerId],
    queryFn: () => platformApi.portfolio(s, learnerId),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState title={t("The school has not opened the portfolio here.")} />;
  if (q.isError || !q.data)
    return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const v = q.data;
  const list = v.items.filter(
    (x) => filter === "all" || (filter === "starred" ? x.starred : x.kind === filter),
  );
  const months = new Map<string, PortfolioItem[]>();
  for (const x of list) {
    const m = x.onDate.slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), x]);
  }
  const counts = (k: PortfolioKind) => v.items.filter((x) => x.kind === k).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
        {(Object.keys(KIND) as PortfolioKind[]).map((k) => (
          <Card key={k}>
            <p className="text-xs text-muted">
              {KIND[k][1]} {t(KIND[k][0])}
            </p>
            <p className="mt-1 text-2xl font-semibold">{counts(k)}</p>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-2 font-semibold">{t("Timeline")}</h3>
          {(["all", "starred", ...Object.keys(KIND)] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k as typeof filter)}
              className={`rounded-full border px-3 py-1 text-xs ${
                filter === k
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted hover:bg-surface-2"
              }`}
            >
              {k === "all"
                ? t("All")
                : k === "starred"
                  ? `★ ${t("Starred")}`
                  : t(KIND[k as PortfolioKind][0])}
            </button>
          ))}
          <span className="ml-auto flex gap-2">
            {v.viewer === "school" ? (
              <Button variant="ghost" onClick={() => setSettings(!settings)}>
                {t("Access")}
              </Button>
            ) : null}
            {v.canAdd && !adding ? (
              <Button onClick={() => setAdding(true)}>{t("+ Add evidence of learning")}</Button>
            ) : null}
          </span>
        </div>
        {settings ? <AccessSettings /> : null}
        {adding ? <AddForm v={v} learnerId={learnerId} onClose={() => setAdding(false)} /> : null}
        {!v.items.length && !adding ? (
          <div className="mt-3">
            <EmptyState title={t("The portfolio is empty.")} />
          </div>
        ) : null}
        <div className="mt-3 space-y-5">
          {[...months.entries()].map(([m, items]) => (
            <section key={m}>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                {new Date(`${m}-15T05:00:00Z`).toLocaleDateString(locale, {
                  month: "long",
                  year: "numeric",
                })}
              </h4>
              <ul className="space-y-3">
                {items.map((x) => (
                  <ItemCard key={x.id} x={x} v={v} learnerId={learnerId} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Card>
      <p className="text-xs text-muted">
        {t(
          "Each item says who sees it. Files are kept on the school's Google Shared Drive, never in OGC's database; a removed item's files go to the Drive's trash.",
        )}
      </p>
    </div>
  );
}

function ItemCard({ x, v, learnerId }: { x: PortfolioItem; v: PortfolioView; learnerId: string }) {
  const { t, locale } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const act = async (body: object) => {
    const r = await platformApi.portfolioAct(s, x.id, body);
    if (r.ok) await qc.invalidateQueries({ queryKey: ["portfolio", learnerId] });
    return r;
  };
  const uploading = x.files.some((f) => f.state !== "ready");
  const long = (x.body?.length ?? 0) > 400;
  const photos = x.files.filter((f) => f.state === "ready" && f.mime.startsWith("image/"));
  const videos = x.files.filter((f) => f.state === "ready" && f.mime.startsWith("video/"));
  const docs = x.files.filter(
    (f) => f.state === "ready" && !f.mime.startsWith("image/") && !f.mime.startsWith("video/"),
  );
  return (
    <li className="rounded-ogc border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden>{KIND[x.kind][1]}</span>
        <span className="font-semibold">{x.title}</span>
        {x.className ? (
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px]">{x.className}</span>
        ) : null}
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${PRIVACY[x.privacy][1]}`}>
          {t(PRIVACY[x.privacy][0])}
        </span>
        {uploading ? (
          <span className="rounded-full bg-amber-weak px-2 py-0.5 text-[11px] text-amber-ink">
            {t("Uploading…")}
          </span>
        ) : null}
        <span className="ml-auto text-xs text-muted">
          {new Date(`${x.onDate}T05:00:00Z`).toLocaleDateString(locale, {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </span>
        {v.viewer !== "guardian" && (v.viewer === "school" || v.canAdd) ? (
          <button
            type="button"
            aria-label={t(x.starred ? "Unstar" : "Star")}
            className={x.starred ? "text-amber-ink" : "text-muted"}
            onClick={() => void act({ action: x.starred ? "unstar" : "star" })}
          >
            {x.starred ? "★" : "☆"}
          </button>
        ) : x.starred ? (
          <span className="text-amber-ink">★</span>
        ) : null}
      </div>
      {editing ? (
        <EditForm x={x} v={v} onDone={() => setEditing(false)} act={act} />
      ) : (
        <>
          {x.body ? (
            <p className="mt-2 whitespace-pre-line break-words text-sm">
              {open || !long ? x.body : `${x.body.slice(0, 400).trimEnd()}… `}
              {long ? (
                <button
                  type="button"
                  className="text-brand-ink hover:underline"
                  onClick={() => setOpen(!open)}
                >
                  {t(open ? "Less" : "More")}
                </button>
              ) : null}
            </p>
          ) : null}
          {x.url ? (
            <a
              href={x.url}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-2 block truncate text-sm text-brand-ink underline"
            >
              {x.url}
            </a>
          ) : null}
          {photos.length ? (
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {photos.map((f) => (
                <Photo key={f.id} id={f.id} name={f.name} />
              ))}
            </div>
          ) : null}
          {videos.map((f) => (
            <div key={f.id} className="mt-2 max-w-xl">
              <Video id={f.id} />
            </div>
          ))}
          {docs.length ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {docs.map((f) => (
                <FileRow key={f.id} id={f.id} name={f.name} size={f.size} />
              ))}
            </div>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
            <span>{x.author}</span>
            {x.canEdit ? (
              <>
                <button type="button" className="underline" onClick={() => setEditing(true)}>
                  {t("Edit")}
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    if (window.confirm(t("Remove this item from the portfolio?")))
                      void act({ action: "hide" });
                  }}
                >
                  {t("Remove")}
                </button>
              </>
            ) : null}
          </div>
        </>
      )}
    </li>
  );
}

function EditForm({
  x,
  v,
  onDone,
  act,
}: {
  x: PortfolioItem;
  v: PortfolioView;
  onDone: () => void;
  act: (b: object) => Promise<{ ok: boolean }>;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(x.title);
  const [body, setBody] = useState(x.body ?? "");
  const [onDate, setOnDate] = useState(x.onDate);
  const [privacy, setPrivacy] = useState<PortfolioPrivacy>(x.privacy);
  const [classId, setClassId] = useState(x.classId ?? "");
  return (
    <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
      <input
        className={`${INPUT} sm:col-span-2`}
        aria-label={t("Item title")}
        maxLength={200}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        className={`${INPUT} sm:col-span-2`}
        rows={3}
        aria-label={t("Description")}
        maxLength={8000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <Fields
        v={v}
        onDate={onDate}
        setOnDate={setOnDate}
        privacy={privacy}
        setPrivacy={setPrivacy}
        classId={classId}
        setClassId={setClassId}
      />
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!title.trim()}
          onClick={async () => {
            const r = await act({
              action: "edit",
              title: title.trim(),
              ...(body.trim() ? { body: body.trim() } : {}),
              onDate,
              privacy,
              classId: classId || null,
            });
            if (r.ok) onDone();
          }}
        >
          {t("Save")}
        </Button>
      </div>
    </div>
  );
}

function Fields({
  v,
  onDate,
  setOnDate,
  privacy,
  setPrivacy,
  classId,
  setClassId,
}: {
  v: PortfolioView;
  onDate: string;
  setOnDate: (s: string) => void;
  privacy: PortfolioPrivacy;
  setPrivacy: (p: PortfolioPrivacy) => void;
  classId: string;
  setClassId: (s: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="flex items-center gap-2">
        <span className="w-28 text-muted">{t("Date")}</span>
        <input
          className={`${INPUT} flex-1`}
          type="date"
          max={vnToday()}
          value={onDate}
          onChange={(e) => setOnDate(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-2">
        <span className="w-28 text-muted">{t("Who sees it")}</span>
        <select
          className={`${INPUT} flex-1`}
          value={privacy}
          onChange={(e) => setPrivacy(e.target.value as PortfolioPrivacy)}
        >
          {v.privacies.map((p) => (
            <option key={p} value={p}>
              {t(PRIVACY[p][0])}
            </option>
          ))}
        </select>
      </label>
      {v.classes.length ? (
        <label className="flex items-center gap-2 sm:col-span-2">
          <span className="w-28 text-muted">{t("Class")}</span>
          <select
            className={`${INPUT} flex-1`}
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
          >
            <option value="">—</option>
            {v.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </>
  );
}

type Progress = { name: string; size: number; sent: number; error: string | null };

function AddForm({
  v,
  learnerId,
  onClose,
}: {
  v: PortfolioView;
  learnerId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [kind, setKind] = useState<PortfolioKind>("note");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [onDate, setOnDate] = useState(vnToday());
  const [privacy, setPrivacy] = useState<PortfolioPrivacy>(v.defaultPrivacy);
  const [classId, setClassId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const rule =
    kind === "photo" || kind === "file" || kind === "video" ? PORTFOLIO_FILES[kind] : null;
  const kinds = (Object.keys(KIND) as PortfolioKind[]).filter(
    (k) => v.storage || !(k === "photo" || k === "file" || k === "video"),
  );
  const bad = files.find((f) => rule && (!rule.mimes.includes(f.type) || f.size > rule.maxBytes));
  const ready =
    !!title.trim() &&
    !busy &&
    (kind !== "link" || /^https:\/\/\S+$/.test(url.trim())) &&
    (!rule || (files.length > 0 && files.length <= PORTFOLIO_MAX_FILES && !bad));
  const send = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await platformApi.portfolioAdd(s, learnerId, {
        kind,
        title: title.trim(),
        ...(body.trim() ? { body: body.trim() } : {}),
        ...(kind === "link" ? { url: url.trim() } : {}),
        onDate,
        privacy,
        ...(classId ? { classId } : {}),
        ...(rule
          ? { files: files.map((f) => ({ name: f.name, mime: f.type, size: f.size })) }
          : {}),
      });
      if (!r.ok) {
        setMsg(t("Could not save: {r}", { r: t(r.reason) }));
        return;
      }
      const prog: Progress[] = r.uploads.map((u) => ({
        name: u.name,
        size: u.size,
        sent: 0,
        error: null,
      }));
      setProgress(prog);
      for (let i = 0; i < r.uploads.length; i++) {
        const u = r.uploads[i]!;
        const f = files[i]!;
        let off = 0;
        let tries = 0;
        while (off < f.size) {
          const a = await platformApi
            .portfolioChunk(s, u.id, off, f.slice(off, off + r.chunk))
            .catch(() => null);
          if (a && a.ok) {
            off = a.done ? f.size : a.received;
            tries = 0;
          } else if (a && !a.ok && a.reason === "offset" && typeof a.received === "number") {
            off = a.received;
          } else if (tries++ < 3) {
            await new Promise((ok) => setTimeout(ok, 2000 * tries));
            continue;
          } else {
            prog[i] = { ...prog[i]!, error: t("Upload stopped") };
            setProgress([...prog]);
            break;
          }
          prog[i] = { ...prog[i]!, sent: off };
          setProgress([...prog]);
        }
      }
      await qc.invalidateQueries({ queryKey: ["portfolio", learnerId] });
      if (prog.every((p) => !p.error)) onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-ogc border border-border p-3">
      <div className="flex flex-wrap gap-2">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => {
              setKind(k);
              setFiles([]);
            }}
            className={`rounded-full border px-3 py-1 text-sm ${
              kind === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted hover:bg-surface-2"
            }`}
          >
            {KIND[k][1]} {t(KIND[k][0])}
          </button>
        ))}
      </div>
      {!v.storage ? (
        <p className="mt-2 text-xs text-muted">
          {t("Photos, files and videos need the school's Shared Drive, not set up yet.")}
        </p>
      ) : null}
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <input
          className={`${INPUT} sm:col-span-2`}
          aria-label={t("Item title")}
          placeholder={t("Item title")}
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        {kind === "link" ? (
          <input
            className={`${INPUT} sm:col-span-2`}
            aria-label={t("Address (https://…)")}
            placeholder="https://"
            maxLength={1000}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        ) : null}
        <textarea
          className={`${INPUT} sm:col-span-2`}
          rows={kind === "reflection" ? 6 : 3}
          aria-label={t("Description")}
          placeholder={t(kind === "reflection" ? "What did you learn? What next?" : "Description")}
          maxLength={8000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        {rule ? (
          <label className="sm:col-span-2">
            <span className="text-muted">
              {t("Up to {n} files, {mb} each", {
                n: PORTFOLIO_MAX_FILES,
                mb: mb(rule.maxBytes),
              })}
            </span>
            <input
              className="mt-1 block w-full text-sm"
              type="file"
              multiple
              accept={rule.mimes.join(",")}
              aria-label={t("Files")}
              onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, PORTFOLIO_MAX_FILES))}
            />
            {bad ? (
              <span className="text-xs text-danger">
                {t("{f}: this kind of file or size is not allowed", { f: bad.name })}
              </span>
            ) : null}
          </label>
        ) : null}
        <Fields
          v={v}
          onDate={onDate}
          setOnDate={setOnDate}
          privacy={privacy}
          setPrivacy={setPrivacy}
          classId={classId}
          setClassId={setClassId}
        />
      </div>
      {progress.length ? (
        <ul className="mt-3 space-y-1 text-xs">
          {progress.map((p, i) => (
            <li key={i}>
              <div className="flex justify-between">
                <span className="truncate">{p.name}</span>
                <span className={p.error ? "text-danger" : "text-muted"}>
                  {p.error ?? `${Math.floor((p.sent / p.size) * 100)}%`}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: `${(p.sent / p.size) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {msg ? <p className="mt-2 text-sm text-danger">{msg}</p> : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button disabled={!ready} onClick={() => void send()}>
          {busy ? t("Uploading…") : t("Add to the portfolio")}
        </Button>
      </div>
    </div>
  );
}

function AccessSettings() {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["portfolio-settings"],
    queryFn: () => platformApi.portfolioSettings(s),
  });
  if (q.isLoading) return <Spinner label="Loading" />;
  if (!q.data) return null;
  const st: PortfolioSettings = q.data;
  const save = async (p: PortfolioSettings["programmes"][number], change: object) => {
    await platformApi.savePortfolioSettings(s, {
      programmeId: p.id,
      studentAccess: p.studentAccess,
      parentAccess: p.parentAccess,
      defaultPrivacy: p.defaultPrivacy,
      ...change,
    });
    await qc.invalidateQueries({ queryKey: ["portfolio-settings"] });
    await qc.invalidateQueries({ queryKey: ["portfolio"] });
  };
  return (
    <div className="mt-3 overflow-x-auto rounded-ogc border border-border p-3">
      <h4 className="font-semibold">{t("Access by programme")}</h4>
      <table className="mt-2 w-full text-sm">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-1">{t("Programme")}</th>
            <th>{t("Students")}</th>
            <th>{t("Parents")}</th>
            <th>{t("New items are seen by")}</th>
          </tr>
        </thead>
        <tbody>
          {st.programmes.map((p) => (
            <tr key={p.id} className="border-t border-border">
              <td className="py-1">{p.name}</td>
              <td>
                <select
                  className={INPUT}
                  disabled={!st.canEdit}
                  value={p.studentAccess}
                  onChange={(e) => void save(p, { studentAccess: e.target.value })}
                >
                  <option value="full">{t("Add and edit their own")}</option>
                  <option value="read">{t("Read only")}</option>
                  <option value="none">{t("No access")}</option>
                </select>
              </td>
              <td>
                <select
                  className={INPUT}
                  disabled={!st.canEdit}
                  value={p.parentAccess}
                  onChange={(e) => void save(p, { parentAccess: e.target.value })}
                >
                  <option value="read">{t("Read only")}</option>
                  <option value="none">{t("No access")}</option>
                </select>
              </td>
              <td>
                <select
                  className={INPUT}
                  disabled={!st.canEdit}
                  value={p.defaultPrivacy}
                  onChange={(e) => void save(p, { defaultPrivacy: e.target.value })}
                >
                  {(Object.keys(PRIVACY) as PortfolioPrivacy[]).map((k) => (
                    <option key={k} value={k}>
                      {t(PRIVACY[k][0])}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
