# Miniprogram Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Improve page-switch smoothness for the high-frequency mini program pages without changing product behavior.

**Architecture:** Keep the current page structure. Add a tiny pure utility for stable list keys and refresh throttling, then apply it to hot pages with minimal edits.

**Tech Stack:** WeChat Mini Program JavaScript, CommonJS modules, existing Node assertion scripts.

---

### Task 1: Shared Performance Helper

**Files:**
- Create: `miniprogram/utils/page-perf.js`
- Test: `tests/page-perf.test.js`

- [ ] Write a Node assertion test for stable item keys, refresh keys, and TTL refresh skipping.
- [ ] Run `node tests/page-perf.test.js` and confirm it fails because `page-perf.js` does not exist.
- [ ] Implement `stableId`, `makeRefreshKey`, and `shouldSkipRefresh`.
- [ ] Run `node tests/page-perf.test.js` and confirm it passes.

### Task 2: Wrong List Smoothness

**Files:**
- Modify: `miniprogram/pages/wrong/wrong.js`
- Modify: `miniprogram/pages/wrong/wrong.wxml`

- [ ] Use `page-perf` to skip duplicate cloud refreshes when subject and grade are unchanged within a short TTL.
- [ ] Query only fields needed by the list view.
- [ ] Add stable `item.uid` values for WXML keys.
- [ ] Change `wx:key` from object identity to `uid`.
- [ ] Run `node tests/page-perf.test.js`.

### Task 3: Detail First Paint

**Files:**
- Modify: `miniprogram/pages/detail/detail.js`

- [ ] Set the base item data immediately after the cloud document is fetched.
- [ ] Resolve local cached image paths asynchronously and update only image-related fields afterward.
- [ ] Load siblings without blocking first paint.
- [ ] Run `node tests/page-perf.test.js`.

### Task 4: Home And Analysis Refresh

**Files:**
- Modify: `miniprogram/pages/home/home.js`
- Modify: `miniprogram/pages/analysis/analysis.js`

- [ ] Load home books, paper records, and unread cloud count in parallel after local user data is shown.
- [ ] Avoid duplicate first-load fetches in analysis caused by `onLoad` followed by first `onShow`.
- [ ] Run JSON parse verification for app and package configs.

### Task 5: Final Verification

**Files:**
- Test commands only.

- [ ] Run `node tests/page-perf.test.js`.
- [ ] Run `node tests/grade.test.js`.
- [ ] Run `node tests/cloud-getall.test.js`.
- [ ] Run JSON parse verification for `package.json`, `project.config.json`, `project.private.config.json`, and `miniprogram/app.json`.
- [ ] Report remaining issues that still require WeChat DevTools or real-device validation.
