# FasalProof — Claim Workflow Status Machine

## 1. Separation Principle
Workflow status (`claims.status`) is **completely independent** from supporting checks (`claim_checks`: location, repeated-file, weather, optional AI). A flagged, uncertain, failed, or unavailable check must NEVER block transitions or automatically reject/approve a claim.

## 2. Exact Status Values
| Status | Scope | Meaning |
|---|---|---|
| `Draft` | Client-only (IndexedDB) | Local unsaved/interrupted form + images + UUID. Has NO receipt or tracking code. |
| `Submitted` | Server (D1) | Farm claim + 4 photos persisted on server; tracking code issued. |
| `Under review` | Server (D1) | Officer actively reviewing evidence pairs, checks, and history. |
| `Evidence requested` | Server (D1) | Officer requested clearer/missing replacement photo(s) for specific direction(s). |
| `Inspection required` | Server (D1) | Officer paused desk review for a field inspection visit. |
| `Approval recommended` | Server (D1) | Final demo recommendation state. **Not** an insurer approval, **not** a payout. |

## 3. State Transition Diagram

```text
  [Client Draft]
        |
        | POST /api/claims (4 photos + UUID)
        v
  [Submitted]
        |
        | Officer: Start review (POST /review, remark required)
        v
  [Under review] <-----------------------------------------------+
     |      |                                                    |
     |      +---> [Evidence requested]                           |
     |      |       (Officer: >=1 direction + remark)            |
     |      |       Farmer: POST /evidence (requested dirs) -----+
     |      |
     |      +---> [Inspection required]                          |
     |              (Officer: reason/remark)                     |
     |              Officer: field notes/remark (visit done) ----+
     |
     +---> [Approval recommended]
             (Officer: reason/remark; terminal demo state)
```

## 4. Transition Rules Matrix

| From Status | To Status | Actor | Endpoint | Required Inputs |
|---|---|---|---|---|
| `(none / Draft)` | `Submitted` | Farmer (farm owner) | `POST /api/claims` | Valid farm, `incident_date <= today (Asia/Kolkata)`, cause, 4 photos, UUID |
| `Submitted` | `Under review` | Officer | `POST /api/claims/{id}/review` | Non-empty `remark` |
| `Under review` | `Evidence requested` | Officer | `POST /api/claims/{id}/review` | Non-empty `remark` + `requested_directions` (`>= 1` of N/E/S/W) |
| `Under review` | `Inspection required` | Officer | `POST /api/claims/{id}/review` | Non-empty `remark` |
| `Under review` | `Approval recommended` | Officer | `POST /api/claims/{id}/review` | Non-empty `remark` |
| `Evidence requested` | `Under review` | Farmer (claim owner) | `POST /api/claims/{id}/evidence` | `>= 1` photo matching `requested_directions` |
| `Inspection required` | `Under review` | Officer | `POST /api/claims/{id}/review` | Non-empty `remark` (inspection field notes) |

All other transitions (including `Submitted -> Approval recommended`, `Approval recommended -> *`, or any farmer call to `/review`) are rejected with `403` (wrong role) or `409` (invalid state transition). Every server transition appends an immutable row to `claim_history`.
