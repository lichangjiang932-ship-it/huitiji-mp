# Zero-Interruption Audit Fixes Design

## Goal

Fix the remaining audit findings while preserving the product rule that AI usage is
zero-interruption: there is no age selection, guardian checkbox, or AI authorization
switch. Users agree to the current main privacy agreement once, and third-party AI
processing occurs only after they actively invoke an AI feature.

## Product Rules

1. The current privacy agreement is the only consent gate.
2. AI features do not show an additional consent prompt or settings switch.
3. AI requests are never sent automatically. They are sent only after an explicit user
   action such as AI explanation, AI practice question, AI title extraction, or AI study
   plan generation.
4. Because the AI consent model and agreement text changed materially, the privacy
   policy version must increase and existing users must agree to the new version before
   any cloud processing resumes.
5. Operator identity remains a release-time operational requirement. The code must keep
   blocking placeholder identity values; no fake entity information will be added.

## Privacy And Cloud Gate

Cloud capability must be enabled only after the stored `privacyAgreed.policyVersion`
matches the current policy version.

- `app.js` owns an idempotent `enableCloudAfterPrivacy()` path that initializes cloud,
  marks cloud readiness, initializes the user session, and flushes pending reports.
- Before consent, `cloudReady` remains false and no session, VIP lookup, streak sync,
  database query, upload, or pending report replay may run.
- `utils/cloud.js` rejects cloud operations with a stable `privacy_required` error when
  the current agreement is not accepted.
- Entry pages that support offline display treat `privacy_required` the same as an
  offline condition and render local data only.
- The home page checks the privacy gate before daily check-in or VIP background sync.

## Agreement And AI Behavior

Increase `POLICY_VERSION` and update `EFFECTIVE_DATE` to the implementation date.

The privacy modal, agreement, FAQ, tutorial, smoke test, deployment checklist, schema,
and project guidance must describe the same behavior:

- Users are told that wrong-question content is sent to a third-party AI service only
  when they actively use an AI feature.
- Remove promises about a separate guardian checkbox, AI authorization switch, or
  withdrawing AI authorization from settings.
- Stop writing new `ageGroup` and `aiConsent` values from the privacy flow.
- Historical fields may remain in existing data for compatibility, but they do not
  control AI access.

## Review Scheduling

Restore the approved review behavior from `codex/fix-review-practice-flow`:

- `会了` records a successful review, increments `practiced`, and advances the interval.
- `还要练` records the attempt without incrementing `practiced`, schedules a near-term
  retry, and cannot award a mastered state.
- A regression test must prove both paths.

## Feedback Reliability

Pending feedback must retain screenshots across weak-network retries.

- Queue entries store image references as local path plus optional uploaded file ID.
- A retry uploads only references that do not yet have a file ID, then writes
  `reports.images`.
- If the report record cannot be written, the queue remains for the next retry.
- Pending reports are replayed only after privacy consent.
- Uploaded files that cannot be referenced by a persisted report or queue receive a
  best-effort cleanup.

## Profile Synchronization And Avatar Lifecycle

Profile updates use one shared synchronization path.

- First-login nickname and avatar are synchronized, not only locally displayed.
- Avatar temporary paths are uploaded before being written to the cloud profile.
- Empty strings are valid profile updates so users can clear nickname, region, gender,
  student grade, or avatar.
- Failed cloud synchronization is stored as a pending profile patch and retried after
  the next successful session initialization.
- Cloud profile merge treats a present empty string as authoritative.
- When a new avatar replaces an owned old avatar, the server deletes the old file after
  the profile update succeeds.

## Multi-Page Draft Recovery

Multi-page drafts must survive process recreation.

- Captured pages are copied into `wx.env.USER_DATA_PATH` before the draft is stored.
- The draft stores page paths, route context, current page index, and per-page edit
  snapshots.
- Preview restores the current page and edit snapshots when reopening a valid draft.
- Draft state is persisted when switching pages and when the page hides or unloads.
- Completing or explicitly abandoning the draft removes both storage metadata and the
  persisted image files.

## Offline Paper Cache

`paperList` is a real local mirror instead of a read-only fallback.

- Successful paper list reads merge or replace the cache according to whether the read
  is complete or filtered.
- Paper delete and settings updates update the cache.
- Offline home, documents, print, subject list, and analysis views continue using
  `paperList`.

## Testing

Add node-style regression coverage for:

- Cloud operations and background sync are blocked before current policy consent.
- Policy version and agreement wording match the zero-interruption AI rule.
- `还要练` does not advance review progress.
- Pending feedback retries include image file IDs.
- First-login and profile clearing synchronize correctly; avatar replacement deletes
  the previous owned file.
- Multi-page drafts use persistent paths and restore edit snapshots.
- Successful paper reads maintain `paperList`.

Run `npm test` and `git diff --check` after implementation.

## Out Of Scope

- Adding an AI authorization switch or age-selection flow.
- Filling `ENTITY_NAME`, contact email, or ICP with invented values.
- Redesigning the account/login product model.
- Replacing the existing cloud database architecture.
