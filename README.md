# Tether

A DaVinci Resolve workflow-integration plugin that keeps a project's media inside the project.

Resolve clips point at files on shared storage, external drives, or other people's machines. When those files move or go offline, the clips go offline too. Tether copies each outside file into the project's media location and points the clip at the copy. Originals are never moved or deleted.

> **Status: early.** The design is in [docs/designs/tether.md](docs/designs/tether.md). Tether has not yet been run against a live Resolve project. Three behaviors still need checking there (see [Known limits](#known-limits)).

## What it does

Tether works in two steps, so nothing is copied until you say so.

1. **Scan** lists every clip in the media pool as `pending transfer`, `clean`, `ignored`, or `missing`. A scan changes nothing on disk or in Resolve.
2. **Transfer** processes the pending clips. For each one it:
   1. hashes the original (SHA-256),
   2. copies it to `Assets/<first 8 hex of hash>_<original name>` in the project's media location,
   3. points the clip at the copy with `ReplaceClip`,
   4. records the copy in `tether.json`.

Scan and Transfer are buttons. A timed scan and an automatic transfer check are separate settings, both off by default.

Running Transfer again is safe. Clean clips are left alone, and a file whose hash is already in `tether.json` is not copied twice. Two clips that share a source share one copy. One bad file (locked, offline, wrong size) is reported and the run continues.

Tether is not an asset manager, a proxy tool, or a multi-machine sync tool.

## Requirements

- DaVinci Resolve **Studio** 20.1 or later (Tether uses the Promise API).
- macOS or Windows.
- The project's **media location** set in Project Settings. Tether reads it as the project folder, and stops with a message if it is empty.
- Free space on that drive for a second copy of the media being transferred.

## Install

1. Get the code and install dev dependencies (only needed to run tests or the window outside Resolve):

   ```bash
   git clone <this repo> com.rompdigital.tether
   cd com.rompdigital.tether
   npm install
   ```

2. Copy `WorkflowIntegration.node` from Resolve's developer package next to `main.js`. On macOS it is in `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Workflow Integrations/Examples/SamplePromisePlugin/`.

3. Put the folder, named exactly `com.rompdigital.tether`, in Resolve's plugin folder:

   | OS | Plugin folder |
   |---|---|
   | macOS | `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/` |
   | Windows | `%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\` |

   For development on macOS, a symlink works:

   ```bash
   sudo ln -s "$PWD" "/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.rompdigital.tether"
   ```

4. Restart Resolve. Tether appears under **Workspace > Workflow Integrations**.

## Examples

**Before a transfer.** A clip's source is on a shared drive, outside the project:

```text
Clip:   A001_C003.mov
Path:   /Volumes/RAW/Day1/A001_C003.mov      -> pending transfer
```

**After a transfer.** The clip points inside the project:

```text
Path:   /Volumes/Projects/Spot/Assets/3fa9c21b_A001_C003.mov      -> copied
```

**Ignore paths.** Files under an ignore path are never copied, renamed, or hashed. Add them on the settings page, for example:

```text
/Volumes/ProxyMedia
D:\Proxies
```

Ignore paths are absolute and shared by every machine on the project. A path that does not exist on a machine matches nothing there, so add one entry per platform on mixed teams.

**`tether.json`** sits in the project's media location, next to `Assets/`:

```json
{
  "version": 1,
  "files": {
    "3fa9c21b...<full 64-character SHA-256>": {
      "original": "A001_C003.mov",
      "filename": "3fa9c21b_A001_C003.mov",
      "copiedAt": "2026-12-04T16:30:00.000Z",
      "size": 1943298
    }
  },
  "ignorePaths": ["/Volumes/ProxyMedia"]
}
```

**Per-clip results after a transfer:**

| Status | Meaning |
|---|---|
| `copied` | Copied into `Assets/` and relinked. |
| `duplicate` | Hash already recorded; copy skipped, clip relinked. |
| `changed-since-scan` | The clip's path changed after the scan; skipped. |
| `name-collision` | A different file already has the target name; skipped. |
| `failed` | Includes a reason: locked file, hash failed, size mismatch, relink failed, and so on. |

## Develop

```bash
npm test          # unit tests (node --test)
npm run coverage  # with coverage
npm run lint
npm start         # open the window outside Resolve (Resolve calls are unavailable)
```

## Known limits

- **Unverified against a live project:** whether `ReplaceClip` keeps timeline items, markers, and clip metadata; whether `projectMediaLocation` is always set; and how often rename-over-an-open-file fails on shared drives. `scripts/probe.js` is meant to answer these on a copy of a project.
- **Shared drives:** `tether.json` is written with a temp file and rename. If two machines write at the same moment, one machine's entries can be lost. The next transfer finds the existing file by name and size and records it again.
- **No undo:** `tether.json` stores the original file name, not its path, so Tether cannot point clips back at the originals.
- **Size only:** a copy is checked against the original's size, not hashed a second time.
