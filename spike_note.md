# Spike Note: Resolve API Unknowns (a) and (b)

Source: the official scripting files installed with Resolve, at
`/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting/`
(`README.md`, `DaVinciResolveScript.pyi`, `CHANGELOG.md`). This is a read of
documentation only. No call has been run against a live project, so every
"behaves as" claim below is unverified.

## (a) Project folder path

**Finding:** Resolve has no "project folder" on disk. Projects live in a
database. The closest documented items are:

- `Project.GetSettings()["projectMediaLocation"]` (typed as "Project media
  directory path" in `DaVinciResolveScript.pyi`, line 966). The by-name
  `GetSetting(name)` is listed as deprecated in `README.md`.
- `ProjectManager.CreateProject(name, mediaLocationPath)` sets it at creation.

**What this means for the brief:** "the project folder" must be defined as the
value of `projectMediaLocation`. Open points that only a live probe can settle:

1. Is `projectMediaLocation` set for every project, or empty for projects
   created without a media location?
2. Is it a local path, a NAS path, or can it differ per machine for the same
   shared database project?
3. Does the author's intended "project folder" match this setting?

## (b) Relinking a clip

**Finding:** Three documented calls exist, none confirmed to meet the need:

| Call | Documented behavior | Fit |
|---|---|---|
| `MediaPoolItem.ReplaceClip(filePath)` | "Replaces the underlying asset and metadata of MediaPoolItem with the specified absolute clip path." | Takes a full path, so it works with the renamed `<hash8>_<name>` file. Whether timeline items keep working is not stated. |
| `MediaPoolItem.ReplaceClipPreserveSubClip(filePath)` | Same, "preserving original sub clip extents." Added in 20.0. | Same fit; keeps sub-clip in/out points. |
| `MediaPool.RelinkClips(clips, folderPath)` | "Update the folder location of specified media pool clips." | Takes a folder, not a file. Likely matches by original filename, so it would not find a renamed file. Likely unusable with the rename step. |

`LinkProxyMedia` / `LinkFullResolutionMedia` are for proxy media and are not
source relinks.

**What this means for the brief:** the brief's claim that no relink call exists
is wrong. The brief's fallback of re-adding clips with `AddItemListToMediaPool`
is likely unnecessary. The open question is behavior, not existence.

## Probe checklist (needs a live Resolve project)

1. Print `project.GetSettings()["projectMediaLocation"]` for a project created with
   a media location and one created without.
2. Put a clip on a timeline. Copy its source to a new name. Call `ReplaceClip`
   with the new path. Check: same `GetUniqueId()`? Timeline item still present
   and playing? Clip color, markers, and metadata kept?
3. Repeat with `ReplaceClipPreserveSubClip` on a sub-clip.
4. Call `RelinkClips` with a folder containing the renamed file, to confirm it
   fails on the renamed name.
5. Run `ReplaceClip` on a clip whose source is missing, to see the return value
   and error.
6. Note the Resolve version (`resolve.GetVersionString()`), since
   `ReplaceClipPreserveSubClip` needs 20.0 or later.
