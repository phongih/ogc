-- Owner 24/12: SNA teaches AP courses (College Board) to students who choose them as a second
-- pathway, and AP may grow: AP is a programme of its own (preset us_ap). The ManageBac import puts the
-- AP courses ManageBac lists under "hs" into it (OGC-ADR-090).
alter table k12_programme drop constraint k12_programme_preset_check;
alter table k12_programme add constraint k12_programme_preset_check check (preset in (
  'ib_pyp', 'ib_myp', 'ib_dp', 'gdpt_primary', 'gdpt_lower', 'gdpt_upper', 'cambridge', 'other',
  'us_ca', 'cambridge_primary', 'cambridge_lower', 'cambridge_igcse', 'cambridge_alevel', 'integrated',
  'us_ap'));
