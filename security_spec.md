# Meridian BMS Security Specification

## 1. Data Invariants
- Every business document resides strictly under `/organizations/{orgId}/...` for hard tenant isolation.
- Cross-organization reads and writes are impossible because every subcollection rule verifies active membership in `/organizations/{orgId}/members/$(request.auth.uid)`.
- Organization creators must atomically create their own `/members/{uid}` document with `role: 'admin'` (`getAfter`).
- Non-admin users cannot elevate their own `role`, `status`, or `permissions` fields.
- Confidential employee PII and salary records live in `/employees/{employeeId}/private/payroll`, isolated from general employee directory profiles and restricted exclusively to `admin` or authorized HR managers.
- `payrollRuns` are strictly restricted to `admin` role members.
- `auditLogs` and `stockMovements` are append-only (no `update` or `delete` from client SDKs).
- `aiProposals` cannot transition out of `approved` or `rejected` once reviewed (except by admin correction).
- All timestamp fields (`createdAt`, `updatedAt`) on creation/update must match `request.time`.
- All path variables and foreign IDs pass `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
- Bootstrapped platform admin (`humphreypatrick269@gmail.com`) is verified strictly alongside `request.auth.token.email_verified == true`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Cross-tenant read**: Authenticated user in Org A attempts `get` on `/organizations/org-b/transactions/tx-1` -> `PERMISSION_DENIED`.
2. **Self-role escalation**: Employee in Org A calls `update` on `/organizations/org-a/members/{ownUid}` setting `role: 'admin'` -> `PERMISSION_DENIED`.
3. **Unverified email write**: User with `email_verified: false` calls `create` on `/organizations/org-a/transactions/tx-2` -> `PERMISSION_DENIED`.
4. **Shadow field injection**: Manager creates transaction with extra field `isApproved: true` -> `PERMISSION_DENIED`.
5. **Identity spoofing**: Member creates transaction with `createdBy: 'other-user-uid'` -> `PERMISSION_DENIED`.
6. **Negative amount injection**: Member creates transaction with `amount: -500` -> `PERMISSION_DENIED`.
7. **Employee reading payroll run**: Member with `role: 'employee'` lists `/organizations/org-a/payrollRuns` -> `PERMISSION_DENIED`.
8. **Employee reading coworker PII**: Member with `role: 'employee'` reads `/organizations/org-a/employees/emp-1/private/payroll` -> `PERMISSION_DENIED`.
9. **Tampering with audit log**: Admin attempts `delete` or `update` on `/organizations/org-a/auditLogs/log-1` -> `PERMISSION_DENIED`.
10. **Forged client timestamp**: Member creates invoice with `createdAt: Timestamp(2020-01-01)` -> `PERMISSION_DENIED`.
11. **Path ID poisoning**: Member creates product at `/organizations/org-a/products/${'a'.repeat(500)}` -> `PERMISSION_DENIED`.
12. **Terminal state bypass**: Member updates `aiProposals/p-1` after status is already `approved` -> `PERMISSION_DENIED`.
