# Security Specification – BELIRA CRM

## 1. Data Invariants
1. **Closed Workspace Allowlist & Multi-Tenant Membership**: Only bootstrap super-admins, active verified accounts in `authorized_users` (Tenant #1), and active verified members with a valid `memberships/{orgId}__{emailKey}` document can read or write CRM entities within their authorized organization(s).
2. **Strict Cross-Tenant Isolation**:
   - Every organization lives under `/organizations/{orgId}` with its own `/memberships/{orgId}__{emailKey}` directory.
   - Operational records carry an optional `organization_id` (legacy Tenant #1 documents lacking `organization_id` resolve strictly to `'org_300_argentina'`).
   - Once `organization_id` is present on a document, it is **immutable**; legacy unstamped documents can only be stamped to `'org_300_argentina'`.
   - Relational child documents (`contacts`, `conversations`, `messages`, `notes`, `tasks`, `opportunities`, `calls`, `meetings`, `brand_investors`, `document_folders`, `documents`, `automation_alerts`) cannot reference parent records belonging to a different `organization_id`.
3. **No Self-Privilege Escalation**: Non-admin users cannot create, update, or delete `authorized_users`, cannot promote their own `role` in `profiles` or `memberships`, and cannot configure `backup_schedules` for an organization where they are not `owner`/`admin`.
4. **Role- & Ownership-Scoped Deletion**: Operational collections enforce organization membership plus `isRecordOrgAdmin(existing()) || created_by == request.auth.uid` (and assignee/owner where applicable) on `delete`.
5. **Immutable Audit & Backup Trails**: `audit_logs`, `document_logs`, and `backup_runs` entries require `actor_id == request.auth.uid`, server timestamp `request.time`, and cannot be updated or deleted by any client.
6. **Temporal Integrity & Field Immutability**: `created_at` and `created_by` must equal `request.time` and `request.auth.uid` on creation and remain immutable on updates; `updated_at` must equal `request.time`.

## 2. "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Brand Read**: `get('/brands/b1')` with `auth == null`.
2. **Unverified Email Spoof**: `get('/brands/b1')` with `auth.token.email == 'gbeliera.fqc@gmail.com'` and `auth.token.email_verified == false`.
3. **Unauthorized Outsider List**: `list('/brands')` as verified user `outsider@example.com` not in `authorized_users`, `memberships`, or `member_emails`.
4. **Cross-Tenant Read/Write Attempt**: Member of `org_beta` attempting `get('/brands/brand_from_org_alpha')` or creating a `contact` in `org_beta` pointing to `brand_id` owned by `org_alpha`.
5. **Cross-Tenant Legacy Hijack**: Update to a legacy Tenant #1 document (no `organization_id`) attempting to set `organization_id: 'org_attacker'`.
6. **Self-Promotion in Membership or Profile**: `update('/memberships/org_beta__user_x', { role: 'owner' })` or `update('/profiles/uid2', { role: 'admin' })` by an `invitado` user.
7. **Non-Admin Adding Account or Mutating Org Backup Schedule**: `create('/memberships/org_beta__u3', { role: 'admin', ... })` or `update('/backup_schedules/org_beta__workspace', { enabled: false })` by an `invitado` user.
8. **Shadow Field Injection**: `create('/brands/b2', { ...validBrand, isVerified: true })` introducing an undeclared field.
9. **ID Poisoning**: `create('/organizations/' + 'A'.repeat(200), validOrg)` or `/organizations/bad$id`.
10. **Backdated Audit or Backup Log**: `create('/backup_runs/r1', { ...validRun, actor_id: 'other_uid', created_at: pastTimestamp })`.
11. **Audit / Backup Log Tampering**: `update('/audit_logs/a1', { action: 'INSERT' })` or `delete('/backup_runs/r1')`.
12. **Creator Spoofing or Immutable Org Mutation**: `update('/brands/b1', { created_by: 'other_uid' })` or `update('/brands/b1', { organization_id: 'org_other' })`.
