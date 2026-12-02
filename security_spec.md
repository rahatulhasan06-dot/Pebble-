# Firestore Zero-Trust Security Specification (`security_spec.md`)

## 1. Data Invariants & Master Source of Truth
1. **Strict Tenant Isolation**: Every document under `/users/{uid}/vault/*`, `/users/{uid}/threads/{threadId}`, and `/users/{uid}/connections/{connectionId}` belongs exclusively to the authenticated user whose `request.auth.uid == uid` and `request.auth.token.email_verified == true`.
2. **Identity Binding**: Every payload written to `/users/{uid}/...` must carry an inner `uid` field that strictly equals both the path variable `uid` and `request.auth.uid`.
3. **Zero-Knowledge Encryption Enforcement**:
   - `/users/{uid}/vault/sync_meta` only accepts `v == 1`, `iterations == 600000`, bounded `salt` (16..256 chars), `verifierIv` (12..128 chars), and `verifierCt` (16..512 chars).
   - `/users/{uid}/vault/encrypted_profiles` only accepts `profilesJson` (2..450,000 chars) and `activeModelId` (0..160 chars).
   - `/users/{uid}/threads/{threadId}` only accepts encrypted v1 envelopes (`v == 1`, `iv`, `ct` <= 900,000 chars, `workspaceId` <= 80 chars, `id == threadId`) with `hasOnly(['id', 'uid', 'workspaceId', 'v', 'iv', 'ct', 'updatedAt'])`. Plaintext `title` or `messages` fields are strictly rejected.
4. **Topology 3 Non-Sensitive Virtual Connection Metadata**:
   - `/users/{uid}/connections/{connectionId}` stores only non-sensitive metadata (`connectionId == path variable`, `uid`, `provider`, `label`, `defaultModel`, `endpointUrl`, `maskedHint` <= 64 chars, `status`, `updatedAt`). Raw API keys (`apiKey`, `rawApiKey`, `secret`) are rejected by strict `hasOnly()` key allowlisting.
5. **Path Variable Hardening**: Every single-document `get`, `create`, `update`, and `delete` operation validates path variables with `isValidId()` (`size() >= 1 && size() <= 160 && matches('^[a-zA-Z0-9_\\-]+$')`).
6. **Secure List Queries**: `allow list` on `/users/{uid}/threads/{threadId}`, `/users/{uid}/vault/{vaultDocId}`, and `/users/{uid}/connections/{connectionId}` enforces `isVerifiedOwner(uid) && resource.data.uid == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read (`P-01`)**: Authenticated user `user_attacker` attempts `get` on `/users/user_victim/threads/thread_1` -> `PERMISSION_DENIED`.
2. **Unverified Email Write (`P-02`)**: Authenticated user with `email_verified: false` attempts `create` on `/users/{uid}/vault/sync_meta` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Thread (`P-03`)**: Owner sends valid `EncryptedThreadEnvelope` plus `{ "isAdmin": true }` -> `PERMISSION_DENIED` (`hasOnly` violation).
4. **Plaintext Thread Leak (`P-04`)**: Owner attempts to write `{ "id": "t1", "uid": uid, "title": "Plaintext", "messages": [] }` to `/users/{uid}/threads/t1` -> `PERMISSION_DENIED`.
5. **Inner UID Spoofing (`P-05`)**: Owner `user_a` writes to `/users/user_a/threads/t1` with payload `uid: "user_b"` -> `PERMISSION_DENIED`.
6. **Document ID Mismatch (`P-06`)**: Owner writes to `/users/user_a/threads/t1` with payload `id: "t2"` -> `PERMISSION_DENIED`.
7. **Denial-of-Wallet Oversized Ciphertext (`P-07`)**: Owner writes `ct` of length 950,000 chars (> 900,000 max) to `/users/{uid}/threads/t1` -> `PERMISSION_DENIED`.
8. **Path ID Poisoning (`P-08`)**: Owner writes to `/users/{uid}/threads/invalid$id!with*chars` -> `PERMISSION_DENIED`.
9. **Weak PBKDF2 Iteration Downgrade (`P-09`)**: Owner writes `iterations: 1000` (instead of `600000`) to `/users/{uid}/vault/sync_meta` -> `PERMISSION_DENIED`.
10. **Raw API Key Injection in Virtual Connection (`P-10`)**: Owner writes `{ ..., "apiKey": "sk-live-secret" }` to `/users/{uid}/connections/conn_1` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Thread Update (`P-11`)**: Owner updates `updatedAt` on `/users/{uid}/threads/t1` with a string `"not-a-number"` -> `PERMISSION_DENIED`.
12. **Blanket List Query Scraping (`P-12`)**: User `user_attacker` attempts `list` on `/users/user_victim/threads` -> `PERMISSION_DENIED`.
