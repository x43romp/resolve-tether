# Concepts Brief — Resolve Workflow Integration: "Tether"

**Status note (read first):** This brief was written by the orchestrating session, not by the six requested Goldfish reviewers. The swarm could not be spawned: the `subagent` tool returned `Subagent depth limit reached (1)` for every reviewer (retried once; same result). Per the orchestrator's own rules, a reviewer that never ran did not review, so **none of the six lenses (design, codebase-details, zoom-out, comprehension, implementation-readiness, structural) were actually run**. The findings below are a single-pass, orchestrator-authored analysis grounded in the repo's one reference document (`docs/DaVinci_Resolve_Workflow_Integrations_LLM_Reference.md`). Treat the open-unknown sections as unverified design questions, not settled facts. Do not present this as a multi-reviewer sign-off.

**Target repo:** `/Users/romp/Projects/resolve-tether` (empty except the reference doc)

---

## Overview

**What it is.** An Electron workflow-integration plugin for DaVinci Resolve (macOS + Windows, sandboxed) that keeps a project's media pool self-contained. Resolve's project folder becomes the root. On a configurable interval (plus a manual Scan button), the plugin scans the media pool for clips whose source file lives **outside** the project folder, copies each such file into the project's asset folder, computes a SHA-256 of the copied file, renames the copy to `<first-8-hex>_<filename>`, relinks the clip to the new path, and records hash + original filename + new filename in `tether.json` inside the project folder. `tether.json` also holds ignore paths (relative prefix paths like `Raw/`) that are never copied/renamed/hashed; ignore paths are edited via a settings page in the plugin UI. Duplicates are detected via `tether.json` (same file/hash already recorded → skip copy, just relink). On every scan, stray clips are processed; already-clean clips are left alone. Originals are never deleted. Per-file status is shown in the UI after each scan.

**What it is not.** Not an asset manager. Not a proxy/transcode pipeline. Not a sync tool for the whole project. It is a narrow, idempotent re-linking/tidying pass over the media pool.

**Why it would exist.** A Resolve project is not self-contained: clips point at source files that live in shared storage, external drives, or other machines. Copying media into the project folder (and relinking) makes the project portable and keeps originals untouched. That is the whole value proposition; anything beyond it is scope creep.

---

## Analysis

### The data flow

1. Read the current project's folder path (open unknown **(a)** — not confirmed in the reference).
2. Enumerate the media pool's clips (confirmed: `GetRootFolder()` → `folder.GetClipList()`; clip properties confirmed: `GetClipProperty("File Path")`, `GetClipProperty("Frames")`).
3. For each clip, resolve its source path. Skip if the path is already inside the project folder, or if it matches an ignore prefix.
4. Check `tether.json`: if this file (or its hash) is already recorded, skip the copy and just relink.
5. Copy the file into the asset folder. Compute SHA-256 of the copied file. Rename to `<first-8-hex>_<filename>`.
6. Relink the clip to the new path (open unknown **(b)** — only `LinkProxyMedia` is confirmed, which is proxy media, not a general relink).
7. Write `tether.json` (hash, original filename, new filename) and report per-file status.

### The confirmed API surface vs. what the feature needs

Confirmed by the reference (samples):
- `GetProjectManager().GetCurrentProject()` → project; `project.GetMediaPool()` → media pool; `mp.GetRootFolder()` → root bin; `folder.GetClipList()` → clips; `folder.GetSubFolderList()`; `clip.GetClipProperty("File Path")`; `mp.DeleteClips([c])`; `mediaStorage.AddItemListToMediaPool(path)`; `clip.LinkProxyMedia(path)`.
- Plugin pattern: sandboxed main-process Resolve calls + preload/IPC to a renderer; promise variant for 20.1+ (`InitializePromise` / `GetResolvePromise`); `CleanUp()` blocking.

**Not confirmed (and the feature depends on it):**
- **(a) Reading the project's folder path.** The reference shows `GetRootFolder()` (the root *bin*), not the project's *on-disk folder*. The plugin needs the project's folder path to decide what is "outside the project folder" and where `tether.json` and the asset folder live. No confirmed call exists in the reference. This is the single biggest unknown. Likely candidates (unverified): a project-level folder/path property on the project object, or `pm`/project path getters — none are in the confirmed-call list. **Do not assume a name; verify against the Resolve docs or a live probe.**
- **(b) Relinking a clip to a new path.** Only `LinkProxyMedia(path)` is confirmed, and it is for proxies, not source relinking. There is no confirmed "SetFilePath" / "Relink" call. This is the second biggest unknown. The honest fallback is: do not relink via Resolve's clip object at all — instead, copy the file in, then let the clip be re-added/replaced by re-adding the new file (e.g. `AddItemListToMediaPool(newPath)`), which is confirmed — but that creates a *new* clip rather than editing the existing one, which may or may not match the "no deleting of old clips" requirement and may break timeline references.
- **(c) `tether.json` write races on a shared NAS.** Multiple team members running the plugin simultaneously can read-modify-write the same `tether.json`. A naive `read → merge → write` loses entries. Mitigations: atomic write (temp file + rename), a lock file, or treating `tether.json` as append-only with last-writer-wins semantics and deduplication by hash rather than by append order. No Resolve API solves this; it is a plain-filesystem concurrency problem.
- **(d) Asset folder name/location.** Fixed (`Assets/` or `_Assets/`) vs. configurable. A fixed name is simpler and predictable; a configurable one invites inconsistent paths across team members and breaks dedupe. Lean fixed default, optional override.
- **(e) Hash collision semantics.** Two different files with the same hash: dedupe by hash or by original name? Dedupe by hash means identical content is never copied twice — correct for content-addressed assets, but it means two clips pointing at genuinely different files that happen to have the same hash will share one copy, which is usually what you want (content-addressed). Dedupe by original name means two different files with the same name in different folders are treated as the same — wrong. **Dedupe by hash; treat original name as display metadata.**
- **(f) Scan interval and failure modes.** What happens when a file is locked/in-use on the NAS during copy? A locked file copy will fail (EACCES/EPERM or Windows sharing violation). The scan must be resilient: per-file try/catch, per-file status (copied / skipped-duplicate / failed-locked / failed-hash / left-alone), and a short retry/backoff. Interval should be conservative (e.g. 60–120s, or manual-only by default) — a tight interval hammering a NAS is worse than useless.
- **(g) Missing/multi-machine clips.** If Resolve shows a clip as missing (source already gone), `GetClipProperty("File Path")` may return a path that no longer exists — the copy must fail gracefully and report, not crash. If the project is open on multiple machines, the same `tether.json` is shared; a clip copied on one machine is re-linked on another only if the other machine re-scans. There is no cross-machine coordination primitive in the plugin; the answer is idempotent scanning + atomic JSON writes, and accepting that two machines may both try to copy the same file (which is fine if the copy is content-addressed and idempotent).

### Conceptual structure (module boundaries)

- **Main process (Electron)** — Resolve calls, filesystem I/O (copy, SHA-256, `tether.json` read/write), the scan scheduler. Renderer never touches the filesystem or Resolve.
- **Preload (contextBridge)** — narrow IPC: `scan()`, `getStatus()`, `getIgnorePaths()`, `setIgnorePaths()`, `getSettings()`, `setSettings()`.
- **Renderer (UI)** — status list, per-file results, settings page (ignore paths + interval), manual Scan button. Plain data only.
- **Data** — `tether.json` in the project folder: `{ version, files: { <hash>: { originalFilename, newFilename, copiedAt } }, ignorePaths: ["Raw/", ...] }`.

### Failure modes worth calling out

- Project folder path unknown → plugin cannot even decide what is "stray". **This must be verified before any code is written.**
- Relink API unknown → the core relink step may not be achievable as specified. **This must be verified or replaced with a confirmed mechanism.**
- NAS locked file → copy fails; must be per-file-tolerant.
- Duplicate hash → dedupe by hash; relink only.
- Shared `tether.json` → atomic write + lock; tolerate last-writer-wins.
- Resolve missing clip → report, do not crash.

---

## Goals vs. Non-Goals

**Goals**
- Make a Resolve project's media self-contained in the project folder.
- Be idempotent: running scan twice leaves already-clean clips alone; duplicates are skipped by hash.
- Never delete originals.
- Show per-file status after each scan.
- Keep `tether.json` small and content-addressed (hash as key).
- Configurable interval + manual Scan button; ignore-path editing in a settings page.

**Non-Goals**
- Not an asset manager or proxy/transcode pipeline.
- Not a sync tool for the whole project or a multi-machine coordination system.
- Not a file-move tool (originals are never moved or deleted).
- Not a clip-relink guarantee across machines (the plugin cannot know what another machine is doing; idempotency is the only honest guarantee).
- Not a replacement for Resolve's own media management.

---

## Alternatives Weighed

1. **In-plugin relink (as specified).** Relink via Resolve's clip API. **Blocked on unknown (b)** — no confirmed call exists. Do not build this path until verified.
2. **Re-add via confirmed `AddItemListToMediaPool(newPath)`.** Confirmed API, but creates a *new* clip, not an edit — breaks timeline references and "no deleting old clips". Use only as a documented fallback, not the primary path.
3. **Copy + relink-via-Resolve-UI automation.** Unreliable; not an Electron-sandboxed path. Rejected.
4. **Skip the relink entirely; copy + report.** Honest, simple, but does not deliver the core value proposition (self-contained project). Only viable if relinking is truly impossible.
5. **Python/Lua script instead of Electron plugin.** The reference lists Python/Lua scripts with UIManager as an alternative integration type. A script could do the copy/hash/write directly (no Electron, no IPC), but loses the richer settings-page UI and sandboxed-plugin packaging. Worth considering as a fallback if the Electron relink path proves unworkable.
6. **Ignore-path handling as a single fixed list vs. per-clip flags.** Prefix-based ignore is simpler and matches the spec; per-clip flags add state complexity for little gain. Prefix-based wins.

---

## Key Decisions & Staging for Next Steps

### Decisions to make before any code is written

1. **Verify (a): the project's folder path API.** Confirm against the Resolve docs / a live probe (a minimal plugin that prints `GetCurrentProject()` properties). Until confirmed, the plugin cannot decide what is "stray" — this gates everything else.
2. **Verify (b): the relink API.** Confirm whether a general clip relink exists. If not, decide between (2) re-add fallback, (4) copy-and-report, or (5) Python script. Do not assume `LinkProxyMedia` relinks sources — it is for proxies.
3. **`tether.json` schema.** Hash-as-key, `{ files: { <hash>: { originalFilename, newFilename, copiedAt } }, ignorePaths: [...] }`. Atomic write (temp + rename). Lock file or best-effort atomic write for NAS.
4. **Asset folder.** Fixed default (`Assets/`), optional override via settings. Do not make it a required user choice on every scan.
5. **Dedupe by hash.** Original filename is display metadata only.
6. **Scan interval.** Manual-only default; configurable interval (e.g. 60–120s) opt-in. Do not default to a tight interval.
7. **Failure handling.** Per-file try/catch; per-file status (copied / duplicate-skipped / failed-locked / failed-hash / left-alone / missing); retry with short backoff on locked files; never abort the whole scan on one failure.
8. **Missing-clip handling.** Report and skip; never crash; never attempt to copy a path that does not exist.

### Staging for next steps

- **Step 1 (verification, no code):** Probe the Resolve API for (a) project folder path and (b) clip relink. Write a one-page spike note with the confirmed calls or the explicit "not available" verdict.
- **Step 2 (decision gate):** Based on Step 1, pick the relink strategy (primary vs. fallback).
- **Step 3 (scaffold):** Electron sandboxed plugin skeleton (manifest, main, preload, renderer) per the reference's 5a pattern. No business logic yet.
- **Step 4 (core):** `tether.json` read/write with atomic write + schema; scan loop (enumerate → filter → dedupe → copy → hash → rename → relink → record); per-file status.
- **Step 5 (UI):** Settings page (ignore paths + interval); per-file status list; manual Scan button.
- **Step 6 (hardening):** NAS-lock handling, retry/backoff, missing-clip handling, multi-machine idempotency pass, tests with a shared-NAS fixture.

### Honest caveat

This brief is **not** a multi-reviewer sign-off. The six Goldfish lenses could not be spawned (subagent depth limit). The findings above are a single-pass, orchestrator-authored read of the one reference document and the spec. Two of the seven open unknowns (a and b) are gating and unverified; nothing in this brief should be treated as confirmed fact until Step 1 lands.
