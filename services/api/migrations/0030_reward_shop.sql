-- R-1 (owner 21/12): spend the points (XP) a learner earned — a shop and a garden.
-- Points are never awarded by hand: the balance is the XP derived from learning evidence minus
-- what the learner spent (requested / handed gifts, owned garden items). A cancelled gift is
-- refunded by its status. Staff with rewards:manage keep the shop.
create table reward_item (
  org_id     uuid not null,
  id         text not null check (id ~ '^RI-[0-9]{1,6}$'),
  kind       text not null check (kind in ('gift', 'garden')),
  name       text not null check (length(name) between 1 and 60),
  emoji      text not null check (length(emoji) between 1 and 16),
  price      integer not null check (price between 1 and 100000),
  stock      integer check (stock >= 0), -- gifts only; null = no limit
  active     boolean not null default true,
  created_by text not null,
  created_at timestamptz not null,
  primary key (org_id, id),
  check (kind = 'gift' or stock is null)
);

create table reward_redemption (
  org_id       uuid not null,
  id           text not null check (id ~ '^RR-[0-9]{1,9}$'),
  learner_id   text not null,
  item_id      text not null,
  name         text not null,   -- as bought (the item may change later)
  emoji        text not null,
  kind         text not null check (kind in ('gift', 'garden')),
  price        integer not null check (price >= 1),
  status       text not null check (status in ('owned', 'requested', 'handed', 'cancelled')),
  at           timestamptz not null,
  decided_by   text,
  decided_at   timestamptz,
  primary key (org_id, id),
  check ((kind = 'garden') = (status = 'owned')),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, item_id) references reward_item (org_id, id)
);
create index reward_redemption_learner on reward_redemption (org_id, learner_id);

-- The garden: 9 plots; a plot holds one owned garden item.
create table garden_plot (
  org_id        uuid not null,
  learner_id    text not null,
  slot          integer not null check (slot between 0 and 8),
  redemption_id text not null,
  primary key (org_id, learner_id, slot),
  unique (org_id, redemption_id),
  foreign key (org_id, learner_id) references learner (org_id, id),
  foreign key (org_id, redemption_id) references reward_redemption (org_id, id)
);

do $$
declare t text;
begin
  foreach t in array array['reward_item', 'reward_redemption', 'garden_plot'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy %I on %I using (org_id = ogc_current_org()) with check (org_id = ogc_current_org())', t || '_tenant', t);
    execute format('revoke all on %I from public', t);
  end loop;
end $$;
grant select, insert on reward_item to ogc_app;
grant update (name, emoji, price, stock, active) on reward_item to ogc_app;
grant select, insert on reward_redemption to ogc_app;
grant update (status, decided_by, decided_at) on reward_redemption to ogc_app;
grant select, insert, delete on garden_plot to ogc_app;
