---
name: verify-babel
description: Verify changes to Babel's Replay, renderer, parser contract, application flows or review tooling with its maintained offline and browser commands, retaining exact evidence and coverage limits.
---

# Verify Babel

Read the repository's AGENTS.md for behavior contracts and the verification
command map. This skill routes verification; it does not define another contract
or roadmap.

## Launch and Doctor

When diagnosing environment problems, `npm run verify:doctor` checks Node 24, installed lock versions, required
browser ownership, corpus inputs and Chromium/WebKit availability. Doctor starts
no server and proves prerequisites only. Repair its concrete failures before
running the affected gate. Use the project's existing locked dependencies.

Browser tests start isolated local servers and disposable contexts themselves.
For manual app inspection, reuse a suitable existing server or retain the session
ID of one you start. Artifact capture needs an already running loopback app. Never
use the user's browser-local Tree Bank for test seeding. Provider execution is a
separate task; these verification commands do not require fresh parses.

## Drive the affected workflow

Follow the local stopping rules in `AGENTS.md`. Select the check by the
mechanism changed in this task. For local UI work, inspect the affected
view and run only the relevant named case. For save or recovery work,
exercise the specific user path. A fixture setter alone cannot prove it.

Reserve complete suites and heavy gates for the conditions in `AGENTS.md`.
A focused run proves only the named cases. Confirm they ran, and never
report a filtered result as full coverage. Subagents follow the repository's
server and browser restrictions.

## Evidence

Retain named receipts and failed captures outside the worktree. The browser runner
records its executed denominator; the corpus comparator records exact inputs,
source identities and exceptions; capture records actual painted/camera frames
and raw payloads. Include those paths when reporting results.

Prove a new guard catches the old defect or a controlled bad result. Keep useful
positive and unrelated controls. Distinguish parser warnings from fatal failures,
offline geometry from native painting, a fixed-size test viewport from a real
fullscreen window, and a prerequisite check from a user-flow check. Native Chrome
grants fullscreen only to the active tab. Report unverified coverage rather than
extrapolating from passing counts.

## Cleanup

Await owned browser/context and server shutdown on success and failure. Confirm
owned shell sessions exited. Preserve user-owned processes, storage and existing
dirty work. Update the existing roadmap or canonical docs only where the changed
workflow needs it; keep run-specific evidence outside the worktree.
