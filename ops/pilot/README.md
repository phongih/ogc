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

## A new organization from the wizard (OGC-ADR-051)

A platform admin (`OGC_PLATFORM_ADMINS` in the API env) prepares the organization in **Setup →
Open a new organization** and submits it. The web app never provisions an organization, because
that needs a kernel login, which is an operator step. On VM 2, as root:

```bash
R=/opt/ogc-platform/current
D=<draft id shown on the submitted page>
sudo -u postgres psql -d <ogc db> -Atc \
  "select row_to_json(d) from setup_draft d where id = '$D' and kind = 'org' and state = 'submitted'" > /root/org-draft.json
chmod 600 /root/org-draft.json
node $R/ops/pilot/org-from-draft.mjs /root/org-draft.json check
node $R/ops/pilot/org-from-draft.mjs /root/org-draft.json kernel --kernel-role <FREE login> > /root/org-kernel.sql
node $R/ops/pilot/org-from-draft.mjs /root/org-draft.json ogc     > /root/org-ogc.sql
node $R/ops/pilot/org-from-draft.mjs /root/org-draft.json invites > /root/org-invites.sh
chmod 600 /root/org-*.sql /root/org-invites.sh
```

- **Kernel login.** The kernel has exactly two organization logins. Use the one that is **not**
  serving the pilot. The kernel SQL starts with a guard: it refuses a login that already serves
  another organization with people.
- **What it creates.** The new org id is derived from the draft, so every command and every
  re-run agree. The tool creates one admin (`adm-…`, with the Google e-mail entered in the
  wizard), the first center with its details and rooms, the brand, the public link and the
  default background. It then marks the draft **done**.
- **Before the new organization can sign in** (multi-organization sign-in, ADR-052):
  1. Apply the generated SQL:
     - `/root/org-kernel.sql` as bootstrap, on port 5433, db `dak`;
     - `/root/org-ogc.sql` as the owner role (`DATABASE_URL_MIGRATE`).
  2. Give IIOS keys for that kernel login, keeping the pilot on its own login:
     ```bash
     sudo env OGC_IIOS_ORG_ALPHA=<pilot org id> OGC_IIOS_ORG_BETA=<new org id> bash $R/ops/iios/provision-keys.sh
     sudo systemctl restart ogc-iios
     ```
     (Swap ALPHA and BETA if the pilot is on beta.)
  3. Run the invite line in `/root/org-invites.sh` from the IIOS service directory, with its env
     loaded.

  The first admin then signs in with Google. An account that belongs to both organizations is
  asked to choose.

## The OGC Platform organization (OGC-ADR-056)

Super admins work in an organization of their own, "OGC Platform": OGC's business, organizations,
support and monitoring. School admins work in their school's organization. The platform
organization has admins only: no centers, courses, classes or learners.

1. Write `/etc/ogc/platform-directory.json` (root, 0600):
   - `org`: a **new** UUID, a name, `"kernelRole": "iios_app_o_platform"` and `"platform": true`;
   - `people`: one admin per super admin, with a label that differs from their school label
     (e.g. `phong-super`) and their Google e-mail;
   - `centers`, `courses` and `classes`: empty.
2. Add the kernel login, then load the directory:
   ```bash
   R=/opt/ogc-platform/current
   P=<platform org id>
   sudo bash $R/ops/iios/add-org-login.sh platform "$P"
   node $R/ops/pilot/directory.mjs /etc/ogc/platform-directory.json check
   node $R/ops/pilot/directory.mjs /etc/ogc/platform-directory.json kernel  > /root/platform-kernel.sql
   node $R/ops/pilot/directory.mjs /etc/ogc/platform-directory.json ogc     > /root/platform-ogc.sql
   node $R/ops/pilot/directory.mjs /etc/ogc/platform-directory.json invites > /root/platform-invites.sh
   ```
   Apply the kernel SQL as bootstrap and the OGC SQL as the owner role, then run the invite line.
   Restart `ogc-iios`.
3. In `api.env`, set `OGC_PLATFORM_ORG_ID` and `OGC_PLATFORM_ORG_NAME`. Point `OGC_SEPAY_ORG_ID`
   at the platform organization too, then move OGC's business data there (see ADR-056).
