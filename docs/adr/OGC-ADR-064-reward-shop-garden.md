# OGC-ADR-064: The reward shop and the garden

- Status: accepted (owner, 21/12/2026), step R-1
- Context: OGC derives XP, levels, streaks and badges from learning evidence (ADR on gamification,
  24/11) but learners could not spend anything. EduOS's Learning World has points, a shop and a
  garden that grows with each adventure; the owner wants the same.

## Decision

1. **Points are the learner's XP** — still derived from evidence, never given by hand — minus what
   they spent. A cancelled gift is refunded by its status; nothing is ever deducted from XP.
2. **The shop** (`reward_item`, migration 0030) is the school's: garden things (the learner's at
   once) and gifts (asked for, then handed over or cancelled at the center; optional stock).
   Staff with `rewards:manage` add, price and hide items; a starter set (Vietnamese names) is one
   click. Purchases are `reward_redemption` rows, keeping name, emoji and price as bought.
3. **The garden**: a plant for each course the learner has (class or given) — seed, sprout, bud,
   flower when finished — and 9 plots (`garden_plot`) holding the garden things bought.
4. **Who**: learners buy and plant for themselves; a guardian sees each linked child's garden and
   points (read-only); teachers see none; any staff member may hand a gift over.
