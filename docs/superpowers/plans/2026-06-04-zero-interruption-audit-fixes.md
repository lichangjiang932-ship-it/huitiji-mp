# Zero-Interruption Audit Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining audit gaps while keeping AI usage zero-interruption and triggered only by explicit user actions.

**Architecture:** Make privacy acceptance the single global gate for all cloud behavior, then align agreement text and policy version with that rule. Add focused helpers for retryable feedback, profile synchronization, persistent multi-page drafts, and paper caching so each reliability concern can be tested independently.

**Tech Stack:** WeChat Mini Program JavaScript, WeChat Cloud Development, CommonJS, node-style `assert` tests.

---

### Task 1: Global Privacy Gate And Agreement Consistency

**Files:**
- Modify: `miniprogram/app.js`
- Modify: `miniprogram/utils/cloud.js`
- Modify: `miniprogram/utils/streak.js`
- Modify: `miniprogram/pages/home/home.js`
- Modify: `miniprogram/components/privacy-modal/index.js`
- Modify: `miniprogram/utils/contact.js`
- Modify: `miniprogram/packageHelp/agreement/agreement.js`
- Modify: `miniprogram/packageHelp/faq/faq.js`
- Modify: `miniprogram/packageHelp/tutorial/tutorial.js`
- Modify: `AGENTS.md`
- Modify: `docs/DATA_FLOW.md`
- Modify: `docs/SMOKE_TEST.md`
- Modify: `docs/DEPLOY_CHECKLIST.md`
- Modify: `cloudfunctions/SCHEMA.md`
- Create: `tests/zero-interruption-privacy-gate.test.js`

- [ ] **Step 1: Write the failing privacy gate and wording test**

```js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const app = read('miniprogram/app.js');
const cloud = read('miniprogram/utils/cloud.js');
const home = read('miniprogram/pages/home/home.js');
const contact = read('miniprogram/utils/contact.js');
const agreement = read('miniprogram/packageHelp/agreement/agreement.js');

assert.ok(/enableCloudAfterPrivacy/.test(app));
assert.ok(/privacy_required/.test(cloud));
assert.ok(home.indexOf('_privacyAgreed()') < home.indexOf('Streak.dailyCheckin()'));
assert.ok(/POLICY_VERSION:\s*4/.test(contact));
assert.ok(/主动使用|主动点击/.test(agreement));
assert.ok(!/单独勾选|关闭 AI 授权|撤回第三方 AI 授权/.test(agreement));
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/zero-interruption-privacy-gate.test.js`

Expected: FAIL because the global enable path, policy version, and updated wording are missing.

- [ ] **Step 3: Implement the global privacy gate**

Add an idempotent `enableCloudAfterPrivacy()` method in `app.js` that initializes cloud,
sets `cloudReady`, initializes the session, and flushes pending reports only after
`_readPrivacyAgreed()` returns true. Keep `cloudReady` false before consent.

Update `utils/cloud.js` to reject `ready`, `callRaw`, database access, and upload attempts
with:

```js
function privacyError() {
  const err = new Error('请先阅读并同意隐私协议');
  err.code = 'privacy_required';
  return err;
}
```

Move the home page privacy check before `Streak.dailyCheckin()` and `VipCache.getVipQuick()`.
Make streak cloud sync return early unless `getApp().globalData.privacyAgreed === true`.

- [ ] **Step 4: Align policy storage and all user-facing documentation**

Set `POLICY_VERSION` to `4` and `EFFECTIVE_DATE` to `2026-06-04`. Stop writing
`ageGroup` and `aiConsent` from the privacy modal and home agreement callback. Replace
all separate-consent and settings-withdrawal wording with:

```text
当您主动使用 AI 讲题、AI 出题、试题提取或 AI 复习方案时，相关错题内容会发送至第三方 AI 服务，仅用于生成本次结果。
```

Update project guidance and release documents to match the same rule.

- [ ] **Step 5: Run the focused test**

Run: `node tests/zero-interruption-privacy-gate.test.js`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add AGENTS.md docs cloudfunctions/SCHEMA.md miniprogram/app.js miniprogram/utils/cloud.js miniprogram/utils/streak.js miniprogram/pages/home/home.js miniprogram/components/privacy-modal/index.js miniprogram/utils/contact.js miniprogram/packageHelp/agreement/agreement.js miniprogram/packageHelp/faq/faq.js miniprogram/packageHelp/tutorial/tutorial.js tests/zero-interruption-privacy-gate.test.js
git commit -m "fix(privacy): enforce zero-interruption agreement gate"
```

### Task 2: Restore Correct Review Scheduling

**Files:**
- Modify: `miniprogram/utils/review-scheduler.js`
- Modify: `miniprogram/pages/detail/detail.js`
- Create: `tests/review-still-practicing.test.js`

- [ ] **Step 1: Restore the failing regression test from the approved branch behavior**

The test must assert:

```js
const retry = scheduler.refreshReviewPlan(item, false);
assert.strictEqual(retry.practiced, item.practiced);
assert.ok(retry.nextReviewAt);

const learned = scheduler.refreshReviewPlan(item, true);
assert.strictEqual(learned.practiced, item.practiced + 1);
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/review-still-practicing.test.js`

Expected: FAIL because `refreshReviewPlan` ignores correctness.

- [ ] **Step 3: Implement correctness-aware scheduling**

Use `refreshReviewPlan(item, correct)` in the scheduler and pass `correct` from
`detail.js`. A false result must preserve `practiced`, schedule a near-term retry, and
must not produce a mastered label or badge.

- [ ] **Step 4: Run the focused test**

Run: `node tests/review-still-practicing.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add miniprogram/utils/review-scheduler.js miniprogram/pages/detail/detail.js tests/review-still-practicing.test.js
git commit -m "fix(review): keep still-practicing items in retry stage"
```

### Task 3: Retry Feedback With Screenshots

**Files:**
- Modify: `miniprogram/utils/report-queue.js`
- Modify: `miniprogram/packageHelp/report/report.js`
- Modify: `miniprogram/app.js`
- Create: `tests/report-image-retry.test.js`

- [ ] **Step 1: Write the failing retry test**

The test must load the report queue helper and assert that a queued item can represent:

```js
{
  reason: '功能异常',
  images: [
    { localPath: '/tmp/a.jpg', fileID: '' },
    { localPath: '', fileID: 'cloud://env/report/openid/b.jpg' }
  ]
}
```

It must also statically assert that `flushPendingReports()` uploads missing local paths
and writes `images: fileIDs` into the report document.

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/report-image-retry.test.js`

Expected: FAIL because pending replay currently drops all images.

- [ ] **Step 3: Implement normalized queue entries and replay**

Add queue normalization so legacy `localImages` entries remain compatible. When a
submission partially uploads images but cannot add the report document, queue both the
local path and any successful file ID. During replay, upload only missing file IDs,
persist the report with `images`, and retain the queue entry on failure.

- [ ] **Step 4: Run the focused test**

Run: `node tests/report-image-retry.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add miniprogram/utils/report-queue.js miniprogram/packageHelp/report/report.js miniprogram/app.js tests/report-image-retry.test.js
git commit -m "fix(report): preserve screenshots across retry"
```

### Task 4: Synchronize Profiles And Clean Replaced Avatars

**Files:**
- Create: `miniprogram/utils/profile-sync.js`
- Modify: `miniprogram/pages/profile/profile.js`
- Modify: `miniprogram/packageMore/profile-edit/profile-edit.js`
- Modify: `miniprogram/app.js`
- Modify: `cloudfunctions/setProfile/index.js`
- Create: `tests/profile-sync-avatar.test.js`

- [ ] **Step 1: Write the failing profile synchronization test**

The test must assert that:

```js
assert.ok(/profile-sync/.test(profilePage));
assert.ok(/profile-sync/.test(profileEditPage));
assert.ok(/deleteFile/.test(setProfileCloudFunction));
assert.ok(/typeof event\[k\] === 'string'/.test(setProfileCloudFunction));
```

It must also verify the cloud merge checks field presence rather than rejecting empty
strings.

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/profile-sync-avatar.test.js`

Expected: FAIL because first login does not sync and old avatars are not deleted.

- [ ] **Step 3: Implement shared profile synchronization**

Create `profile-sync.js` with helpers to upload a temporary avatar, build a white-listed
patch including empty strings, call `setProfile`, and store a pending patch on failure.
Use it from first login and profile edit. Flush the pending patch after session
initialization.

- [ ] **Step 4: Implement avatar replacement cleanup**

In `setProfile`, capture the previous owned avatar, update the profile, then best-effort
delete the previous file when it differs from the new avatar. Accept `avatar: ''` to
clear the field.

- [ ] **Step 5: Run the focused test**

Run: `node tests/profile-sync-avatar.test.js`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add miniprogram/utils/profile-sync.js miniprogram/pages/profile/profile.js miniprogram/packageMore/profile-edit/profile-edit.js miniprogram/app.js cloudfunctions/setProfile/index.js tests/profile-sync-avatar.test.js
git commit -m "fix(profile): sync login data and clean old avatars"
```

### Task 5: Persist Multi-Page Draft Images And Edit State

**Files:**
- Create: `miniprogram/pages/preview/helpers/draft.js`
- Modify: `miniprogram/pages/shoot/shoot.js`
- Modify: `miniprogram/pages/preview/preview.js`
- Modify: `miniprogram/pages/preview/helpers/rect.js`
- Create: `tests/preview-draft-persistence.test.js`

- [ ] **Step 1: Write the failing draft persistence test**

The test must assert that the draft helper exposes:

```js
persistPages(tempPaths)
loadDraft()
saveDraft(draft)
clearDraft(draft)
```

It must also assert that preview persists `currentPageIdx` and `multiPageRects` on page
switch and lifecycle events.

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/preview-draft-persistence.test.js`

Expected: FAIL because the helper and persistent page copies do not exist.

- [ ] **Step 3: Implement persistent draft storage**

Copy each captured page into `wx.env.USER_DATA_PATH` before saving draft metadata. Store
route context, current page index, and page snapshots. Restore those values on preview
load. Save draft state on page switch, `onHide`, and `onUnload`.

- [ ] **Step 4: Implement cleanup**

When the user saves successfully or explicitly abandons the draft, remove metadata and
persisted files. Do not clear the draft on ordinary process interruption.

- [ ] **Step 5: Run the focused test**

Run: `node tests/preview-draft-persistence.test.js`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add miniprogram/pages/preview/helpers/draft.js miniprogram/pages/shoot/shoot.js miniprogram/pages/preview/preview.js miniprogram/pages/preview/helpers/rect.js tests/preview-draft-persistence.test.js
git commit -m "fix(preview): persist multi-page draft state"
```

### Task 6: Maintain The Offline Paper Cache

**Files:**
- Create: `miniprogram/utils/paper-cache.js`
- Modify: `miniprogram/pages/home/home.js`
- Modify: `miniprogram/packageTool/analysis/analysis.js`
- Modify: `miniprogram/packageTool/print/print.js`
- Modify: `miniprogram/pages/wrong/wrong.js`
- Create: `tests/paper-cache-mirror.test.js`

- [ ] **Step 1: Write the failing paper cache test**

The test must verify merge, replace, remove, and update behavior:

```js
cache.replace([{ _id: 'p1' }]);
cache.merge([{ _id: 'p2' }]);
cache.update('p2', { settings: { answer: true } });
cache.remove('p1');
```

It must also statically assert that successful cloud paper reads call the cache helper.

- [ ] **Step 2: Run the test and verify it fails**

Run: `node tests/paper-cache-mirror.test.js`

Expected: FAIL because no canonical paper cache helper exists.

- [ ] **Step 3: Implement and wire the cache helper**

Use `_id` or `id` as the stable key. Complete unfiltered reads replace the cache;
filtered or limited reads merge into it. Delete and settings update paths modify the
same cache.

- [ ] **Step 4: Run the focused test**

Run: `node tests/paper-cache-mirror.test.js`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add miniprogram/utils/paper-cache.js miniprogram/pages/home/home.js miniprogram/packageTool/analysis/analysis.js miniprogram/packageTool/print/print.js miniprogram/pages/wrong/wrong.js tests/paper-cache-mirror.test.js
git commit -m "fix(cache): maintain offline paper mirror"
```

### Task 7: Full Verification And Release Notes

**Files:**
- Modify: `FIX_REPORT.md`

- [ ] **Step 1: Update the fix report**

Document the final zero-interruption rule, the policy version upgrade, and the completed
reliability fixes. Keep `ENTITY_NAME` listed as an unresolved release-time operational
requirement.

- [ ] **Step 2: Run the full test suite**

Run: `$env:Path = 'C:\Program Files\Git\bin;' + $env:Path; npm test`

Expected: all node-style test files pass with lint and sync checks clean.

- [ ] **Step 3: Run whitespace and status checks**

Run: `git diff --check`

Expected: no whitespace errors.

Run: `git status --short`

Expected: only intentional implementation files plus the user's existing untracked
`MULTILENS_REVIEW_V2.md`.

- [ ] **Step 4: Commit**

```bash
git add FIX_REPORT.md
git commit -m "docs: record zero-interruption audit fixes"
```
