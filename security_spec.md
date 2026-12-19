# Security Spec — 灵枢 Agent (Firestore Rules)

## 1. Data Invariants
1. Every document in `agents`, `knowledge`, `conversations`, `messages`, and `runs` must have an immutable `ownerId` strictly equal to `request.auth.uid`.
2. Only authenticated users with verified emails (`request.auth.token.email_verified == true`) may create, update, or delete resources.
3. Creating a `conversations/{conversationId}` document requires the referenced `agentId` to exist in `agents/` and belong to `request.auth.uid`.
4. Accessing or writing `conversations/{conversationId}/messages/{messageId}` requires the parent conversation to exist and belong to `request.auth.uid` (Master Gate).
5. All document IDs (`userId`, `agentId`, `docId`, `conversationId`, `messageId`, `runId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
6. All strings and arrays have hard upper bounds to prevent storage abuse; `enabledTools` uses a static allowlist (`hasOnly`).
7. Timestamps (`createdAt`, `updatedAt`) are strictly validated against `request.time` on write, and `createdAt` is immutable on update.
8. `runs/{runId}` documents are append-only execution logs: immutable once created (no client updates allowed; owner may delete).
9. `users/{userId}` is strictly owner-readable and owner-writable; no email or PII fields are stored or exposed.

## 2. Adversarial Test Matrix ("Dirty Dozen")
1. **Identity Spoofing (Agent Create)**: `ownerId` set to another user's UID -> `PERMISSION_DENIED`.
2. **Email Spoofing (Unverified Write)**: `email_verified: false` creating an Agent -> `PERMISSION_DENIED`.
3. **Shadow Field Injection (Agent Create)**: Extra field `isAdmin: true` -> `PERMISSION_DENIED`.
4. **Cross-Owner List Scraping (Agents)**: Unfiltered `list` query without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
5. **Orphaned Conversation Create**: `agentId` pointing to a non-existent or another user's Agent -> `PERMISSION_DENIED`.
6. **Subcollection Master Gate Bypass**: Creating a message in another user's conversation -> `PERMISSION_DENIED`.
7. **ID Poisoning**: Creating an Agent with a 500-character document ID containing spaces/symbols -> `PERMISSION_DENIED`.
8. **Value Poisoning (Update)**: Updating `name` with a number or 200-char string -> `PERMISSION_DENIED`.
9. **Immutable Field Tampering**: Updating `ownerId` or `createdAt` on an existing Agent -> `PERMISSION_DENIED`.
10. **Client Timestamp Forgery**: Creating a RunLog with a forged past `createdAt` != `request.time` -> `PERMISSION_DENIED`.
11. **Terminal Log Tampering**: Updating an existing `runs/{runId}` record -> `PERMISSION_DENIED`.
12. **Array Exhaustion**: Creating an Agent with `enabledTools` containing 50 entries or unknown tool names -> `PERMISSION_DENIED`.
