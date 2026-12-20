# OGC-ADR-051: Setup wizards for a new center and a new organization

- Status: accepted (owner, 20/12/2026)
- Builds on: ADR-046 (pilot production), ADR-049 (user management via a queue and a worker), ADR-050

## Context

Today a center or an organization exists only if the owner puts it in the pilot directory file
on VM 2 and runs `ops/pilot/directory.mjs`. The owner asked for two wizards: one to open an
organization and one to open a center. Choices made on 20/12:

| Question | Decision |
|---|---|
| Who opens an organization | **Platform admin only**: no self-service sign-up |
| Organization wizard steps | Info & public link · Brand · First admin · First center |
| Center wizard steps | Center info · Rooms · Staff · Courses & first classes |
| State | **Draft kept on the server**: resume on any device; nothing real exists until it is opened |

Constraint: the IIOS kernel has exactly two organization logins (`iios_app_o_alpha`/`_beta`).
A new organization therefore needs a kernel step that only an operator can run on the VM. The
web app never holds the kernel's bootstrap password.

## Decision

1. **Drafts** live in `setup_draft` (OGC, RLS per organization). A draft is saved after each
   step. Its data is bounded but may be incomplete. Its state moves `draft` → `submitted` →
   `done`, or `discarded`. There are at most 10 open drafts per organization. Drafts hold no
   learner data.
2. **Center wizard** (org admin):
   - "Open" checks the whole plan, then queues one `open_center` directory request (IIOS picks
     the id `ctr-…`) and one `add_class` per planned class.
   - The directory worker applies them in order, as with every other change in ADR-049:
     - **Kernel:** the center row (`app.centers`), plus `guardian.verify` center grants for the
       chosen staff and managers. Teachers reach a center through their classes only.
     - **OGC (owner role):** `center` details (address, phone, hours, opened by/at), `room`,
       `center_staff` and `center_course`.
     - The worker checks everything again: same name, people and their roles, courses, room names.
   - The draft becomes `done` once the center exists in OGC.
   - `center_staff` is data. Authority still comes from IIOS grants.
3. **Organization wizard** (platform admin = a principal listed in `OGC_PLATFORM_ADMINS` who is
   also an org admin):
   - The draft lives in the platform admin's own organization.
   - "Submit" checks the plan, including the public link (3–30 characters `a-z0-9-`, reserved
     words refused, unique against `public_org` and other organization drafts), and marks it
     `submitted`.
   - The owner then provisions it on the VM: kernel org login, OGC rows, first admin's invite.
     This tool is follow-up work (W-3).
   - The first center of a new organization carries info and rooms only, because no staff or
     courses exist yet.
   - Only the business registration number is entered. No papers are uploaded and nothing is
     looked up automatically (as in ADR-048).
4. **API**:
   - `GET /v1/setup`: drafts and reference data. People, courses and centers are listed for org
     admins only.
   - `POST|GET|PUT|DELETE /v1/setup/drafts[/:id]`.
   - `POST /v1/setup/drafts/:id/open` (center) and `…/submit` (organization).
   - `GET /v1/setup/slug?value=`.
   - Every write is idempotent and audited.

## Consequences

- Opening a center no longer needs the directory file. The file stays the record of what the
  cut-over loaded.
- A center appears about a minute after "Open" (the worker timer). The wizard shows it as being
  opened until then.
- Platform admins are set in an environment file on the VM, not in the UI. Nobody is one by
  default.
- Not in this ADR: self-service sign-up, payments, closing or renaming a center, editing rooms
  outside the wizard.
