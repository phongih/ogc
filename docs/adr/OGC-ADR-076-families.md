# OGC-ADR-076: Families with several children

- Status: accepted (owner, 23/12/2026), step GU-1
- Context: a parent could be linked to children only when the parent was created. A parent who is
  already in the directory could not claim a second child, and a new learner could not be given
  an existing parent.

## Decision
- **Directory:** a new request kind `claim_guardian {guardian, learners}`. An existing parent
  claims more children. IIOS migration 0010 allows the kind.
  - The worker checks that the guardian is a parent principal and that the learners exist (at
    most 15).
  - It writes claims, as `add_person` does for a new parent. Each claim then waits for another
    staff member to verify it (D-14); nothing about the child is visible to the parent before that.
- **Members page:**
  - **Adding a learner** can bring a parent in the same step: "Later", "A parent already here (a
    sibling's)", or "A new parent" (name and Google e-mail). The requests are queued in order:
    first the learner, then the claim or the new parent with that learner.
  - **A parent's card:** "+ Add a child" lets staff pick children already at the center, or name a
    new child.
  - **A learner's card:**
    - "+ Link a parent" (or "Link another parent"), with an existing or a new parent;
    - the card shows the child's siblings.
  - **Needs attention:** one line per parent. "Verify all (n)" verifies all of that parent's
    waiting children with one check, still by a staff member who is not that parent.
- **Unchanged:** each child still needs a parent's consent (ADR-050); the 15-learner cap; e-mail
  uniqueness. The parent pages already handle several children (a child picker or one list for
  all).
