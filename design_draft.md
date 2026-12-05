# Tether: Keep a Resolve Project's Media Inside the Project

*   **Author:** John Romp Un
*   **Status:** Draft
*   **Date:** 2026-12-04

--------------------------------------------------------------------------------

## Overview

Tether is a DaVinci Resolve workflow-integration plugin (Electron, sandboxed,
macOS and Windows). It finds clips in the media pool whose source file lives
outside the project's media location, copies each file into an asset folder
under that location, and points the clip at the copy. It records every copy in
a file named `tether.json`. The work has two phases:

*   **Scan** reads the media pool and lists every clip as stray, clean, ignored,
    or missing. A scan changes nothing on disk and nothing in Resolve. It runs
    when the user presses Scan, and optionally on a timer.
*   **Transfer** processes the stray clips. It runs when the user presses
    Transfer, or when the optional automatic transfer check is turned on. It is
    off by default.

For each stray clip, a transfer does the following:

1.  Copy the source file into the asset folder.
2.  Compute the SHA-256 hash of the original.
3.  Rename the copy to `<first 8 hex characters of the hash>_<original filename>`.
4.  Point the clip in Resolve at the renamed copy.
5.  Record the hash, original filename, and new filename in `tether.json`.

If the hash of the original is already recorded in `tether.json`, the transfer
skips the copy and points the clip at the existing copy. Original files are
never moved or deleted. The plugin shows the result for each file after every
scan and every transfer.

## The Problem

A Resolve project does not contain its media. Each clip stores a path to a file
that may sit on shared storage, an external drive, or another person's machine.
When that file moves, goes offline, or is on a drive the next person does not
have, the clip goes offline. The project cannot be handed to someone else, or
opened later, without a manual hunt for missing files.

Tether addresses this by making the project's media location the home for every
file the project uses. A scan copies stray files in and repoints the clips.
Because each copy is named from its content hash, copying the same file twice is
detectable and avoidable.

Two facts from the Resolve scripting files installed with Resolve
(`spike_note.md`) shape the problem:

*   Resolve stores projects in a database, so there is no project folder on
    disk. This design uses the project setting `projectMediaLocation` as "the
    project folder". Whether that matches how the team works is an open question.
*   The Resolve scripting API has `MediaPoolItem.ReplaceClip(path)` and
    `ReplaceClipPreserveSubClip(path)`, which can point a clip at a new file.
    The documentation does not say whether timeline items keep working after the
    call. This has not been tested against a live project.

## Goals

*   After a transfer, every clip in the media pool that is not ignored points at
    a file inside the project's media location.
*   A scan never copies, renames, relinks, or writes `tether.json`.
*   A transfer starts only when the user presses Transfer or has turned on the
    automatic transfer check.
*   Scan and transfer are safe to repeat. A second transfer leaves clean clips
    alone and does not copy a file whose hash is already recorded in
    `tether.json`.
*   Original files are never deleted or moved.
*   After a scan the UI shows one status per clip: pending transfer, clean,
    ignored, or missing. After a transfer it shows: copied, duplicate (relinked
    only), or failed (with the reason).
*   One bad file never stops a scan or a transfer. A locked file, a missing file,
    or a failed hash is reported and the run continues.
*   `tether.json` is keyed by content hash, stays small, and is written so a
    crash mid-write cannot corrupt it.
*   Ignore paths (relative prefixes such as `/Volumes/RAW/` and `/Volumes/ProxyMedia`) and the scan interval are
    editable on a settings page in the plugin.
*   The default for scanning is manual, and the default for transfer is manual.
    A timed scan and an automatic transfer check are separate opt-in settings.

## Non-Goals

*   Tether is not an asset manager, and does not make proxies or transcodes.
*   Tether does not sync a whole project between machines or coordinate between
    machines. Safe repeat scans and atomic file writes are the only multi-machine
    guarantees.
*   Tether does not move or delete originals.
*   Tether does not replace Resolve's own media management tools.
*   Tether does not copy files that match an ignore path. Ignored files are not
    copied, renamed, or hashed.
*   Tether does not guarantee that a clip is relinked on a second machine until
    that machine scans.

## Open Questions

These stay in the draft until resolved. Items 1 and 2 are unverified assumptions the Technical Plan rests on.

1.  **Project folder meaning.** Is `projectMediaLocation` what the team means by
    "the project folder"? Is it always set, and can it differ per machine for the
    same shared project? A project with an empty value has no place to copy to.
    (Needs the live probe in `spike_note.md`.)
2.  **Relink behavior.** The author chose `MediaPoolItem.ReplaceClip(path)`. After
    that call, do timeline items keep working, and are clip color, markers,
    metadata, and `GetUniqueId()` kept? Does it reset a sub-clip's in and out
    points to the full file? (`ReplaceClipPreserveSubClip` is the fallback if it
    does, and needs Resolve 20.0 or later.) Needs the live probe.
3.  **`tether.json` location.** The Technical Plan assumes it sits at the root of
    `projectMediaLocation`, next to `Assets/`. Confirm.
4.  **Atomic rename on shared drives.** The author chose atomic write for
    `tether.json`. Does rename-over-an-open-file succeed on the team's Windows
    and macOS shares? The plan retries and then reports failure, but the rate of
    failure on the real share is unknown.
5.  **Locked-file retry.** During a transfer, how many retries, and how long
    between them, before a locked file is reported as failed?
6.  **Same hash, different clip.** Two clips whose files have the same hash share
    one copy. Both clips are repointed. Confirm this is the wanted behavior.
7.  **Offline clips.** A clip whose recorded source is already gone cannot be
    copied. It is reported as missing. Confirm there is no recovery step (such as
    searching for the file by hash).
8.  **Sub-folders in the media pool.** The scan walks the root bin and all
    sub-bins. Confirm that no bin is excluded other than by ignore path.
9.  **Stale scan list.** The Technical Plan assumes Transfer re-reads each
    clip's path just before copying and skips the clip if the path changed since
    the scan. Confirm.
10. **Automatic transfer check.** What does it do: run a scan and then a
    transfer on a timer, or transfer only clips already listed as pending? Is
    its interval the same setting as the scan interval?
11. **Hash of the original.** The draft hashes the original file, not the copy,
    so a copy that is truncated or corrupted by a dropped network share is not
    detected, and its name still claims the original's hash. Does the transfer
    verify the copy (for example by comparing sizes, or by hashing the copy too)?
    This differs from the brief, which hashed the copy.
12. **Ignore paths are absolute.** The draft edit uses absolute paths such as
    `/Volumes/RAW/`. These differ between macOS and Windows and between
    machines, and `tether.json` is shared. Are ignore paths stored in
    `tether.json` (shared) or in per-machine plugin settings? This differs from
    the brief, which used relative prefixes inside `tether.json`.
13. **Free disk space.** Tether copies every stray file, so the project's media
    drive needs room for a second copy of that media. The plan does not check
    free space before copying; a full drive fails the copy with a disk-full
    error, reported as a failed clip. Should Transfer check free space against
    the total size of pending files first?

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Review what is outside the project

*   **Given**: A Studio 20.1 or later project with `projectMediaLocation` set and
    clips from several drives, one of them under an ignore path.
*   **When**: The user opens Tether and presses Scan.
*   **Then**: The list shows each clip as pending transfer, clean, ignored, or
    missing. Nothing on disk and nothing in the media pool has changed.

### CUJ 2: Bring the media into the project

*   **Given**: A scan list with pending clips.
*   **When**: The user presses Transfer.
*   **Then**: Each pending clip's original is hashed, copied into `Assets/` as
    `<first 8 hex>_<original filename>`, recorded in `tether.json`, and the clip
    is pointed at the copy. The list shows copied, duplicate, or failed with a
    reason for each clip. Originals are untouched.

### CUJ 3: Repeat and duplicate files

*   **Given**: A project already transferred once, and two clips that point at
    the same source file.
*   **When**: The user scans and transfers again.
*   **Then**: Clean clips are left alone. Two clips with the same source share
    one copy, and both point at it. No file is copied twice.

### CUJ 4: A file cannot be copied

*   **Given**: Pending clips where one source is locked by another program and
    another source is offline.
*   **When**: The user presses Transfer.
*   **Then**: The locked file is retried, then reported as failed. The offline
    clip is reported as missing. All other clips are processed.

### CUJ 5: Two people on a shared project

*   **Given**: Two machines open the same project on a shared drive.
*   **When**: Both press Transfer at the same time.
*   **Then**: Each file ends up in `Assets/` once under its final name. One
    machine's `tether.json` entries may be lost, and the next transfer on that
    machine finds the existing files by name and size and records them again.

## Technical Plan (Architecture)

Tether is an Electron plugin with three parts. Only the main process touches
Resolve or the file system.

*   **Main process.** Calls the Resolve scripting API, copies and hashes files,
    reads and writes `tether.json`, and runs the scan and transfer timers.
*   **Preload bridge.** Exposes a fixed set of calls to the UI: `scan()`,
    `transfer()`, `getStatus()`, `getSettings()`, `setSettings()`,
    `getIgnorePaths()`, `setIgnorePaths()`. It passes plain data only.
*   **Renderer (UI).** A status list, Scan and Transfer buttons, and a settings
    page for ignore paths, the scan interval, and the automatic transfer check.

```text
 Renderer (UI)
     |  scan / transfer / settings (plain data over preload bridge)
     v
 Main process ----------------------------------------------+
   |  Resolve API              |  File system               |
   v                           v                            v
 Project.GetSettings()    <projectMediaLocation>/       timers:
  ["projectMediaLocation"]   Assets/<hash8>_<name>        scan (opt-in)
 MediaPool root bin walk     tether.json                  auto transfer
 GetClipProperty()           (atomic temp+rename)         check (opt-in)
  ["File Path"]
 MediaPoolItem.ReplaceClip
```

### Where things live

*   **Project folder** is the value of the project setting
    `projectMediaLocation`, read from `Project.GetSettings()` (Open Question 1). If it is empty or the folder does
    not exist, Scan and Transfer stop and show a message. Nothing is guessed.
*   **Asset folder** is `<projectMediaLocation>/Assets/`, fixed (fixed, no override: a per-user override could make two machines use different folders).
*   **`tether.json`** is at `<projectMediaLocation>/tether.json` (Open Question 3).
    Schema:

    ```text
    {
      "version": 1,
      "files": {
        "<full 64-character SHA-256 hex>": {
          "originalFilename": "...",
          "newFilename": "<first 8 hex>_<originalFilename>",
          "copiedAt": "<ISO 8601 time>"
        }
      },
      "ignorePaths": ["..."]   // location pending Open Question 12
    }
    ```

    The key is the full hash. The file name uses only the first 8 characters.

### Scan (read-only)

1.  Read `projectMediaLocation` (from `Project.GetSettings()`) and `tether.json`.
2.  Walk the root bin and every sub-bin with `GetSubFolderList()` and
    `GetClipList()`.
3.  For each clip, read the `"File Path"` entry of `GetClipProperty()` (the
    no-argument form, because the by-name form is deprecated) and classify it,
    checking in this order:
    *   **missing**: the path is empty or the file does not exist.
    *   **ignored**: the path starts with an ignore path.
    *   **clean**: the path is inside `projectMediaLocation`.
    *   **stray**: anything else.
4.  Keep the list, with each clip's path as scanned, in main-process memory and
    send it to the UI as "pending transfer" for stray clips.

A scan writes nothing to disk or to Resolve.

### Transfer

Transfer works through the stray clips from the last scan, one at a time. For
each clip:

1.  Re-read the clip's `File Path`. If it differs from the scanned path, skip the
    clip and report "changed since scan" (Open Question 9).
2.  Hash the original with SHA-256, reading it as a stream.
3.  If the hash is already in `tether.json`, use the recorded `newFilename` as the
    target and skip to step 6 if that file exists in `Assets/`.
4.  Otherwise the target is `Assets/<first 8 hex>_<original filename>`. If a file
    with that name already exists with the same size, treat it as already
    copied and skip to step 5. If it exists with a different size, report
    "name collision" and skip the clip.
5.  Copy the original to `Assets/.<target>.part`, rename it to the target, then
    record the hash in `tether.json` (see below). The copy is recorded before
    the relink, so a relink failure can be retried without copying again.
6.  Call `ReplaceClip(<absolute target path>)` on the clip. If it returns false,
    report "relink failed". The next transfer finds the hash recorded and
    retries only the relink.

Each clip ends with one status: copied, duplicate (copy skipped, relinked), or
failed with a reason. A failure on one clip never stops the run. A locked file
is retried a small, fixed number of times with a short delay before it is
reported as failed (Open Question 5).

### Writing `tether.json` (atomic write, last writer wins)

Before each write the plugin re-reads `tether.json`, merges its new entries into
what it just read, writes the result to a temp file in the same folder, and
renames the temp file over `tether.json`. A reader never sees a half-written
file. If two machines write at the same moment, one machine's new entries can be
lost. This is tolerated: the file is still in `Assets/` under its final name, so
the next transfer on that machine finds it by name and size (step 4), records it
again, and does not copy it twice. If the rename is refused (for example on a
Windows share where the file is open), the plugin retries a small, fixed number
of times and then reports the failure for that clip (Open Question 4).

### Timers and concurrency inside one machine

*   The scan timer is off by default. The automatic transfer check is a separate
    setting, off by default.
*   Only one scan or transfer runs at a time. A timer that fires during a run is
    skipped, not queued.
*   The automatic transfer check transfers only clips listed as pending by the
    last scan (Open Question 10).

### Assumptions the plan rests on

These are not verified against a live Resolve project. Each has an Open Question.

*   `projectMediaLocation` is set and reachable (1).
*   The plugin runs on Resolve Studio 20.1 or later, because it uses the Promise
    API (the reference says plugins need Studio).
*   `ReplaceClip` keeps timeline items and clip metadata working (2).
*   Rename-over works often enough on the team's shares (4).

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: `MediaPool.RelinkClips(clips, folderPath)` for relinking

*   **Pros**: Relinks many clips in one call. Documented as updating the folder
    location of media pool clips.
*   **Cons**: Takes a folder, not a file. It most likely keeps each clip's
    current filename and looks for it in the new folder, so it cannot find the
    `<hash8>_<filename>` rename (not tested). Returns only true or false, so a
    failure inside a batch cannot be attributed to a clip. Making it work would
    mean changing the layout to `Assets/<hash8>/<original filename>`, with one
    call per clip.
*   **Reason for Rejection**: Rejected by author: the plan keeps the hash-prefixed
    filename and uses `ReplaceClip(path)`, which takes a full file path.

### Alternative B: `ReplaceClipPreserveSubClip` for every clip, or chosen per clip

*   **Pros**: Keeps a sub-clip's original in and out points. Choosing per clip
    would limit the Resolve 20.0 requirement to projects with sub-clips.
*   **Cons**: Requires Resolve 20.0 or later. Behavior on whole clips is not
    documented. Choosing per clip needs a reliable sub-clip test, and no
    documented getter exists, so the plan would compare clip properties such as
    frame count to the file.
*   **Reason for Rejection**: Rejected by author: the plan uses `ReplaceClip`
    for every clip. It stays as the fallback if the live probe shows `ReplaceClip`
    resets sub-clip extents (Open Question 2).

### Alternative C: Lock file for `tether.json`

*   **Pros**: No lost entries while the lock holds.
*   **Cons**: A crashed machine leaves a stale lock. A timeout to clear it
    depends on clocks that can disagree between machines. Exclusive create is
    unreliable on some NFS setups. Other machines wait while one holds the lock.
*   **Reason for Rejection**: Rejected by author: the plan uses an atomic write
    with last writer wins, and rebuilds lost entries on the next transfer.

### Alternative D: One file per copied file (`tether/<hash>.json`)

*   **Pros**: No shared file to rewrite. Two machines writing the same hash write
    identical content.
*   **Cons**: Listing a large folder on a NAS gets slow. Ignore paths and
    settings need a separate file, which brings back a smaller version of the
    shared-write problem. Departs from the single `tether.json` in the brief.
*   **Reason for Rejection**: Rejected by author: the plan keeps a single
    `tether.json` with an atomic write.

### Alternative E: One phase, where Scan copies and relinks

*   **Pros**: One button and one setting. No stale scan list, no "pending
    transfer" state.
*   **Cons**: No chance to review before files are copied. A timed scan can start
    copying large files on a shared drive with nobody looking.
*   **Reason for Rejection**: Rejected by author: the plan separates a read-only
    Scan from a Transfer that starts only on a button press or an opt-in
    automatic check.

### Alternative F: Re-add the new file with `AddItemListToMediaPool(newPath)`

*   **Pros**: A documented call that adds a file to the media pool.
*   **Cons**: Creates a new clip instead of changing the existing one, so
    timeline items keep pointing at the old clip. Leaves the old clip in place,
    or deletes it, which breaks timelines.
*   **Reason for Rejection**: Rejected in the brief, and no longer needed:
    `ReplaceClip` changes an existing clip's file (its effect on timelines is
    untested, Open Question 2).

### Alternative G: Copy and report only, with no relink

*   **Pros**: Simple. Nothing in Resolve changes.
*   **Cons**: Clips still point at the original files, so the project is not
    self-contained. This does not deliver the purpose of the tool.
*   **Reason for Rejection**: Rejected in the brief. It is the fallback only if
    `ReplaceClip` proves unusable in the live probe.

### Alternative H: Relink by automating the Resolve UI

*   **Pros**: Needs no scripting call.
*   **Cons**: Depends on screen layout and timing. Not possible from a sandboxed
    Electron plugin.
*   **Reason for Rejection**: Rejected in the brief.

### Alternative I: Python or Lua script instead of an Electron plugin

*   **Pros**: Resolve runs scripts directly. Copying, hashing, and writing
    `tether.json` need no IPC layer.
*   **Cons**: Loses the plugin's settings page, status list, and sandboxed
    packaging. The same Resolve calls are used either way, so it does not avoid
    the relink question.
*   **Reason for Rejection**: Rejected in the brief. It stays an option if the
    Electron plugin proves unworkable.

### Alternative J: Per-clip ignore flags instead of path prefixes

*   **Pros**: Finer control per clip.
*   **Cons**: Adds state that must be stored and kept in step with the media
    pool, for little gain over a path list.
*   **Reason for Rejection**: Rejected in the brief: ignore paths are a list.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:** The renderer has no file system or Resolve access;
    it uses a fixed set of calls over the preload bridge. The UI writes file
    names with `textContent`, never as HTML. Tether makes no network calls. It
    reads originals and writes only inside `Assets/` and `tether.json`.
*   **Performance & Storage:** Files are hashed and copied as streams, one clip at
    a time, so memory use does not grow with file size. Large files over a NAS
    can make Transfer slow; the UI shows progress per clip. Storage use roughly
    doubles for the media that Tether copies (Open Question 13).
*   **Rollout & Rollback:** Originals are never moved or deleted. `tether.json`
    records only the original file name, not its full path, so Tether cannot point
    clips back at the originals. Undoing a transfer is manual in this design.

--------------------------------------------------------------------------------

### Additional Resources

*   `docs/DaVinci_Resolve_Workflow_Integrations_LLM_Reference.md`
*   `spike_note.md` (Resolve scripting files read from the local Resolve install)
*   `concepts_brief.md`

### Future Improvements

*   **Record the original full path** in each `tether.json` entry so a transfer
    can be undone.
*   **Verify each copy** by size or by hashing the copy.
*   **A free-space check** before Transfer starts.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

The repository is empty apart from the design files and `docs/`. The plugin is
plain JavaScript with no build step (matching the reference's layout), uses
Node's built-in `node:test` runner, and uses the Promise API (Resolve Studio
20.1 or later). The plugin folder is named `com.rompdigital.tether` in the install
location (see the README entry below). No code is written in this document; signatures are shown as
pseudocode.

### Target Files to Create/Modify

#### 1. `manifest.xml` (Create)

*   **Type / Scope**: Resolve plugin manifest.
*   **Proposed Changes**: `<Id>com.rompdigital.tether</Id>`, `<Name>Tether</Name>`,
    `<Version>0.1</Version>`, a one-line `<Description>`, and
    `<FilePath>main.js</FilePath>`. The `<Id>` must equal the string passed to
    `InitializePromise` in `src/resolveClient.js`.

#### 2. `package.json` (Create)

*   **Type / Scope**: Node package file.
*   **Proposed Changes**: `name`, `version`, `main: "main.js"`, scripts `start`
    (`electron .`), `test` (`node --test`), `lint` (`eslint .`), and dev
    dependencies `electron` (version 36.3.2, the version in Resolve 20.1) and
    `eslint`. No runtime dependencies.

#### 3. `.gitignore` (Create)

*   **Type / Scope**: Repository config.
*   **Proposed Changes**: Ignore `node_modules/`, `.DS_Store`, and
    `WorkflowIntegration.node`. That file ships with Resolve's developer package
    and is copied in by hand (see the README entry).

#### 4. `main.js` (Create)

*   **Type / Scope**: Electron main process entry.
*   **Proposed Changes**: Create the window with `contextIsolation` on and the
    sandbox on, loading `preload.js` and `index.html`. Register IPC handlers for
    the bridge calls (`scan`, `transfer`, `getStatus`, `getSettings`,
    `setSettings`, `getIgnorePaths`, `setIgnorePaths`) that delegate to
    `src/scheduler.js`, `src/scanner.js`, `src/transfer.js`, and
    `src/settings.js`. Push status updates to the renderer with
    `webContents.send("status", payload)`. On window close, stop the scheduler
    and call `WorkflowIntegration.CleanUp()` (a blocking call) through
    `src/resolveClient.js`. Handlers return plain objects and never throw to
    the renderer: errors are returned as `{ ok: false, reason }`.

#### 5. `preload.js` (Create)

*   **Type / Scope**: Electron preload (context bridge).
*   **Proposed Changes**: `contextBridge.exposeInMainWorld("tether", { ... })`
    with one function per IPC channel and an `onStatus(callback)` subscription.
    No other Electron or Node object is exposed.

#### 6. `index.html` (Create)

*   **Type / Scope**: Renderer page.
*   **Proposed Changes**: Header with Scan and Transfer buttons, a status
    summary line, a per-clip status table (file name, source path, status,
    reason), and a Settings panel with an ignore-path list (add and remove), a
    scan interval field with an on/off switch, and an automatic transfer check
    switch. A content security policy that allows only local scripts and styles.

#### 7. `renderer.js` (Create)

*   **Type / Scope**: Renderer script.
*   **Proposed Changes**: Wire buttons and settings controls to `window.tether`.
    Disable Scan and Transfer while a run is active. Render the status table
    from plain data. Render all text with `textContent`, never `innerHTML`,
    because file names come from disk.

#### 8. `css/style.css` (Create)

*   **Type / Scope**: Stylesheet.
*   **Proposed Changes**: Layout and status colors for the table and settings.

#### 9. `src/resolveClient.js` (Create)

*   **Type / Scope**: Module wrapping the Resolve Promise API. The only file that
    requires `WorkflowIntegration.node`.
*   **Proposed Changes**: Functions, all async:
    *   `init()`: `InitializePromise(PLUGIN_ID)` once, then `GetResolvePromise()`.
    *   `getProjectMediaLocation()`: current project's `GetSettings()`, index
        `"projectMediaLocation"`. Returns an empty string if unset.
    *   `listClips()`: walk the root bin and every sub-bin
        (`GetSubFolderList()`, `GetClipList()`); for each clip read
        `GetClipProperty()` and return `{ id: GetUniqueId(), name, filePath }`.
    *   `replaceClip(clipId, absolutePath)`: find the clip by id and call
        `ReplaceClip(absolutePath)`; return its boolean.
    *   `cleanUp()`.
    Calls that can run in parallel are awaited one clip at a time to keep memory
    and load on Resolve small.

#### 10. `src/paths.js` (Create)

*   **Type / Scope**: Pure path helpers.
*   **Proposed Changes**: `isInside(child, parent)` and `matchesIgnore(path,
    ignorePaths)` using `path.resolve` and `path.relative`, never string
    prefixes (so `/Volumes/RAW2` does not match `/Volumes/RAW`). Comparison is
    case-insensitive on Windows and on macOS volumes that are case-insensitive;
    the plan uses case-insensitive comparison on both platforms. Windows drive
    letter and UNC forms are normalized the same way.

#### 11. `src/hash.js` (Create)

*   **Type / Scope**: SHA-256 helper.
*   **Proposed Changes**: `hashFile(path)` returns the 64-character hex digest
    by streaming the file through `crypto.createHash("sha256")`. Rejects with the
    underlying error code (`ENOENT`, `EACCES`, `EBUSY`, and so on).

#### 12. `src/copy.js` (Create)

*   **Type / Scope**: Copy helper with retry.
*   **Proposed Changes**: `copyToAssets(source, assetsDir, targetName)`: create
    `assetsDir` if missing, copy to `.<targetName>.part`, rename to
    `targetName`, delete a leftover `.part` file on failure. Retries a locked
    file (`EBUSY`, `EPERM`, `EACCES`) 3 times, waiting 1, 2, and 4 seconds; other
    errors fail at once. Returns `{ ok: true }` or `{ ok: false, code }`. The
    retry count and delays are constants at the top of the file (Open
    Question 6).

#### 13. `src/tetherStore.js` (Create)

*   **Type / Scope**: `tether.json` reader and atomic writer.
*   **Proposed Changes**: `read(dir)` returns the parsed object, or an empty
    structure `{ version: 1, files: {}, ignorePaths: [] }` if the file does not
    exist. A file that exists but does not parse is not overwritten: `read`
    returns an error and the run stops with a message. `addEntries(dir,
    entries)` re-reads, merges (existing keys win), writes
    `tether.json.<pid>.tmp` in the same folder, and renames it over
    `tether.json`. Retries a refused rename 3 times with a short delay, then
    returns an error and removes the temp file. Rejects a `version` greater than
    1 with a message to update the plugin.

#### 14. `src/settings.js` (Create)

*   **Type / Scope**: Per-machine settings in Electron's `userData` folder.
*   **Proposed Changes**: `get()` and `set(partial)` for `scanIntervalSeconds`
    (default 120, minimum 30), `scanTimerEnabled` (false), and
    `autoTransferEnabled` (false). Invalid values are rejected. The place where
    ignore paths are stored is open (Open Question 12); until it is settled,
    ignore paths are read from and written to `tether.json` through
    `src/tetherStore.js`.

#### 15. `src/scanner.js` (Create)

*   **Type / Scope**: Read-only scan.
*   **Proposed Changes**: `scan({ listClips, getProjectMediaLocation,
    readTether, fileExists })` returns `{ projectDir, results }`, where each
    result is `{ id, name, filePath, status }` and `status` is `missing`,
    `ignored`, `clean`, or `stray`. The checks run in the order the Technical
    Plan lists. If `projectDir` is empty or not a folder, returns
    `{ ok: false, reason }` and no results. The collaborators are passed in so
    tests use fakes.

#### 16. `src/transfer.js` (Create)

*   **Type / Scope**: Transfer of stray clips.
*   **Proposed Changes**: `transfer({ pending, projectDir, listCurrentPath,
    hashFile, copyToAssets, tetherStore, replaceClip })` processes each pending
    clip in the order in the Technical Plan and returns one result per clip:
    `copied`, `duplicate`, `changed-since-scan`, `name-collision`, or
    `failed` with a `reason` (`hash-failed`, `copy-failed-locked`,
    `copy-failed`, `record-failed`, `relink-failed`). Each clip is wrapped so
    one failure never stops the run. Emits a progress callback after every clip.

#### 17. `src/scheduler.js` (Create)

*   **Type / Scope**: Timers and the one-run-at-a-time guard.
*   **Proposed Changes**: `runScan()`, `runTransfer()`, `start(settings)`, and
    `stop()`. A shared flag blocks a second run: a timer tick that finds a run
    active is skipped, and a button press during a run returns
    `{ ok: false, reason: "busy" }`. The automatic transfer check transfers only
    clips marked `stray` by the last scan. Keeps the last scan result in memory.

#### 18. `scripts/probe.js` (Create)

*   **Type / Scope**: Developer-only probe for Open Questions 1, 2, and 4.
*   **Proposed Changes**: Run through the plugin's main process (a hidden
    `TETHER_PROBE=1` start option, never enabled in normal use). Prints
    `projectMediaLocation`, then for a clip chosen by id runs the checks in the
    probe checklist in `spike_note.md` and prints each result. It changes a
    clip only when started with an explicit `--allow-replace` flag, and the
    README tells the user to run it on a copy of a project.

#### 19. `test/helpers/fakes.js` (Create)

*   **Type / Scope**: Test helpers.
*   **Proposed Changes**: A fake Resolve client (clip list, `replaceClip` that
    can return false), a temp-folder builder, and a file-system fake that can
    throw `EBUSY` a set number of times.

#### 20. `test/paths.test.js`, `test/hash.test.js`, `test/copy.test.js`, `test/tetherStore.test.js`, `test/settings.test.js`, `test/scanner.test.js`, `test/transfer.test.js`, `test/scheduler.test.js` (Create)

*   **Type / Scope**: Unit tests, one file per module.
*   **Proposed Changes**: Cases per file:
    *   `paths`: inside and outside; `/Volumes/RAW` against `/Volumes/RAW2`;
        trailing slashes; Windows drive and UNC forms; case differences.
    *   `hash`: known digest for a small file; missing file rejects with
        `ENOENT`.
    *   `copy`: success; leftover `.part` removed on failure; `EBUSY` twice then
        success; `EBUSY` four times fails; missing source.
    *   `tetherStore`: missing file gives the empty structure; merge keeps both
        sides' entries; unparseable file is not overwritten; refused rename
        retries then fails and leaves no temp file; version 2 is rejected.
    *   `settings`: defaults; minimum interval enforced; invalid values rejected.
    *   `scanner`: each of the four statuses; empty `projectDir`; a clip inside
        `Assets/` is `clean`; an ignored clip that is also outside is `ignored`.
    *   `transfer`: first copy; duplicate hash relinks without copying; same
        name and size treated as already copied; same name, different size is
        `name-collision`; path changed since scan; hash fails; copy locked;
        record fails; `replaceClip` returns false; one failure does not stop the
        next clip; a second transfer after `relink-failed` retries only the
        relink.
    *   `scheduler`: a run during a run returns busy; a timer tick during a run
        is skipped; stopping clears timers; auto transfer uses only the last
        scan's stray clips.

#### 21. `README.md` (Create)

*   **Type / Scope**: Project documentation.
*   **Proposed Changes**: What Tether does and does not do; requirements (Resolve
    Studio 20.1 or later); install steps: copy the folder to the macOS or
    Windows plugin folder given in `docs/DaVinci_Resolve_Workflow_Integrations_LLM_Reference.md`
    section 2, then copy the newest `WorkflowIntegration.node` from Resolve's
    developer package beside `main.js`; the scan and transfer behavior; the
    `tether.json` format; how to run the probe; known limits (shared-drive
    writes can lose an entry that is rebuilt later).

#### 22. `.eslintrc.json` or `eslint.config.js` (Create)

*   **Type / Scope**: Lint config.
*   **Proposed Changes**: Node and browser environments for the right folders,
    `eqeqeq`, `no-unused-vars`, and `no-eval`. The file name follows the
    installed ESLint major version.

#### 23. `docs/designs/tether.md` (Create)

*   **Type / Scope**: Final design document.
*   **Proposed Changes**: The finalized copy of this draft, written at Step 6.
    No `SITEMAP.md` or `README.md` exists in `docs/`, so no index is updated.

### Verification Plan

*   **Compilation/Build**: None. Run `npm install`, then `npm start` to open the
    window for a basic check outside Resolve (Resolve calls are unavailable there
    and the window must show a clear message).
*   **Unit Tests**: `npm test` (`node --test`), all files under `test/`.
*   **Static Analysis & Linting**: `npm run lint`.
*   **Test Coverage Requirement**: At least 85% line coverage of `src/`, using
    `node --test --experimental-test-coverage`.
*   **E2E/Integration**: Manual, in Resolve Studio 20.1 or later with a copy of a
    real project. Run `scripts/probe.js` and record the answers to Open
    Questions 1, 2, and 4. Then run these cases and check the result in
    Resolve and on disk:
    *   Scan a project with strays, clean clips, an ignored clip, and an offline
        clip. Nothing on disk or in the media pool changes.
    *   Transfer. Strays are copied into `Assets/` with the hash-prefixed name;
        each clip plays from the new path; timeline items still play; markers
        and color remain.
    *   Run Transfer again. Nothing is copied.
    *   Two clips that share one source file produce one copy, both relinked.
    *   Lock a source file (open it in another program on Windows); the clip is
        reported as failed and the rest of the run finishes.
    *   Delete `tether.json` and transfer again. Existing copies are found by name
        and size, not copied twice.
    *   Two machines transfer the same project at the same time; no clip is left
        pointing at a missing file.

--------------------------------------------------------------------------------

<!-- Provenance: Indicates initial structural drafting via EGM. -->

*Drafted with EGM*
