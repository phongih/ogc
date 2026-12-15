# OGC-ADR-049 — User management from the UI (queue + worker)

Status: accepted (owner decision 2026-12-15)
Relates to: ADR-046 (pilot), ADR-047 (sign-in), the pilot directory tool (ops/pilot)

## Decision

- The Org Admin manages members and classes in the Platform UI. The web side (API, IIOS) only
  **queues** structural changes in the IIOS database (`iios_directory_request`).
- A **worker** on VM 2 (`dist/directory-worker.mjs`, systemd timer, once a minute) — the only process
  holding the kernel's `bootstrap` password — re-validates each request against the current state
  (≤ 15 learners, one e-mail per principal, unique ids, references exist) and applies it with the
  same SQL builders as the pilot directory tool (`ops/pilot/provision.mjs`): kernel → OGC → IIOS.
- **Guardian verification** is not queued: a staff member clicks *Verify* and IIOS calls the kernel's
  `authz.verify_guardian_link` bound as that staff member, so D-14 is enforced by the kernel itself.
  Only then is the link mirrored into OGC (queued `link_guardian_ogc`); until then the guardian sees
  nothing of the child.
- Deactivating a person ends their kernel grants, assignments and guardian links and removes their
  sign-in; the principal stays for history.

Slices: U1 queue + worker (this PR) · U2 API/IIOS routes · U3 UI.
