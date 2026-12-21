/*
 * R-1 (owner 21/12): the learner's garden and the school's shop, as in EduOS's Learning World.
 *  - Points are the XP a learner earned from learning, minus what they spent.
 *  - "My garden": a plant for each course — seed, sprout, bud, flower when the course is done.
 *  - "My garden plots": 9 plots; pick something from the shed, then tap a plot.
 *  - The shop: garden things (yours at once) and gifts (staff hand them over at the center).
 * A guardian sees each child's garden and points, read-only. Staff keep the shop on /rewards.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GardenPlant, LearnerShop, PlantStage, ShopAdmin, ShopItem } from "@ogc/contracts";
import { Button, Card, Chip, type ChipTone } from "../ui";
import { useT } from "../i18n";
import { platformApi } from "./client";
import { useSignedIn } from "./App";

const PETALS = ["#ff6fa3", "#ffb020", "#9b7bff", "#ff7a59", "#3fb6ff", "#ff5d73"];

/** A plant drawn for OGC, by stage. */
function Plant({ stage, tint }: { stage: PlantStage; tint: string }) {
  const stem = { seed: 0, sprout: 22, bud: 42, flower: 52 }[stage];
  return (
    <svg viewBox="0 0 60 80" className="h-20 w-16" aria-hidden="true">
      <ellipse cx="30" cy="74" rx="20" ry="5" fill="#8a5a33" />
      {stage === "seed" ? <ellipse cx="30" cy="69" rx="5" ry="3.5" fill="#6b4226" /> : null}
      {stem ? <path d={`M30 72 C30 ${72 - stem / 2} 31 ${72 - stem / 1.5} 30 ${72 - stem}`} stroke="#22a35a" strokeWidth="3.5" fill="none" strokeLinecap="round" /> : null}
      {stem ? <path d="M30 62c-9-1-13-7-13-11 7 0 12 4 13 11zM30 58c9-1 13-7 13-11-7 0-12 4-13 11z" fill="#2fc46b" /> : null}
      {stage === "bud" ? <ellipse cx="30" cy={72 - stem - 3} rx="5" ry="7" fill={tint} /> : null}
      {stage === "flower" ? (
        <g transform={`translate(30 ${72 - stem - 6})`}>
          {[0, 72, 144, 216, 288].map((a) => (
            <ellipse key={a} cx="0" cy="-8" rx="6" ry="9" fill={tint} transform={`rotate(${a})`} />
          ))}
          <circle r="5.5" fill="#ffd23f" />
        </g>
      ) : null}
    </svg>
  );
}

function Garden({ plants }: { plants: GardenPlant[] }) {
  const t = useT();
  return (
    <div>
      <h3 className="font-brand text-lg font-bold">{t("My garden")}</h3>
      <p className="text-sm text-muted">{t("Every course you take grows a plant. Finish it and it flowers.")}</p>
      {plants.length ? (
        <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-3 border-b-[10px] border-[#8a5a33] px-2 pb-1">
          {plants.map((p, i) => (
            <figure key={p.ref} className="flex w-24 flex-col items-center text-center" title={`${p.title} · ${p.pct}%`}>
              <Plant stage={p.stage} tint={PETALS[i % PETALS.length]!} />
              <figcaption className="line-clamp-2 text-[11px] leading-tight">{p.title}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted">{t("Your first course will plant the first seed.")}</p>
      )}
    </div>
  );
}

function Plots({ shop }: { shop: LearnerShop }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const place = useMutation({
    mutationFn: (x: { slot: number; id: string | null }) => platformApi.placeInGarden(s, x.slot, x.id),
    onSuccess: () => {
      setPicked(null);
      void qc.invalidateQueries({ queryKey: ["my-shop"] });
    },
  });
  const owned = shop.mine.filter((r) => r.kind === "garden");
  const byId = new Map(owned.map((r) => [r.id, r]));
  const placed = new Set(shop.garden.plots.filter(Boolean));
  const shed = owned.filter((r) => !placed.has(r.id));
  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-brand text-lg font-bold">{t("My garden plots")}</h3>
        <p className="text-sm text-muted">
          {shop.canBuy ? t("Tap something in your shed, then tap an empty plot. Tap a plot to take it back.") : t("What your child planted.")}
        </p>
      </div>
      <div className="grid w-fit grid-cols-3 gap-2 rounded-2xl bg-[#6b4226]/10 p-2">
        {shop.garden.plots.map((id, slot) => {
          const r = id ? byId.get(id) : null;
          return (
            <button
              key={slot}
              type="button"
              disabled={!shop.canBuy || place.isPending}
              aria-label={r ? t("Plot {n}: {name}", { n: slot + 1, name: r.name }) : t("Plot {n}: empty", { n: slot + 1 })}
              onClick={() => (picked ? place.mutate({ slot, id: picked }) : r ? place.mutate({ slot, id: null }) : undefined)}
              className={`flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-b from-[#c0792c] to-[#a15f1c] text-4xl shadow-[inset_0_-6px_0_rgba(0,0,0,0.15)] transition sm:h-24 sm:w-24 ${picked && !r ? "ring-4 ring-amber" : ""}`}
            >
              {r ? r.emoji : <span className="text-2xl opacity-60">🌱</span>}
            </button>
          );
        })}
      </div>
      {shop.canBuy ? (
        <div>
          <p className="text-sm font-semibold">{t("My shed")}</p>
          {shed.length ? (
            <div className="mt-1 flex flex-wrap gap-2">
              {shed.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={picked === r.id}
                  onClick={() => setPicked(picked === r.id ? null : r.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold ${picked === r.id ? "border-amber bg-amber-weak" : "border-border bg-surface"}`}
                >
                  <span className="text-lg">{r.emoji}</span>
                  {r.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">{t("Empty — buy something for your garden in the shop.")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ShopShelf({ shop }: { shop: LearnerShop }) {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"garden" | "gift">("garden");
  const [msg, setMsg] = useState<string | null>(null);
  const buy = useMutation({
    mutationFn: (i: ShopItem) => platformApi.buyShopItem(s, i.id),
    onSuccess: (r, i) => {
      setMsg(r.ok ? (i.kind === "gift" ? t("Asked for {name}. Pick it up at your center.", { name: i.name }) : t("{name} is in your shed!", { name: i.name })) : (r.detail ?? t("Could not do that. Please try again.")));
      void qc.invalidateQueries({ queryKey: ["my-shop"] });
    },
  });
  const items = shop.items.filter((i) => i.kind === tab);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-brand text-lg font-bold">{t("Shop")}</h3>
        <span className="flex-1" />
        {(["garden", "gift"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === k ? "bg-success text-white" : "bg-surface-2"}`}
          >
            {t(k === "garden" ? "For my garden" : "Gifts")}
          </button>
        ))}
      </div>
      {items.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((i) => {
            const short = shop.points.balance < i.price;
            const out = i.stock !== null && i.stock <= 0;
            return (
              <div key={i.id} className="ogc-learn-card flex flex-col items-center gap-1.5 rounded-2xl bg-surface p-3 text-center">
                <span className="text-4xl" aria-hidden="true">{i.emoji}</span>
                <span className="text-sm font-semibold">{i.name}</span>
                <span className="text-xs font-bold text-amber-ink">🪶 {i.price}</span>
                {shop.canBuy ? (
                  <Button
                    className="!mt-1 !w-full !bg-success !px-3 !py-1.5"
                    disabled={short || out || buy.isPending}
                    aria-label={t("Buy {name}", { name: i.name })}
                    onClick={() => buy.mutate(i)}
                  >
                    {t(out ? "Sold out" : short ? "Not enough points" : "Buy")}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted">{t("Nothing here yet — your center is stocking the shop.")}</p>
      )}
      {msg ? <p role="status" className="text-sm font-semibold">{msg}</p> : null}
      <MyGifts shop={shop} />
    </div>
  );
}

const GIFT: Record<string, [string, ChipTone]> = {
  requested: ["Waiting at the center", "warn"],
  handed: ["Received", "success"],
  cancelled: ["Cancelled — points back", "plain"],
};
function MyGifts({ shop }: { shop: LearnerShop }) {
  const t = useT();
  const gifts = shop.mine.filter((r) => r.kind === "gift");
  if (!gifts.length) return null;
  return (
    <div>
      <p className="text-sm font-semibold">{t("My gifts")}</p>
      <ul className="mt-1 space-y-1">
        {gifts.map((g) => (
          <li key={g.id} className="flex items-center gap-2 text-sm">
            <span className="text-lg">{g.emoji}</span>
            <span className="font-medium">{g.name}</span>
            <Chip tone={GIFT[g.status]![1]}>{t(GIFT[g.status]![0])}</Chip>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Learner: their garden and the shop. Guardian: each child's garden and points. */
export function ShopGarden() {
  const t = useT();
  const s = useSignedIn();
  const q = useQuery({ queryKey: ["my-shop", s.principalId], queryFn: () => platformApi.myShop(s) });
  if (!q.data?.length) return null;
  return (
    <div className="space-y-6">
      {q.data.map((shop) => (
        <section key={shop.learnerId} aria-label={t("Garden and shop")} className="ogc-learn-sky space-y-6 rounded-[2rem] p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-3">
            {q.data!.length > 1 || !shop.canBuy ? <h2 className="font-brand text-xl font-bold">{shop.name}</h2> : null}
            <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-amber bg-amber-weak px-4 py-1.5 font-brand text-sm font-bold" data-testid="points">
              🪶 {t("{n} points", { n: shop.points.balance })}
            </span>
            <span className="text-xs text-muted">{t("{earned} earned from learning · {spent} spent", shop.points)}</span>
          </div>
          <Garden plants={shop.garden.plants} />
          <Plots shop={shop} />
          <ShopShelf shop={shop} />
        </section>
      ))}
    </div>
  );
}

/** Staff: keep the shop and hand gifts over (on /rewards). */
export function ShopAdminCard() {
  const t = useT();
  const s = useSignedIn();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["shop-admin"], queryFn: () => platformApi.shopAdmin(s) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["shop-admin"] });
  const defaults = useMutation({ mutationFn: () => platformApi.shopDefaults(s), onSuccess: refresh });
  const step = useMutation({ mutationFn: (x: { id: string; step: "hand" | "cancel" }) => platformApi.shopRequestStep(s, x.id, x.step), onSuccess: refresh });
  const patch = useMutation({ mutationFn: (x: { id: string; p: Parameters<typeof platformApi.updateShopItem>[2] }) => platformApi.updateShopItem(s, x.id, x.p), onSuccess: refresh });
  const [form, setForm] = useState({ kind: "garden", name: "", emoji: "", price: 20 });
  const add = useMutation({
    mutationFn: () => platformApi.createShopItem(s, form),
    onSuccess: (r) => {
      if (r.ok) setForm({ kind: form.kind, name: "", emoji: "", price: 20 });
      void refresh();
    },
  });
  const a: ShopAdmin | undefined = q.data;
  if (!a) return null;
  const open = a.requests.filter((r) => r.status === "requested");
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-medium">{t("Reward shop")}</h2>
        <span className="flex-1" />
        {a.canManage ? (
          <Button variant="ghost" className="!px-4 !py-1.5" disabled={defaults.isPending} onClick={() => defaults.mutate()}>
            {t("Add the starter items")}
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted">{t("Learners spend the points they earned from learning. Garden things are theirs at once; gifts are handed over at the center.")}</p>
      {open.length ? (
        <div className="ogc-proposed space-y-2 rounded-2xl border p-3">
          <p className="text-sm font-semibold">{t("Gifts to hand over ({n})", { n: open.length })}</p>
          {open.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-lg">{r.emoji}</span>
              <span className="font-medium">{r.name}</span>
              <span className="text-muted">· {r.learnerName}</span>
              <span className="flex-1" />
              <Button className="!px-3 !py-1" disabled={step.isPending} onClick={() => step.mutate({ id: r.id, step: "hand" })}>
                {t("Handed over")}
              </Button>
              <Button variant="ghost" className="!px-3 !py-1" disabled={step.isPending} onClick={() => step.mutate({ id: r.id, step: "cancel" })}>
                {t("Cancel and refund")}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {a.items.map((i) => (
          <div key={i.id} className={`flex items-center gap-2 rounded-xl border border-border p-2 text-sm ${i.active ? "" : "opacity-50"}`}>
            <span className="text-2xl">{i.emoji}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{i.name}</span>
              <span className="text-xs text-muted">
                🪶 {i.price} · {t(i.kind === "gift" ? "gift" : "garden")}
                {i.stock !== null ? ` · ${t("{n} left", { n: i.stock })}` : ""}
              </span>
            </span>
            {a.canManage ? (
              <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => patch.mutate({ id: i.id, p: { active: !i.active } })}>
                {t(i.active ? "Hide" : "Show")}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {a.canManage ? (
        <div className="flex flex-wrap items-end gap-2 rounded-2xl bg-surface-2 p-3 text-sm">
          <select aria-label={t("Kind")} className="rounded-full border border-border bg-surface px-3 py-2" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="garden">{t("For the garden")}</option>
            <option value="gift">{t("Gift")}</option>
          </select>
          <input aria-label={t("Emoji")} placeholder="🌷" className="w-16 rounded-full border border-border bg-surface px-3 py-2 text-center" value={form.emoji} onChange={(e) => setForm({ ...form, emoji: e.target.value })} />
          <input aria-label={t("Name")} placeholder={t("Name")} className="min-w-[10rem] flex-1 rounded-full border border-border bg-surface px-4 py-2" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input aria-label={t("Price (points)")} type="number" min={1} className="w-24 rounded-full border border-border bg-surface px-3 py-2" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
          <Button className="!px-4 !py-2" disabled={!form.name.trim() || !form.emoji.trim() || add.isPending} onClick={() => add.mutate()}>
            {t("Add")}
          </Button>
          {add.data && !add.data.ok ? <p role="alert" className="w-full text-danger">{add.data.detail}</p> : null}
        </div>
      ) : null}
    </Card>
  );
}
