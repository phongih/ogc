/*
 * WS-6: the website menu editor — each top item is a dropdown (a short list) or a mega menu (2–4
 * columns of links with a title each, and an optional featured card on the right: written here,
 * or the pinned news post / the next event, kept up to date by OGC); the floating action bar
 * (Enquire / Apply / Visit…). Only people who may publish the website change them (WS-5).
 */
import {
  SITE_LIMITS,
  txt,
  type SiteCtaBarItem,
  type SiteCtaIcon,
  type SiteMenuFeature,
  type SiteMenuItem,
} from "@ogc/contracts";
import { useI18n } from "../../i18n";
import { ImageField, INPUT, ItemList, LinkField, TxtField } from "./websiteFields";

export const newMenuItem = (): SiteMenuItem => ({
  label: txt(),
  href: "",
  children: [],
  style: "dropdown",
  columns: [],
  feature: null,
});

const newColumn = () => ({ title: txt(), links: [{ label: txt(), href: "" }] });

/** the fields of one top item */
export function MenuItemFields({ m, setM }: { m: SiteMenuItem; setM: (m: SiteMenuItem) => void }) {
  const { t } = useI18n();
  const mega = m.style === "mega";
  return (
    <>
      <TxtField
        label="Label"
        value={m.label}
        max={60}
        onChange={(label) => setM({ ...m, label })}
      />
      <LinkField
        label="Link (optional when it opens a menu)"
        value={m.href}
        onChange={(href) => setM({ ...m, href })}
      />
      <div className="sm:col-span-2">
        <div
          className="flex w-fit rounded-full border border-border bg-surface p-0.5 text-xs"
          role="group"
          aria-label={t("Opens")}
        >
          {(
            [
              ["dropdown", "Dropdown list"],
              ["mega", "Mega menu"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={m.style === k}
              onClick={() =>
                setM({
                  ...m,
                  style: k,
                  // a first mega menu starts with two columns
                  ...(k === "mega" && !m.columns.length
                    ? { columns: [newColumn(), newColumn()] }
                    : {}),
                })
              }
              className={`rounded-full px-3 py-1 font-semibold ${m.style === k ? "bg-brand text-white" : "text-muted"}`}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      <div className="sm:col-span-2">
        {mega ? (
          <MegaFields m={m} setM={setM} />
        ) : (
          <>
            <p className="text-xs text-muted">{t("Under it")}</p>
            <ItemList
              items={m.children}
              max={SITE_LIMITS.menuChildren}
              make={() => ({ label: txt(), href: "" })}
              onChange={(children) => setM({ ...m, children })}
              addLabel="Add an item under it"
              render={(k, setK) => (
                <>
                  <TxtField
                    label="Label"
                    value={k.label}
                    max={60}
                    onChange={(label) => setK({ ...k, label })}
                  />
                  <LinkField value={k.href} onChange={(href) => setK({ ...k, href })} />
                </>
              )}
            />
          </>
        )}
      </div>
    </>
  );
}

function MegaFields({ m, setM }: { m: SiteMenuItem; setM: (m: SiteMenuItem) => void }) {
  const { t } = useI18n();
  const f = m.feature;
  const kind = f?.kind ?? "none";
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {t("Columns of links, each with a title ({min}–{max} columns)", {
          min: 2,
          max: SITE_LIMITS.megaColumns,
        })}
      </p>
      <ItemList
        items={m.columns}
        max={SITE_LIMITS.megaColumns}
        make={newColumn}
        onChange={(columns) => setM({ ...m, columns })}
        addLabel="Add a column"
        render={(col, setCol) => (
          <>
            <div className="sm:col-span-2">
              <TxtField
                label="Column title"
                value={col.title}
                max={60}
                onChange={(title) => setCol({ ...col, title })}
              />
            </div>
            <div className="sm:col-span-2">
              <ItemList
                items={col.links}
                max={SITE_LIMITS.megaLinks}
                make={() => ({ label: txt(), href: "" })}
                onChange={(links) => setCol({ ...col, links })}
                addLabel="Add a link"
                render={(l, setL) => (
                  <>
                    <TxtField
                      label="Label"
                      value={l.label}
                      max={60}
                      onChange={(label) => setL({ ...l, label })}
                    />
                    <LinkField value={l.href} onChange={(href) => setL({ ...l, href })} />
                  </>
                )}
              />
            </div>
          </>
        )}
      />
      {m.columns.length < 2 ? (
        <p className="text-[11px] text-amber-ink">
          {t("A mega menu reads best with 2 to 4 columns.")}
        </p>
      ) : null}
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">{t("Featured card on the right")}</span>
        <select
          className={INPUT}
          value={kind}
          onChange={(e) => {
            const k = e.target.value;
            const next: SiteMenuFeature | null =
              k === "custom"
                ? {
                    kind: "custom",
                    image: null,
                    title: txt(),
                    text: txt(),
                    cta: { label: txt("Xem thêm", "Learn more"), href: "" },
                  }
                : k === "news"
                  ? { kind: "news" }
                  : k === "event"
                    ? { kind: "event" }
                    : null;
            setM({ ...m, feature: next });
          }}
        >
          <option value="none">{t("No card")}</option>
          <option value="custom">{t("A card written here (photo, title, button)")}</option>
          <option value="news">{t("The pinned news post (or the newest)")}</option>
          <option value="event">{t("The next event")}</option>
        </select>
      </label>
      {f?.kind === "custom" ? (
        <div className="grid gap-2 rounded-ogc border border-border p-2 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <ImageField
              label="Cover photo"
              value={f.image}
              onChange={(image) => setM({ ...m, feature: { ...f, image } })}
            />
          </div>
          <TxtField
            label="Card title"
            value={f.title}
            max={80}
            onChange={(title) => setM({ ...m, feature: { ...f, title } })}
          />
          <TxtField
            label="Short text"
            value={f.text}
            max={200}
            onChange={(text) => setM({ ...m, feature: { ...f, text } })}
          />
          <TxtField
            label="Button label"
            value={f.cta.label}
            max={40}
            onChange={(label) => setM({ ...m, feature: { ...f, cta: { ...f.cta, label } } })}
          />
          <LinkField
            value={f.cta.href}
            onChange={(href) => setM({ ...m, feature: { ...f, cta: { ...f.cta, href } } })}
          />
        </div>
      ) : f ? (
        <p className="text-[11px] text-muted">
          {t(
            "OGC shows it with its cover photo and keeps it up to date; nothing shows when there is none.",
          )}
        </p>
      ) : null}
    </div>
  );
}

const ICONS: [SiteCtaIcon, string][] = [
  ["chat", "Chat (Enquire)"],
  ["apply", "Form (Apply)"],
  ["visit", "Pin (Visit)"],
  ["call", "Phone (Call)"],
  ["calendar", "Calendar (Events)"],
];

/** the floating action bar */
export function CtaBarFields({
  items,
  onChange,
}: {
  items: SiteCtaBarItem[];
  onChange: (xs: SiteCtaBarItem[]) => void;
}) {
  const { t } = useI18n();
  const defaults: [string, string, SiteCtaIcon][] = [
    ["Tư vấn", "Enquire", "chat"],
    ["Ứng tuyển", "Apply", "apply"],
    ["Tham quan", "Visit", "visit"],
  ];
  return (
    <ItemList
      items={items}
      max={SITE_LIMITS.ctaBar}
      make={() => {
        const [vi, en, icon] = defaults[items.length] ?? defaults[0]!;
        return { label: txt(vi, en), href: "", icon };
      }}
      onChange={onChange}
      addLabel="Add a button"
      render={(x, setX) => (
        <>
          <TxtField
            label="Button label"
            value={x.label}
            max={30}
            onChange={(label) => setX({ ...x, label })}
          />
          <LinkField value={x.href} onChange={(href) => setX({ ...x, href })} />
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t("Icon")}</span>
            <select
              className={INPUT}
              value={x.icon}
              onChange={(e) => setX({ ...x, icon: e.target.value as SiteCtaIcon })}
            >
              {ICONS.map(([k, label]) => (
                <option key={k} value={k}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    />
  );
}
