# OGC-ADR-056: The OGC Platform organization — Super Admin vs School Admin

- Status: accepted (owner, 20/12/2026)
- Supersedes: the "platform admin = OGC_PLATFORM_ADMINS who is an org admin" rule of ADR-051/053
  once the platform organization exists

## Context

The owner was the pilot school's admin **and** the platform admin. OGC's business pages,
"open an organization" and the IIOS console therefore sat in the school's menu, and OGC's business
data was stored in the school's organization. The owner asked on 20/12 to separate Super Admin
from School Admin, and chose:

| Question | Decision |
|---|---|
| How far apart | **An organization of its own, "OGC Platform"** |
| Super admin does | OGC business · open & manage organizations · support schools (read-only) · system monitoring |
| School admin keeps | Members, classes, setup (centers), **Access**; the **IIOS console** moves to super admins |

## Decision

1. **A third organization login in the kernel.** The kernel ships `iios_app_o_alpha` and
   `iios_app_o_beta`, and its guard requires each `iios_app_o_*` login to be mapped and a plain
   member of `iios_app`. `ops/iios/add-org-login.sh NAME ORG` adds one more login
   (`iios_app_o_platform`) in one bootstrap transaction. It then checks that the login connects
   and fails closed, and that the guard reports nothing. It adds the organization to the IIOS
   env and keeps the others.
2. **The platform organization holds admins only**: no centers, courses or classes. The directory
   tool accepts `"platform": true`. A super admin uses a label of its own (e.g. `phong-super`).
   The same Google account may belong to a school as well; sign-in then asks which organization
   to enter (ADR-052).
3. **Who is a super admin:** an org admin of `OGC_PLATFORM_ORG_ID`. When it is set,
   `OGC_PLATFORM_ADMINS` no longer makes a school admin a platform admin. When it is unset, the
   earlier rule stays, so nothing breaks before the switch.
4. **Super admin pages** (the only menu in the platform organization; school pages redirect there):
   - *Trường & tổ chức*: every school OGC knows of, as counts (centers, classes, courses,
     teachers, learners, staff, invoices, last activity, whether tuition transfers are set up).
     Each school is read in its own scope, so no row of learner, parent or payment data leaves a
     school.
   - *Support view*: the school's centers (name, address, classes and rooms).
   - *Kinh doanh OGC*.
   - *Mở tổ chức*.
   - *Giám sát hệ thống*: the IIOS console plus system state (environment, IIOS directory, kernel
     organizations, database latency, uptime, secrets key, SePay).
5. **School admins** no longer see the IIOS console (`/v1/iios/status` refuses them) or the
   business pages. They keep Access (per-member access policies).
6. **Moving OGC's data.** `ops/pilot/move-business-to-platform.sql`, run once as the postgres
   superuser, moves plans, customers, OGC invoices, OGC bank transfers, payment settings and the
   organization-wizard drafts from the school to the platform organization. It is one
   transaction, refuses if the platform already has business data, and checks the relations
   after the move. Center wizards, tuition and audit history stay with the school.
   `OGC_SEPAY_ORG_ID` then points at the platform organization.

## Consequences

- The kernel now has three organization logins. A further school needs another
  `add-org-login.sh` run.
- Super admins cannot change a school's data. Support is read-only by design. Acting inside a
  school needs a school account.
