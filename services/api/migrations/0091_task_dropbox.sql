-- SP-3 (owner 30/12): whether a ManageBac task takes an online hand-in (its dropbox). A task past
-- its due date with a dropbox and nothing handed in is "past due"; without one (paper, in class)
-- it is only "no online hand-in". Read from ManageBac's coursework from the next read on.
alter table k12_task add column dropbox boolean not null default false;
