/*
 * R-1 (owner 21/12): the reward shop and the garden, as in EduOS's Learning World.
 *  - Points are the learner's XP (derived from learning evidence, never given by hand) minus what
 *    they spent. A gift is asked for, then handed over (or cancelled — refunded) by staff; a garden
 *    item is the learner's at once and goes in one of 9 plots.
 *  - The garden grows a plant for each course the learner has: seed → sprout → bud → flower (done).
 *  - Learners buy and plant; a guardian sees each linked child's (read-only); staff with
 *    rewards:manage keep the shop and hand over gifts. RLS per organization.
 */
import { sql } from "kysely";
import { authorize, deriveRewards } from "@ogc/contracts";
import type { GardenPlant, LearnerShop, PlantStage, Redemption, ShopAdmin, ShopItem } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { learnerCourses } from "./classCourses.js";
import { evidenceByLearner, settingsOf } from "./rewards.js";

const DEFAULTS: Omit<ShopItem, "id" | "active">[] = [
  { kind: "garden", name: "Đá bước", emoji: "🪨", price: 10, stock: null },
  { kind: "garden", name: "Xương rồng", emoji: "🌵", price: 15, stock: null },
  { kind: "garden", name: "Nấm", emoji: "🍄", price: 15, stock: null },
  { kind: "garden", name: "Hoa hướng dương", emoji: "🌻", price: 20, stock: null },
  { kind: "garden", name: "Bọ rùa", emoji: "🐞", price: 25, stock: null },
  { kind: "garden", name: "Dâu tây", emoji: "🍓", price: 30, stock: null },
  { kind: "garden", name: "Bướm", emoji: "🦋", price: 40, stock: null },
  { kind: "garden", name: "Cây táo", emoji: "🌳", price: 60, stock: null },
  { kind: "gift", name: "Bút chì", emoji: "✏️", price: 100, stock: null },
  { kind: "gift", name: "Nhãn dán", emoji: "⭐", price: 120, stock: null },
  { kind: "gift", name: "Sổ tay", emoji: "📒", price: 200, stock: null },
];

const stageOf = (pct: number): PlantStage => (pct >= 100 ? "flower" : pct >= 50 ? "bud" : pct > 0 ? "sprout" : "seed");
const itemView = (r: { id: string; kind: "gift" | "garden"; name: string; emoji: string; price: number; stock: number | null; active: boolean }): ShopItem => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  emoji: r.emoji,
  price: r.price,
  stock: r.stock,
  active: r.active,
});
const redemptionView = (r: {
  id: string;
  item_id: string;
  name: string;
  emoji: string;
  kind: "gift" | "garden";
  price: number;
  status: Redemption["status"];
  at: Date;
  decided_at: Date | null;
}): Redemption => ({
  id: r.id,
  itemId: r.item_id,
  name: r.name,
  emoji: r.emoji,
  kind: r.kind,
  price: r.price,
  status: r.status,
  at: r.at.toISOString(),
  decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
});
const spends = (status: Redemption["status"]) => status !== "cancelled";

async function earnedXp(tx: TenantTx, learnerIds: string[], now: number): Promise<Map<string, number>> {
  const [settings, evidence] = await Promise.all([settingsOf(tx), evidenceByLearner(tx, now)]);
  return new Map(learnerIds.map((id) => [id, deriveRewards(evidence.get(id) ?? [], settings).events.reduce((t, e) => t + e.xp, 0)]));
}

async function shopOf(tx: TenantTx, learnerId: string, name: string, earned: number, canBuy: boolean): Promise<LearnerShop> {
  const [items, mine, plots, courses] = await Promise.all([
    tx.selectFrom("reward_item").selectAll().where("active", "=", true).orderBy("kind").orderBy("price").execute(),
    tx.selectFrom("reward_redemption").selectAll().where("learner_id", "=", learnerId).orderBy("at", "desc").execute(),
    tx.selectFrom("garden_plot").select(["slot", "redemption_id"]).where("learner_id", "=", learnerId).execute(),
    learnerCourses(tx, learnerId),
  ]);
  const spent = mine.filter((r) => spends(r.status)).reduce((t, r) => t + r.price, 0);
  const grid: (string | null)[] = Array.from({ length: 9 }, () => null);
  for (const p of plots) grid[p.slot] = p.redemption_id;
  const plants: GardenPlant[] = courses.map((c) => ({ ref: c.ref, title: c.title, pct: c.pct, stage: stageOf(c.pct) }));
  return {
    learnerId,
    name,
    points: { earned, spent, balance: Math.max(0, earned - spent) },
    items: items.map(itemView),
    mine: mine.map(redemptionView),
    garden: { plants, plots: grid },
    canBuy,
  };
}

type Out = { ok: true; [k: string]: unknown } | { ok: false; reason: "not_allowed" | "not_found" | "invalid" | "access_policy"; detail?: string };
const CODE = { not_allowed: 403, access_policy: 403, not_found: 404, invalid: 422 } as const;

export function registerShop(app: Api): void {
  const mayManage = (c: Caller) => c.ctx.role === "staff" && authorize(c.ctx, "rewards:manage", { orgId: c.ctx.orgId }).allow;
  const learnerOf = async (tx: TenantTx, c: Caller) =>
    c.ctx.role === "learner"
      ? ((await tx.selectFrom("learner").select(["id", "display_name"]).where("principal_id", "=", c.ctx.principalId).executeTakeFirst()) ?? null)
      : null;
  const lock = (tx: TenantTx, c: Caller) => sql`select pg_advisory_xact_lock(hashtext('shop:' || ${c.ctx.orgId}))`.execute(tx);
  const write = (url: string, action: string, run: (tx: TenantTx, c: Caller, body: Record<string, unknown>, params: Record<string, string>, now: Date) => Promise<Out>) =>
    app.secured("POST", url, async (caller, req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const params = req.params as Record<string, string>;
      await caller.write<Out>(`POST ${url}`, { params, body }, async (tx) => {
        await lock(tx, caller);
        const r = await run(tx, caller, body, params, new Date(caller.now()));
        return {
          status: r.ok ? 200 : CODE[r.reason],
          body: r,
          audit: { action, resource: { ...params }, outcome: r.ok ? ("allowed" as const) : ("denied" as const), ...(r.ok ? {} : { reason: r.reason }) },
        };
      });
    });

  // Learner: their own shop and garden. Guardian: each linked child's, read-only.
  app.secured("GET", "/v1/me/shop", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role === "learner") {
        const me = await learnerOf(tx, caller);
        if (!me) return [];
        const xp = await earnedXp(tx, [me.id], caller.now());
        return [await shopOf(tx, me.id, me.display_name, xp.get(me.id) ?? 0, true)];
      }
      if (caller.ctx.role === "guardian") {
        const kids = await tx
          .selectFrom("guardian_link as g")
          .innerJoin("learner as l", "l.id", "g.learner_id")
          .select(["l.id", "l.display_name"])
          .where("g.guardian_principal_id", "=", caller.ctx.principalId)
          .orderBy("l.display_name")
          .execute();
        const xp = await earnedXp(tx, kids.map((k) => k.id), caller.now());
        return Promise.all(kids.map((k) => shopOf(tx, k.id, k.display_name, xp.get(k.id) ?? 0, false)));
      }
      return reply.code(403).send({ error: "not_learner" });
    }),
  );

  write("/v1/me/shop/buy", "rewards:spend", async (tx, c, body, _p, now) => {
    const me = await learnerOf(tx, c);
    if (!me) return { ok: false, reason: "not_allowed", detail: "learners buy for themselves" };
    const item = await tx.selectFrom("reward_item").selectAll().where("id", "=", String(body.itemId ?? "")).where("active", "=", true).executeTakeFirst();
    if (!item) return { ok: false, reason: "not_found" };
    if (item.stock !== null && item.stock <= 0) return { ok: false, reason: "invalid", detail: "sold out" };
    const earned = (await earnedXp(tx, [me.id], now.getTime())).get(me.id) ?? 0;
    const spent = (await tx.selectFrom("reward_redemption").select(["price", "status"]).where("learner_id", "=", me.id).execute())
      .filter((r) => spends(r.status))
      .reduce((t, r) => t + r.price, 0);
    if (earned - spent < item.price) return { ok: false, reason: "invalid", detail: "not enough points" };
    const n = await tx.selectFrom("reward_redemption").select(sql<number>`coalesce(max((substring(id from 4))::int), 0)`.as("n")).executeTakeFirstOrThrow();
    const id = `RR-${Number(n.n) + 1}`;
    await tx
      .insertInto("reward_redemption")
      .values({
        org_id: sql`ogc_current_org()`,
        id,
        learner_id: me.id,
        item_id: item.id,
        name: item.name,
        emoji: item.emoji,
        kind: item.kind,
        price: item.price,
        status: item.kind === "garden" ? "owned" : "requested",
        at: now,
      } as never)
      .execute();
    if (item.stock !== null) await tx.updateTable("reward_item").set({ stock: item.stock - 1 }).where("id", "=", item.id).execute();
    return { ok: true, id, balance: earned - spent - item.price };
  });

  write("/v1/me/garden/place", "rewards:garden", async (tx, c, body) => {
    const me = await learnerOf(tx, c);
    if (!me) return { ok: false, reason: "not_allowed" };
    const slot = body.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0 || slot > 8) return { ok: false, reason: "invalid", detail: "a plot 0–8" };
    const rid = body.redemptionId;
    await tx.deleteFrom("garden_plot").where("learner_id", "=", me.id).where("slot", "=", slot).execute();
    if (rid === null || rid === undefined) return { ok: true };
    const r = await tx
      .selectFrom("reward_redemption")
      .select("id")
      .where("id", "=", String(rid))
      .where("learner_id", "=", me.id)
      .where("kind", "=", "garden")
      .executeTakeFirst();
    if (!r) return { ok: false, reason: "not_found" };
    await tx.deleteFrom("garden_plot").where("learner_id", "=", me.id).where("redemption_id", "=", r.id).execute(); // moved
    await tx.insertInto("garden_plot").values({ org_id: sql`ogc_current_org()`, learner_id: me.id, slot, redemption_id: r.id } as never).execute();
    return { ok: true };
  });

  // ── staff: the shop ───────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/rewards/shop", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    return caller.tenant(async (tx): Promise<ShopAdmin> => {
      const [items, reqs] = await Promise.all([
        tx.selectFrom("reward_item").selectAll().orderBy("kind").orderBy("price").execute(),
        tx
          .selectFrom("reward_redemption as r")
          .innerJoin("learner as l", "l.id", "r.learner_id")
          .selectAll("r")
          .select("l.display_name")
          .where("r.kind", "=", "gift")
          .orderBy("r.at", "desc")
          .limit(200)
          .execute(),
      ]);
      return {
        canManage: mayManage(caller),
        items: items.map(itemView),
        requests: reqs.map((r) => ({ ...redemptionView(r), learnerId: r.learner_id, learnerName: r.display_name })),
      };
    });
  });

  const itemIssue = (b: Record<string, unknown>, partial: boolean): string | null => {
    const has = (k: string) => b[k] !== undefined;
    if (!partial || has("name")) if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 60) return "a name (1–60)";
    if (!partial || has("emoji")) if (typeof b.emoji !== "string" || !b.emoji.trim() || [...b.emoji].length > 4) return "an emoji";
    if (!partial || has("price")) if (typeof b.price !== "number" || !Number.isInteger(b.price) || b.price < 1 || b.price > 100000) return "a price (1–100000)";
    if (has("stock") && b.stock !== null && (typeof b.stock !== "number" || !Number.isInteger(b.stock) || b.stock < 0)) return "stock: a whole number or none";
    if (!partial && b.kind !== "gift" && b.kind !== "garden") return "kind: gift or garden";
    return null;
  };
  const nextItem = async (tx: TenantTx) =>
    Number((await tx.selectFrom("reward_item").select(sql<number>`coalesce(max((substring(id from 4))::int), 0)`.as("n")).executeTakeFirstOrThrow()).n) + 1;
  const staffOnly = (c: Caller): Out | null =>
    c.ctx.role !== "staff" ? { ok: false, reason: "not_allowed" } : !mayManage(c) ? { ok: false, reason: "access_policy" } : null;

  write("/v1/rewards/shop/items", "rewards:manage", async (tx, c, b, _p, now) => {
    const no = staffOnly(c);
    if (no) return no;
    const issue = itemIssue(b, false);
    if (issue) return { ok: false, reason: "invalid", detail: issue };
    const id = `RI-${await nextItem(tx)}`;
    await tx
      .insertInto("reward_item")
      .values({
        org_id: sql`ogc_current_org()`,
        id,
        kind: b.kind as "gift" | "garden",
        name: (b.name as string).trim(),
        emoji: (b.emoji as string).trim(),
        price: b.price as number,
        stock: b.kind === "gift" && typeof b.stock === "number" ? b.stock : null,
        created_by: c.ctx.principalId,
        created_at: now,
      } as never)
      .execute();
    return { ok: true, id };
  });

  write("/v1/rewards/shop/items/:id", "rewards:manage", async (tx, c, b, p) => {
    const no = staffOnly(c);
    if (no) return no;
    const item = await tx.selectFrom("reward_item").selectAll().where("id", "=", p.id ?? "").executeTakeFirst();
    if (!item) return { ok: false, reason: "not_found" };
    const issue = itemIssue(b, true);
    if (issue) return { ok: false, reason: "invalid", detail: issue };
    if (b.active !== undefined && typeof b.active !== "boolean") return { ok: false, reason: "invalid", detail: "active: true or false" };
    await tx
      .updateTable("reward_item")
      .set({
        ...(typeof b.name === "string" ? { name: b.name.trim() } : {}),
        ...(typeof b.emoji === "string" ? { emoji: b.emoji.trim() } : {}),
        ...(typeof b.price === "number" ? { price: b.price } : {}),
        ...(b.stock !== undefined && item.kind === "gift" ? { stock: b.stock as number | null } : {}),
        ...(typeof b.active === "boolean" ? { active: b.active } : {}),
      })
      .where("id", "=", item.id)
      .execute();
    return { ok: true };
  });

  write("/v1/rewards/shop/defaults", "rewards:manage", async (tx, c, _b, _p, now) => {
    const no = staffOnly(c);
    if (no) return no;
    let n = await nextItem(tx);
    const have = new Set((await tx.selectFrom("reward_item").select("name").execute()).map((r) => r.name));
    let added = 0;
    for (const d of DEFAULTS) {
      if (have.has(d.name)) continue;
      await tx
        .insertInto("reward_item")
        .values({ org_id: sql`ogc_current_org()`, id: `RI-${n++}`, ...d, created_by: c.ctx.principalId, created_at: now } as never)
        .execute();
      added++;
    }
    return { ok: true, added };
  });

  write("/v1/rewards/shop/requests/:id/:step", "rewards:handover", async (tx, c, _b, p, now) => {
    if (c.ctx.role !== "staff") return { ok: false, reason: "not_allowed" };
    if (p.step !== "hand" && p.step !== "cancel") return { ok: false, reason: "not_found" };
    const r = await tx.selectFrom("reward_redemption").selectAll().where("id", "=", p.id ?? "").where("kind", "=", "gift").executeTakeFirst();
    if (!r) return { ok: false, reason: "not_found" };
    if (r.status !== "requested") return { ok: false, reason: "invalid", detail: "already decided" };
    await tx
      .updateTable("reward_redemption")
      .set({ status: p.step === "hand" ? "handed" : "cancelled", decided_by: c.ctx.principalId, decided_at: now })
      .where("id", "=", r.id)
      .execute();
    // a cancelled gift goes back on the shelf
    if (p.step === "cancel") await sql`update reward_item set stock = stock + 1 where id = ${r.item_id} and stock is not null`.execute(tx);
    return { ok: true };
  });
}
