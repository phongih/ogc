# Pilot directory (OGC-ADR-046 / -047)

The pilot's real organization, centers, people and classes live in **one private JSON file on
VM 2** — `/etc/ogc/pilot-directory.json`, root-only `0600`. It holds real names and e-mails
(children's included): it is **never committed** (`.gitignore` refuses `pilot-directory*.json`)
and never pasted into a chat or a ticket.

`directory.mjs` validates it and generates, from that single source:

| Command | Output | Applied by |
|---|---|---|
| `check` | validation report | — |
| `kernel` | SQL for the IIOS kernel: org mapping, persons, principals, role grants, learners, enrollments, guardian links | `bootstrap` on the IIOS cluster (port 5433, db `dak`) |
| `ogc` | SQL for the OGC database: centers, courses, teachers, learners, classes, rosters, staff, guardian links | the owner role (`DATABASE_URL_MIGRATE`) |
| `iios` | SQL for the IIOS database: the guardian consent text (its hash goes into the kernel) | the IIOS role (`IIOS_MOCK_DATABASE_URL`) |
| `invites` | `node dist/invite.mjs …` lines, one per person with an e-mail | root, in the IIOS service dir, env loaded |

Start from `example-directory.json` (invented people). Fields:

- `org`: `id` (a **new** UUID — not a `00000000-0000-4000-8000-…` staging id), `name`,
  `kernelRole` (`iios_app_o_alpha` or `iios_app_o_beta`: the kernel has exactly two org logins;
  production maps one of them to the pilot org).
- `people[]`: `id` (label, `[a-z0-9-]`, becomes the IIOS principal id), `person` (which human —
  two principals of the same human share it), `role` (`admin` · `staff` · `teacher` · `learner`
  · `guardian`), `name`, `email` (the Google account; optional for learners who do not sign in).
  Guardians add `learners[]`, `verifiedBy` (an admin/staff of **another** person) and `evidence`
  (how they were verified — no personal data).
- `centers[]`, `courses[]`, `classes[]` (`center`, `teacher`, `course`, `learners[]`).
- `consent`: `version` and `file` (path relative to the directory file) — the guardian consent
  text agreed with counsel. Guardians read it on the **Consent** page and agree per child; a
  learner can sign in only after that (ADR-047 §6). Never edit a published version: publish a new
  `version` (the SQL refuses a changed text under an old version).

Rules the tool enforces: at most **15 learners** (ADR-046); **one e-mail per person** (a Google
account signs in as one principal per org — an owner who is also a parent needs a second Google
account for the parent role); **D-14** — a guardian link must be verified by a different natural
person (checked again inside the kernel SQL transaction); every teacher and learner has a class.

```bash
# on VM 2, as root (the file never leaves the VM)
R=/opt/ogc-platform/current
node $R/ops/pilot/directory.mjs /etc/ogc/pilot-directory.json check
node $R/ops/pilot/directory.mjs /etc/ogc/pilot-directory.json kernel  > /root/pilot-kernel.sql
node $R/ops/pilot/directory.mjs /etc/ogc/pilot-directory.json ogc     > /root/pilot-ogc.sql
node $R/ops/pilot/directory.mjs /etc/ogc/pilot-directory.json invites > /root/pilot-invites.sh
chmod 600 /root/pilot-*.sql /root/pilot-invites.sh
```

Applying them is part of the production cut-over (OGC-DEPLOY-003): the kernel is re-provisioned
without the synthetic seed, the OGC database is new and never seeded (ADR-046 F2).
