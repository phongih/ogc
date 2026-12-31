/*
 * WS-7: the Templates and style tab of the website — ready-made templates by kind of school (their
 * pages come in as drafts; a publisher may also take the menu, the buttons and the suggested
 * style) and 4 style presets that change the look without touching the content.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  DEFAULT_SITE_THEME,
  SITE_STYLE_PRESETS,
  SITE_TEMPLATES,
  type SiteFont,
  type SiteHeader,
  type SiteRadius,
  type SiteTemplate,
  type SiteTheme,
  type SiteView,
} from "@ogc/contracts";
import { Button, Card } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { INPUT } from "./websiteFields";

const FONT: Record<SiteFont, string> = {
  system: "system-ui, sans-serif",
  serif: 'Georgia, "Noto Serif", "Times New Roman", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", system-ui, sans-serif',
  geometric: '"Avenir Next", "Montserrat", "Segoe UI", system-ui, sans-serif',
};
const RADIUS: Record<SiteRadius, { b: string; c: string }> = {
  square: { b: "4px", c: "6px" },
  soft: { b: "999px", c: "14px" },
  round: { b: "999px", c: "22px" },
};
const lang = (x: { vi: string; en: string }, l: string) => (l === "en" ? x.en || x.vi : x.vi);

/** a small picture of a site in a look: header, hero, a card */
function Sample({
  primary,
  dark,
  theme,
  menu,
  title,
}: {
  primary: string;
  dark: string;
  theme: SiteTheme;
  menu: string[];
  title: string;
}) {
  const head = theme.header === "dark" ? dark : theme.header === "brand" ? primary : "#ffffff";
  const ink = theme.header === "light" ? "#1d2433" : "#ffffff";
  const r = RADIUS[theme.radius];
  return (
    <div
      className="overflow-hidden rounded-lg border border-border bg-white text-[10px]"
      aria-hidden
    >
      <div
        className="flex items-center gap-2 border-b border-[#e8ebf2] px-2 py-1.5"
        style={{ background: head, color: ink }}
      >
        <span
          className="shrink-0 whitespace-nowrap font-bold"
          style={{ fontFamily: FONT[theme.font] }}
        >
          ■ School
        </span>
        <span className="flex-1" />
        {menu.slice(0, 4).map((m) => (
          <span key={m} className="min-w-0 truncate opacity-90">
            {m}
          </span>
        ))}
      </div>
      <div
        className="px-3 py-3 text-white"
        style={{ background: `linear-gradient(135deg, ${dark}, ${primary})` }}
      >
        <p
          className="line-clamp-2 text-[13px] font-bold leading-tight"
          style={{ fontFamily: FONT[theme.font] }}
        >
          {title}
        </p>
        <span
          className="mt-2 inline-block bg-white px-2 py-0.5 font-semibold"
          style={{ borderRadius: r.b, color: dark }}
        >
          →
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5 bg-[#f5f7fb] p-2">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-7 border border-[#e8ebf2] bg-white"
            style={{ borderRadius: r.c }}
          />
        ))}
      </div>
    </div>
  );
}

export function TemplatesTab({ v }: { v: SiteView }) {
  return (
    <div className="space-y-4">
      <Templates v={v} />
      <Style v={v} />
    </div>
  );
}

function Templates({ v }: { v: SiteView }) {
  const { t, lang: l } = useI18n();
  const [pick, setPick] = useState<SiteTemplate | null>(null);
  const [menu, setMenu] = useState(false);
  const [style, setStyle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const s = useSignedIn();
  const qc = useQueryClient();
  const choose = (x: SiteTemplate) => {
    setPick(x);
    setMsg(null);
    setMenu(v.canPublish && v.settings.menu.length === 0);
    setStyle(v.canPublish && !v.settings.theme.preset);
  };
  const go = async () => {
    if (!pick) return;
    setBusy(true);
    const r = await platformApi.siteTemplateApply(s, pick.key, { menu, style });
    setBusy(false);
    if (!r.ok)
      return setMsg({
        ok: false,
        text:
          r.reason === "too_many"
            ? t("The website has too many pages for this template.")
            : t("Could not save: {r}", { r: r.reason }),
      });
    setMsg({
      ok: true,
      text: t(
        "{n} draft pages added. Replace the words in [brackets] and add photos, then send them for review.",
        { n: r.pages.length },
      ),
    });
    setPick(null);
    await qc.invalidateQueries({ queryKey: ["site"] });
  };
  return (
    <Card>
      <h3 className="font-semibold">{t("Start from a template")}</h3>
      <p className="text-xs text-muted">
        {t(
          "Each template brings pages of blocks, a mega menu and 3 floating buttons, in Vietnamese and English. The pages come in as drafts: nothing changes for visitors until they are published.",
        )}
      </p>
      {msg ? (
        <p className={`mt-2 text-sm ${msg.ok ? "text-success-ink" : "text-danger"}`}>
          {msg.text}{" "}
          {msg.ok ? (
            <Link to="/website" className="underline">
              {t("Pages")}
            </Link>
          ) : null}
        </p>
      ) : null}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {SITE_TEMPLATES.map((x) => {
          const pr = SITE_STYLE_PRESETS.find((p) => p.key === x.preset)!;
          const on = pick?.key === x.key;
          return (
            <li key={x.key}>
              <div
                className={`flex h-full flex-col gap-2 rounded-ogc border p-3 ${on ? "border-brand ring-2 ring-brand/30" : "border-border"}`}
              >
                <Sample
                  primary={pr.primary}
                  dark={pr.dark}
                  theme={{ ...pr, preset: pr.key }}
                  menu={x.menu.map((m) => lang(m.label, l))}
                  title={lang(
                    (x.pages[0]!.blocks[0] as { title: { vi: string; en: string } }).title,
                    l,
                  )}
                />
                <p className="font-semibold">{lang(x.name, l)}</p>
                <p className="text-xs text-muted">{lang(x.audience, l)}</p>
                <p className="text-xs">{lang(x.note, l)}</p>
                <p className="text-[11px] text-muted">
                  {t("Suggested style")}: {lang(pr.name, l)}
                </p>
                <span className="flex-1" />
                <Button variant={on ? "primary" : "ghost"} onClick={() => choose(x)}>
                  {on ? t("Chosen") : t("Use this template")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {pick ? (
        <div className="mt-3 space-y-2 rounded-ogc border border-brand bg-brand-weak p-3">
          <p className="text-sm font-semibold">
            {lang(pick.name, l)} · {t("{n} draft pages", { n: pick.pages.length })}:{" "}
            <span className="font-normal">
              {pick.pages.map((p) => lang(p.title, l)).join(", ")}
            </span>
          </p>
          {v.canPublish ? (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={menu} onChange={(e) => setMenu(e.target.checked)} />
                <span>
                  {t(
                    "Also replace the menu, the top-right button and the floating buttons with the template's (visitors see it at once; links to draft pages stay hidden until published)",
                  )}
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={style}
                  onChange={(e) => setStyle(e.target.checked)}
                />
                <span>{t("Also use the suggested style (colours, font, corners, header)")}</span>
              </label>
            </>
          ) : (
            <p className="text-xs text-muted">
              {t(
                "Only the pages come in. The menu, the buttons and the style are changed by a person who may publish the website.",
              )}
            </p>
          )}
          <p className="text-xs text-muted">
            {t(
              "Pages whose address is taken get a new one (for example tuyen-sinh-2), and the links follow. The enquiry forms offer your catalog courses.",
            )}
          </p>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={go}>
              {t("Add {n} draft pages", { n: pick.pages.length })}
            </Button>
            <Button variant="ghost" onClick={() => setPick(null)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function Style({ v }: { v: SiteView }) {
  const { t, lang: l } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [primary, setPrimary] = useState(v.settings.primary ?? v.brand.primary ?? "#2f6fed");
  const [dark, setDark] = useState(v.settings.dark ?? "#0c1b35");
  const [theme, setTheme] = useState<SiteTheme>(v.settings.theme ?? DEFAULT_SITE_THEME);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (f: () => void) => {
    f();
    setDirty(true);
    setMsg(null);
  };
  const save = async () => {
    const r = await platformApi.siteSave(s, { ...v.settings, primary, dark, theme });
    if (!r.ok) return setMsg({ ok: false, text: t("Could not save: {r}", { r: r.reason }) });
    setDirty(false);
    setMsg({ ok: true, text: t("Saved") });
    await qc.invalidateQueries({ queryKey: ["site"] });
  };
  const menu = v.settings.menu.map((m) => lang(m.label, l));
  return (
    <Card>
      <h3 className="font-semibold">{t("Website style")}</h3>
      <p className="text-xs text-muted">
        {t(
          "Colours, font of the headings, corners and header. Switching style never changes the pages, the news or the menu.",
        )}
      </p>
      <fieldset disabled={!v.canPublish} className="min-w-0">
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SITE_STYLE_PRESETS.map((p) => {
            const on = theme.preset === p.key;
            return (
              <li key={p.key}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    set(() => {
                      setPrimary(p.primary);
                      setDark(p.dark);
                      setTheme({ preset: p.key, font: p.font, radius: p.radius, header: p.header });
                    })
                  }
                  className={`flex w-full flex-col gap-2 rounded-ogc border p-3 text-left ${on ? "border-brand ring-2 ring-brand/30" : "border-border"}`}
                >
                  <Sample
                    primary={p.primary}
                    dark={p.dark}
                    theme={{ ...p, preset: p.key }}
                    menu={menu.length ? menu : ["Menu", "Menu", "Menu"]}
                    title={lang(v.settings.name, l) || v.brand.name}
                  />
                  <span className="font-semibold">{lang(p.name, l)}</span>
                  <span className="text-xs text-muted">{lang(p.note, l)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 grid gap-2 sm:grid-cols-5">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Main colour")}</span>
            <input
              type="color"
              className="h-9 w-full rounded border border-border"
              value={primary}
              onChange={(e) => set(() => setPrimary(e.target.value))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Dark colour")}</span>
            <input
              type="color"
              className="h-9 w-full rounded border border-border"
              value={dark}
              onChange={(e) => set(() => setDark(e.target.value))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Font of the headings")}</span>
            <select
              className={INPUT}
              value={theme.font}
              onChange={(e) => set(() => setTheme({ ...theme, font: e.target.value as SiteFont }))}
            >
              <option value="system">{t("Plain")}</option>
              <option value="serif">{t("Serif")}</option>
              <option value="rounded">{t("Rounded")}</option>
              <option value="geometric">{t("Geometric")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Corners")}</span>
            <select
              className={INPUT}
              value={theme.radius}
              onChange={(e) =>
                set(() => setTheme({ ...theme, radius: e.target.value as SiteRadius }))
              }
            >
              <option value="square">{t("Square")}</option>
              <option value="soft">{t("Soft")}</option>
              <option value="round">{t("Round")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Header")}</span>
            <select
              className={INPUT}
              value={theme.header}
              onChange={(e) =>
                set(() => setTheme({ ...theme, header: e.target.value as SiteHeader }))
              }
            >
              <option value="light">{t("Light")}</option>
              <option value="dark">{t("Dark")}</option>
              <option value="brand">{t("Main colour")}</option>
            </select>
          </label>
        </div>
      </fieldset>
      <div className="mt-3 flex items-center gap-2">
        {v.canPublish ? (
          <Button disabled={!dirty} onClick={save}>
            {t("Save the style")}
          </Button>
        ) : null}
        <span
          className={`text-xs ${msg ? (msg.ok ? "text-success-ink" : "text-danger") : "text-muted"}`}
        >
          {msg?.text ??
            (v.canPublish
              ? dirty
                ? t("Unsaved changes")
                : ""
              : t("Only a person who may publish the website changes this."))}
        </span>
      </div>
    </Card>
  );
}
