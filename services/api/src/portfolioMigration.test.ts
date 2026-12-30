// PF-1: migration 0098 moves SP-5a portfolio items, files and settings into the post model.
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { expect, it } from "vitest";
import { migrate, MIGRATIONS_DIR } from "./migrate.js";
import { ADMIN_URL, hasPg } from "./test/pg.js";

it.skipIf(!hasPg)(
  "0098 carries SP-5a items over",
  async () => {
    const name = "ogc_m98_" + Date.now();
    const a = new pg.Client({ connectionString: ADMIN_URL });
    await a.connect();
    await a.query(`create database ${name} owner ogc_owner`);
    const u = new URL(ADMIN_URL);
    u.pathname = "/" + name;
    const own = new URL(u.toString());
    own.username = "ogc_owner";
    own.password = "ogc_owner_test_only";
    const dir = await mkdtemp(join(tmpdir(), "m98-"));
    await cp(MIGRATIONS_DIR, dir, { recursive: true });
    // everything from 0098 on (later migrations build on it)
    for (const f of await readdir(dir)) if (f >= "0098") await rm(join(dir, f));
    await migrate(own.toString(), dir);
    const c = new pg.Client({ connectionString: u.toString() });
    await c.connect();
    await c.query("set session_replication_role = replica");
    const org = "11111111-1111-4111-8111-111111111111";
    const i1 = "22222222-2222-4222-8222-222222222222";
    const i2 = "33333333-3333-4333-8333-333333333333";
    await c.query(`insert into learner (org_id, id, display_name) values ($1, 'L1', 'A')`, [org]);
    await c.query(
      `insert into k12_portfolio_item (org_id,id,learner_id,kind,title,url,on_date,privacy,starred,author_pid,author_name,author_role,created_at,updated_at)
    values ($1,$2,'L1','link','Trang web','https://x.vn/a','2026-12-01','all',true,'p','T','teacher',now(),now()),
           ($1,$3,'L1','photo','Ảnh',null,'2026-12-02','school',false,'p','T','teacher',now(),now())`,
      [org, i1, i2],
    );
    await c.query(
      `insert into k12_portfolio_file (org_id,id,item_id,name,mime,size,state,drive_id,created_at)
    values ($1, gen_random_uuid(), $2, 'a.jpg','image/jpeg',10,'ready','abcdefghijk1',now())`,
      [org, i2],
    );
    await c.query(
      `insert into k12_portfolio_setting values ($1, gen_random_uuid(), 'full','read','family','p',now())`,
      [org],
    );
    await migrate(own.toString(), MIGRATIONS_DIR);
    const posts = await c.query(
      `select id, status, share_students, share_families from k12_portfolio_post order by id`,
    );
    expect(posts.rows).toEqual([
      { id: i1, status: "published", share_students: true, share_families: true },
      { id: i2, status: "published", share_students: false, share_families: false },
    ]);
    const pl = await c.query(
      `select post_id, learner_id, starred from k12_portfolio_post_learner order by post_id`,
    );
    expect(pl.rows).toEqual([
      { post_id: i1, learner_id: "L1", starred: true },
      { post_id: i2, learner_id: "L1", starred: false },
    ]);
    const m = await c.query(`select post_id, kind, url from k12_portfolio_media order by post_id`);
    expect(m.rows).toEqual([
      { post_id: i1, kind: "link", url: "https://x.vn/a" },
      { post_id: i2, kind: "photo", url: null },
    ]);
    const s = await c.query(`select share_students, share_families from k12_portfolio_setting`);
    expect(s.rows).toEqual([{ share_students: false, share_families: true }]);
    await c.end();
    await a.query(`drop database ${name} with (force)`);
    await a.end();
  },
  60000,
);
