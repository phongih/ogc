/*
 * WS-1 (owner 31/12): Website — the school's public website. Pages (status, the home page, new,
 * copy, delete), the menu and footer, and the site's settings (name, colours, contact, social,
 * SEO, English, live). Staff with brand:manage (the marketing roles).
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SITE_LIMITS,
  SITE_RESERVED,
  SITE_SLUG,
  txt,
  type SiteLang,
  type SiteRegistrationStatus,
  type SiteSettings,
  type SiteView,
} from "@ogc/contracts";
import { Button, Card, ErrorState, PageHeader, SCROLL_ROW, Spinner, StatTile } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import {
  ImageField,
  INPUT,
  ItemList,
  LangCtx,
  LinkField,
  PagesCtx,
  PlainField,
  TxtField,
} from "./websiteFields";
import { CtaBarFields, MenuItemFields, newMenuItem } from "./websiteMenu";
import { TemplatesTab } from "./websiteTemplates";
import { DomainsCard } from "./websiteDomain";
import { WordPressTab } from "./websiteWp";

const slugify = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SITE_LIMITS.slug)
    .replace(/-+$/g, "");

export function WebsitePage() {
  const { t } = useI18n();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["site"], queryFn: () => platformApi.site(s) });
  const [sp, setSp] = useSearchParams();
  const tab =
    (["pages", "news", "events", "templates", "wordpress", "menu", "settings"] as const).find(
      (k) => k === sp.get("tab"),
    ) ?? "pages";
  const setTab = (k: string) => setSp(k === "pages" ? {} : { tab: k }, { replace: true });
  const v = q.data;
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const live = v.settings.live && v.slug;
  const published = v.pages.filter((p) => p.kind === "page" && p.status !== "draft").length;
  const changed = v.pages.filter((p) => p.status === "changed").length;
  const now = new Date().toISOString();
  const coming = v.pages.filter(
    (p) =>
      p.kind === "event" && p.status !== "draft" && (p.event?.startsAt ?? "") >= now.slice(0, 10),
  );
  return (
    <section className="space-y-4">
      <PageHeader
        title={t("Website")}
        subtitle={t(
          "The school's public website: pages made of blocks, in Vietnamese and English.",
        )}
      />
      {!v.slug ? (
        <Card>
          <p className="text-sm">
            {t(
              "Set the school's public address on the Brand page first (for example anh-ngu-london): the website lives at app.ogc.eduos.vn/s/<address>.",
            )}{" "}
            <Link to="/brand" className="underline">
              {t("Brand")}
            </Link>
          </p>
        </Card>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={t("Website")}
          value={live ? t("Open to visitors") : t("Not live")}
          hint={v.domain ?? (v.slug ? `/s/${v.slug}` : t("no public address"))}
          icon="building"
          tone={live ? "green" : "orange"}
        />
        <StatTile
          label={t("Pages")}
          value={v.pages.filter((p) => p.kind === "page").length}
          hint={[
            t("{n} published", { n: published }),
            changed ? t("{n} changed", { n: changed }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          icon="book"
          tone="blue"
        />
        <StatTile
          label={t("Coming events")}
          value={coming.length}
          hint={t("{n} registered", {
            n: coming.reduce((a, p) => a + (p.event?.registered ?? 0), 0),
          })}
          icon="clock"
          tone="purple"
        />
        <StatTile
          label={t("News")}
          value={v.pages.filter((p) => p.kind === "post" && p.status !== "draft").length}
          hint={t("{n} drafts", {
            n: v.pages.filter((p) => p.kind === "post" && p.status === "draft").length,
          })}
          icon="chart"
          tone="pink"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className={SCROLL_ROW} role="tablist">
          {(
            [
              ["pages", "Pages"],
              ["news", "News"],
              ["events", "Events"],
              ["templates", "Templates and style"],
              ["wordpress", "Import from WordPress"],
              ["menu", "Menu and footer"],
              ["settings", "Settings"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`shrink-0 rounded-full border px-4 py-1.5 text-sm ${
                tab === k
                  ? "border-brand bg-brand text-white"
                  : "border-border bg-surface text-muted"
              }`}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {live ? (
          <a
            className="text-sm underline"
            href={v.domain ? `https://${v.domain}` : `/s/${v.slug}`}
            target="_blank"
            rel="noreferrer"
          >
            {t("Open the website")} ↗
          </a>
        ) : null}
      </div>
      <ReviewQueue v={v} />
      {tab === "pages" ? (
        <Pages v={v} />
      ) : tab === "news" ? (
        <News v={v} />
      ) : tab === "events" ? (
        <Events v={v} />
      ) : tab === "templates" ? (
        <TemplatesTab v={v} />
      ) : tab === "wordpress" ? (
        <WordPressTab v={v} />
      ) : (
        <>
          <SettingsForm key={tab} v={v} part={tab} />
          {tab === "settings" ? <DomainsCard v={v} /> : null}
        </>
      )}
    </section>
  );
}

function Pages({
  v,
  kind = "page",
  onPick,
  picked,
}: {
  v: SiteView;
  kind?: "page" | "post" | "event";
  onPick?: (id: string) => void;
  picked?: string | null;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [adding, setAdding] = useState<null | { copyOf?: string }>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const create = async () => {
    const r = await platformApi.sitePageCreate(s, {
      slug,
      title: txt(title.trim()),
      kind,
      ...(adding?.copyOf ? { copyOf: adding.copyOf } : {}),
    });
    if (!r.ok)
      return setMsg(
        r.reason === "slug_taken"
          ? t("Another page has this address.")
          : t("Could not save: {r}", { r: r.reason }),
      );
    await qc.invalidateQueries({ queryKey: ["site"] });
    nav(`/website/pages/${r.id}`);
  };
  const setHome = async (id: string) => {
    const r = await platformApi.siteSave(s, { ...v.settings, homeId: id });
    if (r.ok) await qc.invalidateQueries({ queryKey: ["site"] });
  };
  const remove = async (id: string) => {
    if (!window.confirm(t("Delete this page and its versions?"))) return;
    const r = await platformApi.sitePageDelete(s, id);
    if (!r.ok)
      setMsg(
        r.reason === "home_page"
          ? t("Choose another home page first.")
          : t("Could not save: {r}", { r: r.reason }),
      );
    else await qc.invalidateQueries({ queryKey: ["site"] });
  };
  const slugOk = SITE_SLUG.test(slug) && !SITE_RESERVED.includes(slug);
  const [cat, setCat] = useState<string>("all");
  const [waiting, setWaiting] = useState(false);
  // WS-9b: an imported site can bring a thousand posts — show them 60 at a time
  const [more, setMore] = useState(60);
  const inReview = v.pages.filter((p) => p.kind === kind && p.review?.state === "review").length;
  const list = v.pages
    .filter(
      (p) =>
        p.kind === kind &&
        (cat === "all" || (cat === "" ? !p.categoryId : p.categoryId === cat)) &&
        (!waiting || p.review?.state === "review"),
    )
    .sort((a, b) =>
      kind === "event"
        ? (b.event?.startsAt ?? "").localeCompare(a.event?.startsAt ?? "")
        : kind === "post"
          ? Number(b.pinned) - Number(a.pinned) ||
            (b.postDate ?? "9999").localeCompare(a.postDate ?? "9999") ||
            b.updatedAt.localeCompare(a.updatedAt)
          : 0,
    );
  const catName = (id: string | null) => {
    const c = v.categories.find((x) => x.id === id);
    return c ? c.name.vi || c.name.en : null;
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">
          {kind === "post" ? t("Posts") : kind === "event" ? t("Events") : t("Pages")}
        </h2>
        <span className="flex-1" />
        {inReview || waiting ? (
          <button
            type="button"
            aria-pressed={waiting}
            onClick={() => setWaiting(!waiting)}
            className={`rounded-full border px-3 py-1 text-xs ${
              waiting
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted"
            }`}
          >
            {t("Waiting for review ({n})", { n: inReview })}
          </button>
        ) : null}
        {!adding ? (
          <Button
            onClick={() => {
              setAdding({});
              setTitle("");
              setSlug("");
              setTouched(false);
            }}
          >
            + {kind === "post" ? t("New post") : kind === "event" ? t("New event") : t("New page")}
          </Button>
        ) : null}
      </div>
      {kind === "post" && v.categories.length ? (
        <div className={SCROLL_ROW}>
          {[
            ["all", t("All")],
            ...v.categories.map((c) => [c.id, c.name.vi || c.name.en]),
            ["", t("No category")],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={cat === k}
              onClick={() => setCat(k!)}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
                cat === k
                  ? "border-brand bg-brand-weak font-semibold"
                  : "border-border bg-surface text-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {adding ? (
        <Card>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">{t("Title (Vietnamese)")}</span>
              <input
                className={INPUT}
                value={title}
                maxLength={160}
                autoFocus
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (!touched) setSlug(slugify(e.target.value));
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">{t("Address")}</span>
              <div className="flex items-center gap-1 text-sm">
                <span className="text-muted">
                  /s/{v.slug ?? "…"}/
                  {kind === "post" ? "tin-tuc/" : kind === "event" ? "su-kien/" : ""}
                </span>
                <input
                  className={`${INPUT} ${slug && !slugOk ? "border-danger" : ""}`}
                  value={slug}
                  onChange={(e) => {
                    setTouched(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                />
              </div>
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button disabled={!title.trim() || !slugOk} onClick={create}>
              {adding.copyOf ? t("Copy") : t("Create")}
            </Button>
            <Button variant="ghost" onClick={() => setAdding(null)}>
              {t("Cancel")}
            </Button>
            {msg ? <span className="text-xs text-danger">{msg}</span> : null}
          </div>
        </Card>
      ) : null}
      {!list.length && !adding && kind === "event" ? (
        <Card>
          <p className="font-semibold">{t("No event yet")}</p>
          <p className="mt-1 text-sm text-muted">
            {t(
              "An event is a landing page with a date, a place and a registration form: an open day, a placement test, a workshop. Parents register on the page; you see the list here.",
            )}
          </p>
        </Card>
      ) : null}
      {!list.length && !adding && kind === "page" ? (
        <Card>
          <p className="font-semibold">{t("Start with the home page")}</p>
          <p className="mt-1 text-sm text-muted">
            {t(
              "Make a page, add blocks (a hero, text, photos, numbers, courses…), then publish. The first page is the home page.",
            )}
          </p>
        </Card>
      ) : null}
      <ul className={`grid gap-2 ${kind === "event" ? "" : "md:grid-cols-2"}`}>
        {list.slice(0, more).map((p) => (
          <li key={p.id}>
            <Card>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link to={`/website/pages/${p.id}`} className="font-semibold hover:underline">
                    {p.home ? "🏠 " : ""}
                    {p.title.vi || p.title.en || p.slug}
                  </Link>
                  <p className="truncate text-xs text-muted">
                    {kind === "event" && p.event
                      ? [
                          new Date(p.event.startsAt).toLocaleString("vi-VN", {
                            timeZone: "Asia/Ho_Chi_Minh",
                            dateStyle: "short",
                            timeStyle: "short",
                          }),
                          `${t("{n} registered", { n: p.event.registered })}${p.event.capacity ? ` / ${p.event.capacity}` : ""}`,
                          p.event.waitlist ? t("{n} waiting", { n: p.event.waitlist }) : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : kind === "post"
                        ? [
                            p.pinned ? "📌" : "",
                            p.postDate ?? t("no date yet"),
                            catName(p.categoryId),
                            p.updatedBy,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : `/${p.home ? "" : p.slug} · ${p.updatedBy} · ${p.updatedAt.slice(0, 10)}`}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    p.status === "published"
                      ? "bg-success-weak text-success-ink"
                      : p.status === "changed"
                        ? "bg-amber-weak text-amber-ink"
                        : "bg-surface-2 text-muted"
                  }`}
                >
                  {t(
                    p.status === "published"
                      ? "Published v{n}"
                      : p.status === "changed"
                        ? "Changed since v{n}"
                        : "Draft",
                    {
                      n: p.version ?? 0,
                    },
                  )}
                </span>
                {p.review ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] ${
                      p.review.state === "review"
                        ? "bg-brand-weak text-brand"
                        : "bg-danger-weak text-danger"
                    }`}
                    title={p.review.note ?? undefined}
                  >
                    {t(p.review.state === "review" ? "Waiting for review" : "Changes asked")}
                  </span>
                ) : null}
              </div>
              {p.review?.state === "changes" && p.review.note ? (
                <p className="mt-1 line-clamp-2 text-xs text-danger">
                  {p.review.by}: {p.review.note}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                <Link to={`/website/pages/${p.id}`} className="underline">
                  {t("Edit")}
                </Link>
                {onPick ? (
                  <button
                    type="button"
                    className={`underline ${picked === p.id ? "font-semibold" : ""}`}
                    onClick={() => onPick(p.id)}
                  >
                    {t("Registrations")}
                  </button>
                ) : null}
                {!p.home && kind === "page" && v.canPublish ? (
                  <button type="button" className="underline" onClick={() => setHome(p.id)}>
                    {t("Make it the home page")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setAdding({ copyOf: p.id });
                    setTitle(`${p.title.vi} (2)`);
                    setSlug(`${p.slug}-2`.slice(0, SITE_LIMITS.slug));
                    setTouched(true);
                  }}
                >
                  {t("Copy")}
                </button>
                {!p.home && (p.version === null || v.canPublish) ? (
                  <button
                    type="button"
                    className="text-danger underline"
                    onClick={() => remove(p.id)}
                  >
                    {t("Delete")}
                  </button>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {list.length > more ? (
        <div className="text-center">
          <Button variant="ghost" onClick={() => setMore((n) => n + 60)}>
            {t("Show more ({n} left)", { n: list.length - more })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SettingsForm({ v, part }: { v: SiteView; part: "menu" | "settings" }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [d, setD] = useState<SiteSettings>(v.settings);
  const [lang, setLang] = useState<SiteLang>("vi");
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!dirty) setD(v.settings);
  }, [v.settings, dirty]);
  const edit = (f: (x: SiteSettings) => SiteSettings) => {
    setDirty(true);
    setMsg(null);
    setD(f);
  };
  const save = async () => {
    const r = await platformApi.siteSave(s, d);
    if (!r.ok)
      return setMsg({
        ok: false,
        text:
          r.reason === "no_public_address"
            ? t("Set the school's public address on the Brand page first.")
            : t("Could not save: {r}", { r: r.reason }),
      });
    setDirty(false);
    setMsg({ ok: true, text: t("Saved") });
    await qc.invalidateQueries({ queryKey: ["site"] });
  };
  const hex = (x: string | null) => (x && /^#[0-9a-fA-F]{6}$/.test(x) ? x : null);
  return (
    <LangCtx.Provider value={lang}>
      <PagesCtx.Provider value={v.pages}>
        <div className="space-y-3 pb-20">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">{t("Writing in")}</span>
            <div className="flex rounded-full border border-border bg-surface p-0.5 text-xs">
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
          </div>
          <fieldset disabled={!v.canPublish} className="min-w-0 space-y-3">
            {part === "menu" ? (
              <>
                <Card>
                  <h3 className="font-semibold">{t("Menu")}</h3>
                  <p className="text-xs text-muted">
                    {t(
                      "Items at the top of every page (4 to 6 read best). Each opens a short list, or a mega menu with columns and a featured card; on phones they fold into an accordion. Links to pages that are not published are left out.",
                    )}
                  </p>
                  <div className="mt-2">
                    <ItemList
                      items={d.menu}
                      max={SITE_LIMITS.menu}
                      make={newMenuItem}
                      onChange={(menu) => edit((x) => ({ ...x, menu }))}
                      addLabel="Add a menu item"
                      render={(m, setM) => <MenuItemFields m={m} setM={setM} />}
                    />
                  </div>
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Button at the top right")}</h3>
                  {d.menuCta ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <TxtField
                        label="Button label"
                        value={d.menuCta.label}
                        onChange={(label) =>
                          edit((x) => ({ ...x, menuCta: { ...x.menuCta!, label } }))
                        }
                      />
                      <LinkField
                        value={d.menuCta.href}
                        onChange={(href) =>
                          edit((x) => ({ ...x, menuCta: { ...x.menuCta!, href } }))
                        }
                      />
                      <button
                        type="button"
                        className="text-left text-xs text-danger underline"
                        onClick={() => edit((x) => ({ ...x, menuCta: null }))}
                      >
                        {t("Remove the button")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mt-2 text-xs underline"
                      onClick={() =>
                        edit((x) => ({
                          ...x,
                          menuCta: { label: txt("Đăng ký tư vấn", "Enquire"), href: "" },
                        }))
                      }
                    >
                      + {t("Add a button (e.g. Enquire)")}
                    </button>
                  )}
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Bar above the header")}</h3>
                  <p className="text-xs text-muted">
                    {t(
                      "A thin bar at the very top: a short line, the hotline (visitors tap to call) and up to 3 links. On a phone only the hotline and the links show.",
                    )}
                  </p>
                  {d.topBar ? (
                    <div className="mt-2 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <TxtField
                          label="Line"
                          value={d.topBar.text}
                          max={120}
                          onChange={(text) =>
                            edit((x) => ({ ...x, topBar: { ...x.topBar!, text } }))
                          }
                        />
                        <PlainField
                          label="Hotline"
                          value={d.topBar.phone}
                          max={40}
                          placeholder="0964 466 014"
                          onChange={(phone) =>
                            edit((x) => ({ ...x, topBar: { ...x.topBar!, phone } }))
                          }
                        />
                      </div>
                      <ItemList
                        items={d.topBar.links}
                        max={SITE_LIMITS.topBarLinks}
                        make={() => ({ label: txt(), href: "" })}
                        onChange={(links) =>
                          edit((x) => ({ ...x, topBar: { ...x.topBar!, links } }))
                        }
                        addLabel="Add a link"
                        render={(l, setL) => (
                          <>
                            <TxtField
                              label="Link label"
                              value={l.label}
                              max={40}
                              onChange={(label) => setL({ ...l, label })}
                            />
                            <LinkField value={l.href} onChange={(href) => setL({ ...l, href })} />
                          </>
                        )}
                      />
                      <button
                        type="button"
                        className="text-left text-xs text-danger underline"
                        onClick={() => edit((x) => ({ ...x, topBar: null }))}
                      >
                        {t("Remove the bar")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mt-2 text-xs underline"
                      onClick={() =>
                        edit((x) => ({
                          ...x,
                          topBar: {
                            text: txt("Hotline tư vấn tuyển sinh", "Admissions hotline"),
                            phone: x.contact.phone,
                            links: [],
                          },
                        }))
                      }
                    >
                      + {t("Add the bar (hotline, links)")}
                    </button>
                  )}
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Floating action buttons")}</h3>
                  <p className="text-xs text-muted">
                    {t(
                      "Up to 3 buttons that stay in view: on the right on a computer, along the bottom on a phone (e.g. Enquire, Apply, Visit).",
                    )}
                  </p>
                  <div className="mt-2">
                    <CtaBarFields
                      items={d.ctaBar}
                      onChange={(ctaBar) => edit((x) => ({ ...x, ctaBar }))}
                    />
                  </div>
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Footer")}</h3>
                  <div className="mt-2">
                    <TxtField
                      label="Text in the footer"
                      value={d.footer}
                      long
                      rows={3}
                      max={600}
                      onChange={(footer) => edit((x) => ({ ...x, footer }))}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    {t("The footer also shows the contact and social links from Settings.")}
                  </p>
                  <h4 className="mt-4 text-sm font-semibold">{t("Columns of links")}</h4>
                  <p className="text-[11px] text-muted">
                    {t(
                      "Up to 4 columns (for example Information, Student life, Community, Quick links). A link to a page not published yet is not shown.",
                    )}
                  </p>
                  <ItemList
                    items={d.footerColumns ?? []}
                    max={SITE_LIMITS.footerColumns}
                    make={() => ({ title: txt(), links: [] })}
                    onChange={(footerColumns) => edit((x) => ({ ...x, footerColumns }))}
                    addLabel="Add a column"
                    render={(col, setCol) => (
                      <>
                        <TxtField
                          label="Column title"
                          value={col.title}
                          max={60}
                          onChange={(title) => setCol({ ...col, title })}
                        />
                        <ItemList
                          items={col.links}
                          max={SITE_LIMITS.footerLinks}
                          make={() => ({ label: txt(), href: "" })}
                          onChange={(links) => setCol({ ...col, links })}
                          addLabel="Add a link"
                          render={(l, setL) => (
                            <>
                              <TxtField
                                label="Link label"
                                value={l.label}
                                max={60}
                                onChange={(label) => setL({ ...l, label })}
                              />
                              <LinkField value={l.href} onChange={(href) => setL({ ...l, href })} />
                            </>
                          )}
                        />
                      </>
                    )}
                  />
                  <h4 className="mt-4 text-sm font-semibold">{t("Legal information")}</h4>
                  <p className="text-[11px] text-muted">
                    {t(
                      "Shown in the line at the very bottom: the company that runs the school, its tax code, address and hotline.",
                    )}
                  </p>
                  {d.legal ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <TxtField
                        label="Company name"
                        value={d.legal.company}
                        max={200}
                        onChange={(company) =>
                          edit((x) => ({ ...x, legal: { ...x.legal!, company } }))
                        }
                      />
                      <PlainField
                        label="Tax code"
                        value={d.legal.taxId}
                        max={40}
                        onChange={(taxId) => edit((x) => ({ ...x, legal: { ...x.legal!, taxId } }))}
                      />
                      <TxtField
                        label="Registered address"
                        value={d.legal.address}
                        max={300}
                        onChange={(address) =>
                          edit((x) => ({ ...x, legal: { ...x.legal!, address } }))
                        }
                      />
                      <PlainField
                        label="Hotline"
                        value={d.legal.hotline}
                        max={40}
                        onChange={(hotline) =>
                          edit((x) => ({ ...x, legal: { ...x.legal!, hotline } }))
                        }
                      />
                      <button
                        type="button"
                        className="text-left text-xs text-danger underline"
                        onClick={() => edit((x) => ({ ...x, legal: null }))}
                      >
                        {t("Remove the legal line")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mt-2 text-xs underline"
                      onClick={() =>
                        edit((x) => ({
                          ...x,
                          legal: {
                            company: txt(),
                            taxId: "",
                            address: x.contact.address,
                            hotline: x.contact.phone,
                          },
                        }))
                      }
                    >
                      + {t("Add the legal line")}
                    </button>
                  )}
                </Card>
              </>
            ) : (
              <>
                <Card>
                  <h3 className="font-semibold">{t("The website")}</h3>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <TxtField
                      label="Name"
                      value={d.name}
                      onChange={(name) => edit((x) => ({ ...x, name }))}
                    />
                    <TxtField
                      label="Tagline"
                      value={d.tagline}
                      max={300}
                      onChange={(tagline) => edit((x) => ({ ...x, tagline }))}
                    />
                    {(
                      [
                        ["primary", "Main colour", v.brand.primary ?? "#2f6fed"],
                        ["dark", "Dark colour (top of hero, footer)", "#0c1b35"],
                      ] as const
                    ).map(([k, label, def]) => (
                      <label key={k} className="flex flex-col gap-1">
                        <span className="text-xs text-muted">{t(label)}</span>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={hex(d[k]) ?? def}
                            onChange={(e) => edit((x) => ({ ...x, [k]: e.target.value }))}
                            className="h-9 w-12 rounded border border-border"
                          />
                          <span className="text-xs text-muted">
                            {d[k] ?? t("from the Brand page")}
                          </span>
                          {d[k] ? (
                            <button
                              type="button"
                              className="text-xs underline"
                              onClick={() => edit((x) => ({ ...x, [k]: null }))}
                            >
                              {t("Reset")}
                            </button>
                          ) : null}
                        </div>
                      </label>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-muted">
                    {t("The logo comes from the Brand page.")}
                  </p>
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Contact and social")}</h3>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <TxtField
                      label="Address"
                      value={d.contact.address}
                      max={300}
                      onChange={(address) =>
                        edit((x) => ({ ...x, contact: { ...x.contact, address } }))
                      }
                    />
                    <PlainField
                      label="Phone"
                      value={d.contact.phone}
                      max={40}
                      onChange={(phone) =>
                        edit((x) => ({ ...x, contact: { ...x.contact, phone } }))
                      }
                    />
                    <PlainField
                      label="E-mail"
                      value={d.contact.email}
                      max={120}
                      type="email"
                      onChange={(email) =>
                        edit((x) => ({ ...x, contact: { ...x.contact, email } }))
                      }
                    />
                    <PlainField
                      label="Zalo"
                      value={d.contact.zalo}
                      max={40}
                      onChange={(zalo) => edit((x) => ({ ...x, contact: { ...x.contact, zalo } }))}
                    />
                    {(
                      ["facebook", "youtube", "zalo", "instagram", "tiktok", "linkedin"] as const
                    ).map((k) => (
                      <PlainField
                        key={k}
                        label={
                          {
                            facebook: "Facebook",
                            youtube: "YouTube",
                            zalo: "Zalo OA",
                            instagram: "Instagram",
                            tiktok: "TikTok",
                            linkedin: "LinkedIn",
                          }[k]
                        }
                        value={d.social[k] ?? ""}
                        max={300}
                        placeholder="https://…"
                        onChange={(u) => edit((x) => ({ ...x, social: { ...x.social, [k]: u } }))}
                      />
                    ))}
                  </div>
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Google and sharing")}</h3>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <TxtField
                      label="Description (when a page has none)"
                      value={d.seo.description}
                      long
                      rows={3}
                      max={300}
                      onChange={(description) =>
                        edit((x) => ({ ...x, seo: { ...x.seo, description } }))
                      }
                    />
                    <ImageField
                      label="Image when shared (Zalo, Facebook)"
                      value={d.seo.image}
                      onChange={(image) => edit((x) => ({ ...x, seo: { ...x.seo, image } }))}
                    />
                  </div>
                </Card>
                <Card>
                  <h3 className="font-semibold">{t("Languages and visitors")}</h3>
                  <div className="mt-2 space-y-2 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={d.english}
                        onChange={(e) => edit((x) => ({ ...x, english: e.target.checked }))}
                      />
                      {t("English pages (/en/…); an empty English text shows the Vietnamese one")}
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={d.live}
                        disabled={!v.slug}
                        onChange={(e) => edit((x) => ({ ...x, live: e.target.checked }))}
                      />
                      {t("Live: visitors see the published pages")}
                    </label>
                    {v.slug ? (
                      <p className="text-xs text-muted">
                        {t("Address")}: app.ogc.eduos.vn/s/{v.slug}
                      </p>
                    ) : null}
                  </div>
                </Card>
              </>
            )}
          </fieldset>
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-4 py-2 backdrop-blur">
            <div className="mx-auto flex max-w-6xl items-center gap-2">
              <span
                className={`flex-1 text-sm ${msg ? (msg.ok ? "text-success-ink" : "text-danger") : "text-muted"}`}
              >
                {msg?.text ??
                  (!v.canPublish
                    ? t("Only a person who may publish the website changes this.")
                    : dirty
                      ? t("Unsaved changes")
                      : t("All saved"))}
              </span>
              {dirty ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDirty(false);
                    setD(v.settings);
                  }}
                >
                  {t("Discard")}
                </Button>
              ) : null}
              {v.canPublish ? (
                <Button disabled={!dirty} onClick={save}>
                  {t("Save")}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </PagesCtx.Provider>
    </LangCtx.Provider>
  );
}

function News({ v }: { v: SiteView }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <Pages v={v} kind="post" />
      </div>
      <Categories v={v} />
    </div>
  );
}

function Categories({ v }: { v: SiteView }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const fresh = () => v.categories.map((c) => ({ ...c, id: c.id as string | null }));
  const [rows, setRows] = useState(fresh);
  const [lang, setLang] = useState<SiteLang>("vi");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setRows(v.categories.map((c) => ({ ...c, id: c.id as string | null })));
  }, [v.categories, dirty]);
  const ok =
    rows.every((r) => SITE_SLUG.test(r.slug) && (r.name.vi.trim() || r.name.en.trim())) &&
    new Set(rows.map((r) => r.slug)).size === rows.length;
  return (
    <LangCtx.Provider value={lang}>
      <Card>
        <div className="flex items-center gap-2">
          <h3 className="flex-1 font-semibold">{t("Categories")}</h3>
          <div className="flex rounded-full border border-border bg-surface p-0.5 text-[11px]">
            {(["vi", "en"] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={lang === l}
                onClick={() => setLang(l)}
                className={`rounded-full px-2 py-0.5 font-semibold uppercase ${lang === l ? "bg-brand text-white" : "text-muted"}`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2">
          <ItemList
            items={rows}
            max={30}
            make={() => ({ id: null, slug: "", name: txt() })}
            onChange={(xs) => {
              setDirty(true);
              setMsg(null);
              setRows(xs);
            }}
            addLabel="Add a category"
            render={(r, setR) => (
              <>
                <TxtField
                  label="Name"
                  value={r.name}
                  max={60}
                  onChange={(name) =>
                    setR({
                      ...r,
                      name,
                      ...(!r.id && lang === "vi" ? { slug: slugify(name.vi) } : {}),
                    })
                  }
                />
                <PlainField
                  label="Address"
                  value={r.slug}
                  max={60}
                  onChange={(slug) => setR({ ...r, slug: slug.toLowerCase() })}
                />
              </>
            )}
          />
        </div>
        <p className="mt-2 text-[11px] text-muted">
          {v.canPublish
            ? t("Removing a category leaves its posts without one.")
            : t("Only a person who may publish the website changes this.")}
        </p>
        <div className={`mt-2 flex items-center gap-2 ${v.canPublish ? "" : "hidden"}`}>
          <Button
            disabled={!dirty || !ok}
            onClick={async () => {
              const r = await platformApi.siteCategories(s, rows);
              if (!r.ok)
                return setMsg({ ok: false, text: t("Could not save: {r}", { r: r.reason }) });
              setDirty(false);
              setMsg({ ok: true, text: t("Saved") });
              await qc.invalidateQueries({ queryKey: ["site"] });
            }}
          >
            {t("Save")}
          </Button>
          {msg ? (
            <span className={`text-xs ${msg.ok ? "text-success-ink" : "text-danger"}`}>
              {msg.text}
            </span>
          ) : null}
        </div>
      </Card>
    </LangCtx.Provider>
  );
}

function Events({ v }: { v: SiteView }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="min-w-0">
        <Pages v={v} kind="event" onPick={setPicked} picked={picked} />
      </div>
      <div className="min-w-0">{picked ? <Registrations key={picked} id={picked} /> : null}</div>
    </div>
  );
}

const REG_STATUS = ["registered", "waitlist", "attended", "cancelled"] as const;
const REG_LABEL: Record<SiteRegistrationStatus, string> = {
  registered: "Registered",
  waitlist: "Waiting list",
  attended: "Came",
  cancelled: "Cancelled",
};

function Registrations({ id }: { id: string }) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["site-regs", id],
    queryFn: () => platformApi.siteRegistrations(s, id),
  });
  const [show, setShow] = useState<"all" | SiteRegistrationStatus>("all");
  const v = q.data;
  if (q.isLoading) return <Spinner label="Loading" />;
  if (q.isError || !v) return <ErrorState message="Could not load." onRetry={() => q.refetch()} />;
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["site-regs", id] }),
      qc.invalidateQueries({ queryKey: ["site"] }),
    ]);
  const rows = v.registrations.filter((r) => show === "all" || r.status === show);
  const count = (st: SiteRegistrationStatus) =>
    v.registrations.filter((r) => r.status === st).length;
  const places = v.registrations
    .filter((r) => r.status === "registered" || r.status === "attended")
    .reduce((a, r) => a + 1 + r.guests, 0);
  const csv = () => {
    const cell = (x: string | number | null) => `"${String(x ?? "").replace(/"/g, '""')}"`;
    const lines: (string | number | null)[][] = [
      [
        t("Parent"),
        t("Phone"),
        "E-mail",
        t("Student"),
        t("Grade"),
        t("People coming with them"),
        t("Status"),
        t("Note"),
        t("Registered at"),
      ],
      ...v.registrations.map((r) => [
        r.parentName,
        r.phone,
        r.email,
        r.learnerName,
        r.grade,
        r.guests,
        t(REG_LABEL[r.status]),
        r.note,
        new Date(r.createdAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }),
      ]),
    ];
    const blob = new Blob([`\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `dang-ky-${v.event.startsAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate font-semibold">
          {v.event.title.vi || v.event.title.en}
        </h3>
        <Button variant="ghost" disabled={!v.registrations.length} onClick={csv}>
          {t("Export (Excel CSV)")}
        </Button>
      </div>
      <p className="text-xs text-muted">
        {t("{n} places taken", { n: places })}
        {v.event.capacity ? ` / ${v.event.capacity}` : ""} · {t("erased on {d}", { d: v.eraseOn })}
      </p>
      <div className={`${SCROLL_ROW} mt-2`}>
        {(["all", ...REG_STATUS] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={show === k}
            onClick={() => setShow(k)}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs ${
              show === k
                ? "border-brand bg-brand-weak font-semibold"
                : "border-border bg-surface text-muted"
            }`}
          >
            {k === "all" ? t("All") : t(REG_LABEL[k])} (
            {k === "all" ? v.registrations.length : count(k)})
          </button>
        ))}
      </div>
      <ul className="mt-2 divide-y divide-border text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {r.learnerName}
                {r.grade ? <span className="ml-1 text-xs text-muted">· {r.grade}</span> : null}
              </p>
              <p className="text-xs text-muted">
                {r.parentName} ·{" "}
                <a className="underline" href={`tel:${r.phone}`}>
                  {r.phone}
                </a>
                {r.email ? ` · ${r.email}` : ""}
                {r.guests ? ` · +${r.guests}` : ""}
                {r.leadId ? ` · ${r.leadId}` : ""}
              </p>
              {r.note ? <p className="text-xs">{r.note}</p> : null}
            </div>
            <select
              className="rounded border border-border bg-surface px-1 py-0.5 text-xs"
              aria-label={t("Status")}
              value={r.status}
              onChange={async (e) => {
                const x = await platformApi.siteRegistrationSet(
                  s,
                  r.id,
                  e.target.value as SiteRegistrationStatus,
                );
                if (x.ok) await refresh();
              }}
            >
              {REG_STATUS.map((k) => (
                <option key={k} value={k}>
                  {t(REG_LABEL[k])}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="text-xs text-danger underline"
              onClick={async () => {
                if (!window.confirm(t("Erase this registration?"))) return;
                const x = await platformApi.siteRegistrationDelete(s, r.id);
                if (x.ok) await refresh();
              }}
            >
              {t("Delete")}
            </button>
          </li>
        ))}
        {!rows.length ? (
          <li className="py-2 text-sm text-muted">{t("No registration yet.")}</li>
        ) : null}
      </ul>
      <p className="mt-2 text-[11px] text-muted">
        {t(
          "Only staff who manage the website see these details. They are erased 12 months after the event.",
        )}
      </p>
    </Card>
  );
}

/** WS-5: what a publisher has to look at (pages, news, events sent by someone else) */
function ReviewQueue({ v }: { v: SiteView }) {
  const { t } = useI18n();
  if (!v.canPublish) return null;
  const xs = v.pages.filter((p) => p.review?.state === "review");
  if (!xs.length) return null;
  return (
    <Card>
      <p className="text-sm font-semibold">{t("{n} waiting for review", { n: xs.length })}</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {xs.map((p) => (
          <li key={p.id}>
            <Link to={`/website/pages/${p.id}`} className="underline">
              {p.kind === "post" ? "📰 " : p.kind === "event" ? "📅 " : ""}
              {p.title.vi || p.title.en || p.slug}
            </Link>
            <span className="text-xs text-muted"> · {p.review!.by}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
