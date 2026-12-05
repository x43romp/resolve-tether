# DaVinci Resolve Studio: Workflow Integrations (self-contained LLM reference)

Covers Resolve 19.0.2 to 20.1 (Electron 36.3.2 in 20.1). Requires **Resolve Studio**.
Everything needed to write a plugin or script is inline below. Only the Resolve scripting object model (the complete method list of Project, MediaPool, Timeline, etc.) is out of scope; the methods listed in section 6 are those confirmed by working samples. Use other method names only if you know them to exist.

---

## 1. Two integration types

| Type | Language | UI | OS | Entry |
|---|---|---|---|---|
| Plugin | JavaScript (Electron app) | HTML window | macOS, Windows (no Linux) | `manifest.xml` -> `<FilePath>` (main.js) |
| Script | Python or Lua, run inside Resolve | Resolve's Qt `UIManager`, PyQt, or none | macOS, Windows, Linux | the `.py` file itself |

Both show up under **Workspace > Workflow Integrations** after Resolve starts (restart Resolve after adding or editing).

## 2. Install location

Place the plugin folder (or script file) in:
- macOS: `/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/`
- Windows: `%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\`

Resolve scans this directory at startup, reads each plugin's `manifest.xml`, and makes a menu entry. Selecting it loads the plugin in its own window.

## 3. Plugin layout

```
com.<company>.<plugin_name>/
  manifest.xml
  package.json            # {"name","version","description","main":"main.js","scripts":{"start":"electron ."}}
  main.js                 # Electron main process
  preload.js              # contextBridge IPC
  renderer.js             # loaded by index.html
  index.html
  WorkflowIntegration.node   # native module, ships with Resolve's developer package; use the newest version
  node_modules/  js/  css/  img/
```

`manifest.xml`:
```xml
<?xml version="1.0" encoding="UTF-8"?>
<BlackmagicDesign>
    <Plugin>
        <Id>com.blackmagicdesign.resolve.sampleplugin</Id>  <!-- unique; must equal Initialize() arg -->
        <Name>Sample Plugin</Name>                          <!-- menu label -->
        <Version>1.0</Version>
        <Description>Sample Plugin</Description>
        <FilePath>main.js</FilePath>                        <!-- entry point -->
    </Plugin>
</BlackmagicDesign>
```

## 4. WorkflowIntegration module API

```js
const WorkflowIntegration = require('./WorkflowIntegration.node');
```

| Function | Returns | Notes |
|---|---|---|
| `GetInfo()` | `{version}` | e.g. `'2.0.0'` |
| `Initialize(pluginId)` | bool | pluginId = manifest `<Id>` |
| `InitializePromise(pluginId)` | Promise\<bool\> | 20.1+ |
| `GetResolve()` | Resolve object | synchronous object tree |
| `GetResolvePromise()` | Promise\<Resolve\> | every later call on returned objects returns a Promise (20.1+) |
| `RegisterCallback(name, fn)` | bool | `fn` has no arguments |
| `DeregisterCallback(name)` | bool | |
| `CleanUp()` | bool | blocking; call once when the plugin quits |
| `SetAPITimeout(secs)` | bool | default no timeout; 0 disables |

Callback names: `'RenderStart'`, `'RenderStop'`, `'ResolveQuit'`.
There is no console-based scripting; log to your own window's console.

Minimal use:
```js
if (WorkflowIntegration.Initialize('com.blackmagicdesign.resolve.sampleplugin')) {
    const resolve = WorkflowIntegration.GetResolve();
    resolve.GetProjectManager().CreateProject("Hello World");
}
```

## 5. Plugin architectures

Since Resolve 19.0.2 Electron enforces **process sandbox + context isolation**. Old plugins must be updated or use compatibility mode.

### 5a. Recommended: sandboxed (Resolve calls in main process, IPC to renderer)

**main.js**
```js
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const WorkflowIntegration = require('./WorkflowIntegration.node');
const PLUGIN_ID = 'com.blackmagicdesign.resolve.sampleplugin';

let mainWindow, resolveObj = null, projectManagerObj = null;

function debugLog(m) { mainWindow.webContents.executeJavaScript("console.log('MAIN:', '" + m + "');"); }

async function getResolve() {
    if (!resolveObj) {
        if (!await WorkflowIntegration.Initialize(PLUGIN_ID)) { debugLog('Init failed'); return null; }
        resolveObj = await WorkflowIntegration.GetResolve();
    }
    return resolveObj;
}
async function getProjectManager() {
    if (!projectManagerObj) { const r = await getResolve(); if (r) projectManagerObj = await r.GetProjectManager(); }
    return projectManagerObj;
}
async function getCurrentProject() { const pm = await getProjectManager(); return pm ? await pm.GetCurrentProject() : null; }
async function getMediaPool()      { const p = await getCurrentProject();  return p ? await p.GetMediaPool() : null; }
async function getRootFolder()     { const mp = await getMediaPool();      return mp ? await mp.GetRootFolder() : null; }

async function getFolder(root, name) {                // find sub-bin by name
    const list = await root.GetSubFolderList();
    for (const f of list || []) if (await f.GetName() === name) return f;
    return null;
}
async function getTimeline(project, name) {          // timeline index is 1-based
    const n = await project.GetTimelineCount();
    for (let i = 1; i <= n; i++) { const t = await project.GetTimelineByIndex(i); if (t && await t.GetName() === name) return t; }
    return null;
}

async function openPage(e, page) { const r = await getResolve(); if (!r) return false; if (await r.GetCurrentPage() === page) return true; return await r.OpenPage(page); }
async function createProject(e, name) { const pm = await getProjectManager(); return pm ? !!(await pm.CreateProject(name)) : false; }
async function createBin(e, name) { const mp = await getMediaPool(); const root = await mp.GetRootFolder(); return !!(await mp.AddSubFolder(root, name)); }
async function addClips(e, paths) { const r = await getResolve(); const ms = await r.GetMediaStorage(); return !!(await ms.AddItemListToMediaPool(paths)); }
async function createTimeline(e, name) {
    const mp = await getMediaPool(); const cur = await mp.GetCurrentFolder();
    const clips = await cur.GetClipList(); if (!clips || !clips.length) return false;
    return !!(await mp.CreateTimelineFromClips(name, clips));
}
async function renderTimeline(e, preset, dir, name) {
    const p = await getCurrentProject(); if (!p || !await p.GetCurrentTimeline()) return false;
    if (!await p.LoadRenderPreset(preset)) return false;
    if (!await p.SetRenderSettings({ TargetDir: dir, CustomName: name })) return false;
    const jobId = await p.AddRenderJob(); if (!jobId) return false;
    return await p.StartRendering(jobId);
}
async function selectClipsToAdd() {
    const r = await dialog.showOpenDialog({ title: 'Select Media Files', properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
}
async function cleanup() { const ok = WorkflowIntegration.CleanUp(); resolveObj = projectManagerObj = null; return ok; }

app.whenReady().then(() => {
    ipcMain.handle('resolve:openPage', openPage);
    ipcMain.handle('resolve:createProject', createProject);
    ipcMain.handle('resolve:createBin', createBin);
    ipcMain.handle('resolve:selectClipsToAdd', selectClipsToAdd);
    ipcMain.handle('resolve:addClips', addClips);
    ipcMain.handle('resolve:createTimeline', createTimeline);
    ipcMain.handle('resolve:renderTimeline', renderTimeline);
    ipcMain.handle('resolve:cleanupResolveInterface', cleanup);
    mainWindow = new BrowserWindow({ width: 900, height: 825, useContentSize: true,
        webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    mainWindow.on('close', () => app.quit());
    mainWindow.loadFile('index.html');
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) { /* recreate window */ } });
```
Other handlers in the full sample follow the same shape: `saveProject` (`pm.SaveProject()`), `openProject` (`pm.LoadProject(name)`), `selectBin` (`mp.SetCurrentFolder(folder)`), `deleteBin` (`mp.DeleteFolders([folder])`), `selectTimeline` (`project.SetCurrentTimeline(t)`), `getRenderPresets`.

**preload.js**
```js
const { contextBridge, ipcRenderer } = require('electron/renderer');
contextBridge.exposeInMainWorld('resolveAPI', {
    openPage: (p) => ipcRenderer.invoke('resolve:openPage', p),
    createProject: (n) => ipcRenderer.invoke('resolve:createProject', n),
    createBin: (n) => ipcRenderer.invoke('resolve:createBin', n),
    selectClipsToAdd: () => ipcRenderer.invoke('resolve:selectClipsToAdd'),
    addClips: (paths) => ipcRenderer.invoke('resolve:addClips', paths),
    createTimeline: (n) => ipcRenderer.invoke('resolve:createTimeline', n),
    renderTimeline: (preset, dir, name) => ipcRenderer.invoke('resolve:renderTimeline', preset, dir, name),
    cleanupResolveInterface: () => ipcRenderer.invoke('resolve:cleanupResolveInterface'),
});
```

**renderer.js** (loaded by `<script src="renderer.js">` in index.html; buttons use `onclick`)
```js
window.addEventListener('beforeunload', async () => { await window.resolveAPI.cleanupResolveInterface(); });
function createProject() {
    const name = document.getElementById('projName').value;
    if (!name) { alert('Project name is empty'); return; }
    window.resolveAPI.createProject(name);
}
async function renderTimeline() {
    await window.resolveAPI.openPage('deliver');
    window.resolveAPI.renderTimeline(document.getElementById('cbRenderPreset').value,
        document.getElementById('targetDirPath').value, document.getElementById('targetClipName').value);
}
```
Rules: return only plain data (strings, numbers, booleans, arrays, plain objects) from `ipcMain.handle`; never return Resolve objects. Re-fetch project, media pool and timeline objects per action since the user can change them in Resolve.

### 5b. Promise variant (Resolve 20.1+)
Same structure as 5a, with these differences: `await WorkflowIntegration.InitializePromise(ID)` once (before any parallel calls), then `WorkflowIntegration.GetResolvePromise()`. Every method on every returned object, including getters like `GetName()`, returns a Promise.
```js
let initObj = null, resolvePromiseObj = null;
async function getResolvePromise() {
    if (resolvePromiseObj) return resolvePromiseObj;
    if (!initObj) initObj = await WorkflowIntegration.InitializePromise(PLUGIN_ID);
    if (!initObj) return null;
    resolvePromiseObj = WorkflowIntegration.GetResolvePromise();
    return resolvePromiseObj;
}
async function getRenderPresets() {
    const r = await getResolvePromise();
    const pm = await r.GetProjectManager();
    const proj = await pm.GetCurrentProject();
    return await proj.GetRenderPresetList();       // promise sample uses GetRenderPresetList; sync sample used GetRenderPresets
}
// then-style also works: resolve.GetProjectManager().then(pm => pm.CreateProject(n).then(...), err => ...)
```
Prefer async/await over deeply nested `.then`. `CleanUp()` is still a blocking call.

### 5c. Compatibility mode (legacy, non-sandboxed; for plugins written for <= 19.0.1)
Not recommended by Electron. Renderer talks to Resolve directly.
```js
// main.js: BrowserWindow webPreferences
webPreferences: { preload: path.join(__dirname, 'preload.js'),
                  nodeIntegration: true,      // lets preload require the .node file
                  contextIsolation: false }   // lets renderer see window.* functions from preload

// preload.js
const WorkflowIntegration = require('./WorkflowIntegration.node');
const PLUGIN_ID = 'com.blackmagicdesign.resolve.compatiblesampleplugin';
window.GetResolveInterface = function () {
    if (!WorkflowIntegration.Initialize(PLUGIN_ID)) { alert('Init failed'); return null; }
    return WorkflowIntegration.GetResolve() || null;
};
window.CleanupResolveInterface = function () { WorkflowIntegration.CleanUp(); };

// renderer.js
const resolve = window.GetResolveInterface();
resolve.GetProjectManager().CreateProject('X');
window.addEventListener('beforeunload', () => window.CleanupResolveInterface());
```

### 5d. Script-test host (for experimenting with JS snippets; do not ship)
Plugin whose renderer has a textarea and a Run button. Preload exposes `runTestScript: (s) => ipcRenderer.send('runTestScript', s)`; main does `ipcMain.on('runTestScript', (e, s) => eval(s))` and defines helpers:
```js
function consoleLog(m) { mainWindow.webContents.executeJavaScript(`console.log('${m}');`); }
function showAlert(m)  { mainWindow.webContents.executeJavaScript(`alert('${m}');`); }
```
Snippets run in the main process, so they may `require('./WorkflowIntegration.node')`, call `Initialize` with the host plugin's own `<Id>`, and use `consoleLog`/`showAlert`. The `eval` makes this a testing tool only.

## 6. Resolve scripting calls confirmed by samples

Object chain: `resolve` -> `GetProjectManager()` -> `GetCurrentProject()` -> `GetMediaPool()` -> `GetRootFolder()`; also `resolve.GetMediaStorage()`.

| Area | Calls |
|---|---|
| Pages | `resolve.OpenPage("media" \| "edit" \| "deliver")`, `resolve.GetCurrentPage()` |
| Projects | `pm.CreateProject(name)`, `pm.LoadProject(name)`, `pm.SaveProject()`, `pm.GetCurrentProject()` |
| Bins | `mp.AddSubFolder(parent, name)`, `mp.SetCurrentFolder(f)`, `mp.GetCurrentFolder()`, `mp.GetRootFolder()`, `folder.GetSubFolderList()`, `folder.GetName()`, `folder.GetClipList()`, `mp.DeleteFolders([f])`, `mp.DeleteClips([c])` |
| Media | `mediaStorage.AddItemListToMediaPool(pathOrArray)` -> clip list, `mp.ImportMedia(pathOrList)`, `clip.GetClipProperty("Frames" \| "File Path" \| "Date Added")`, `clip.LinkProxyMedia(path)` |
| Timelines | `mp.CreateTimelineFromClips(name, clipOrList)`, `project.GetTimelineCount()`, `project.GetTimelineByIndex(i)` (1-based), `project.GetCurrentTimeline()`, `project.SetCurrentTimeline(t)`, `timeline.GetName()`, `GetStartFrame()`, `GetEndFrame()` |
| Markers (clip and timeline share the API) | `AddMarker(frame, color, name, note, duration[, customData])`, `GetMarkers()` -> `{frameId: info}`, `GetMarkerByCustomData(s)`, `UpdateMarkerCustomData(frame, s)`, `GetMarkerCustomData(frame)`, `DeleteMarkersByColor(color)`, `DeleteMarkerAtFrame(frame)`, `DeleteMarkerByCustomData(s)` |
| Render | `project.GetRenderPresets()` or `GetRenderPresetList()`, `LoadRenderPreset(name)`, `SetRenderSettings({TargetDir, CustomName})`, `AddRenderJob()` -> jobId, `StartRendering([jobId])`, `GetRenderJobList()` |

Recipes:
- **Create project and render**: `CreateProject` -> `OpenPage('media')` -> `clips = mediaStorage.AddItemListToMediaPool(path)` -> `mp.CreateTimelineFromClips(tlName, clips[0])` -> `OpenPage('deliver')` -> `SetRenderSettings({TargetDir, CustomName})` -> `AddRenderJob()` -> `StartRendering()`.
- **Nested bins with a clip**: `root = mp.GetRootFolder(); mp.SetCurrentFolder(root); b1 = mp.AddSubFolder(root,"Bin1"); b2 = mp.AddSubFolder(b1,"Bin2"); mp.SetCurrentFolder(b2); mediaStorage.AddItemListToMediaPool(path)`.
- **Delete everything in root**: `bins = root.GetSubFolderList(); if (bins && bins[0]) mp.DeleteFolders(bins); clips = root.GetClipList(); if (clips && clips[0]) mp.DeleteClips(clips);`
- **Markers**: `clip.AddMarker(20, "Blue", "Marker2", "note", 1, "My Custom Data")`; iterate `for (const [frameId, info] of Object.entries(clip.GetMarkers()))`. Marker positions are frames; check `GetClipProperty("Frames")` (string, `parseInt`) or timeline `end - start` first.
- **Render with FCPXML output**: `project.LoadRenderPreset("FCP - Final Cut Pro X"); project.SetRenderSettings({TargetDir: dir}); project.AddRenderJob(); project.StartRendering();`
- **Render callbacks**: 
  ```js
  WorkflowIntegration.RegisterCallback('RenderStart', () => { /* ... */ WorkflowIntegration.DeregisterCallback('RenderStart'); });
  WorkflowIntegration.RegisterCallback('RenderStop',  () => { /* ... */ });
  project.StartRendering();
  ```
Always null-check results: no current project/timeline returns null, lists may be empty or null, adding media can return an empty list.

## 7. Python/Lua scripts with UIManager

Drop the `.py` into the install directory. Resolve injects globals **`resolve`**, **`project`**, **`fusion`**, **`bmd`**; no `Initialize`/`CleanUp`. Third-party modules (PyQt, asset-management SDKs) may be imported; a UI is optional.

Core objects:
```python
ui = fusion.UIManager
dispatcher = bmd.UIDispatcher(ui)
```
Complete skeleton:
```python
winID = "com.company.MyScript"            # unique -> single instance
win = ui.FindWindow(winID)
if win:
    win.Show(); win.Raise(); exit()

win = dispatcher.AddWindow(
    {'ID': winID, 'Geometry': [100, 100, 600, 500], 'WindowTitle': "My Script"},
    ui.VGroup([
        ui.Label({'Text': "<b>Title</b>", 'Weight': 0}),
        ui.TextEdit({'ID': 'txt', 'TabStopWidth': 28, 'LineWrapMode': "NoWrap", 'AcceptRichText': False,
                     'Lexer': "python",     # also lua, html, json, xml, markdown, cpp, glsl
                     'Font': ui.Font({'Family': "Sans Mono", 'PixelSize': 12, 'MonoSpaced': True})}),
        ui.HGroup({'Weight': 0}, [
            ui.Button({'ID': 'go', 'Text': "Execute"}), ui.HGap(2),
            ui.Button({'ID': 'clr', 'Text': "Clear"}), ui.HGap(0, 2),
        ]),
    ]))

def OnClose(ev): dispatcher.ExitLoop()
def OnExec(ev):  exec(win.Find('txt').PlainText)       # `resolve` global is available
def OnClear(ev): win.Find('txt').PlainText = ""

win.On[winID].Close = OnClose
win.On['go'].Clicked = OnExec
win.On['clr'].Clicked = OnClear
win.Find('txt').PlainText = 'project = resolve.GetProjectManager().CreateProject("Hello World")'
win.Show()
dispatcher.RunLoop()                     # blocks until ExitLoop()
```
Larger pattern: one class per feature with `get_ui()` returning a layout and `connect_handlers(win)` assigning `win.On[id].Clicked`; compose with `dispatcher.AddWindow(props, ui.VGroup([ex.get_ui() for ex in examples]))`.

Media-import example calls:
```python
mp = resolve.GetProjectManager().GetCurrentProject().GetMediaPool()
path = fusion.RequestFile()                                    # single file picker
mp.ImportMedia(str(path))
sel = fusion.RequestFile("", "", {'FReqB_Multi': True})       # multi; args: (path, file, options)
d = eval(str(sel)); parent = d.pop('Path'); paths = [parent + v for v in d.values()]
mp.ImportMedia(paths)
clips = mp.GetCurrentFolder().GetClipList()
clip.GetClipProperty("Date Added")                             # format '%a %b %d %Y %H:%M:%S'
clip.LinkProxyMedia(str(proxyPath))
```
`fusion.MapPath("AllData:../Support/...")` resolves Resolve data paths (e.g. for image assets in HTML labels).

### Dispatcher / UIManager functions
- UIDispatcher: `AddWindow(props, children)`, `AddDialog(props, children)`, `int RunLoop()`, `ExitLoop(int)`. `props` and children may be one dict/list, or a single dict containing both.
- UIManager: `FindWindow(ID)`, `FindWindows(ID)`, `QueueEvent(element, event, info)`.

### Elements and attributes
Common to all: `Enabled, Hidden, Visible, Font, WindowTitle, BackgroundColor, Geometry, ToolTip, StatusTip, StyleSheet, WindowOpacity, MinimumSize, MaximumSize, FixedSize`, plus `ID`, `Weight`.
- Label: Text, Alignment, FrameStyle, WordWrap, Indent, Margin (renders basic HTML in Text; Button too)
- Button: Text, Down, Checkable, Checked, Icon, IconSize, Flat
- CheckBox: Text, Down, Checkable, Checked, Tristate, CheckState
- ComboBox: ItemText[], Editable, CurrentIndex, CurrentText, Count
- SpinBox: Value, Minimum, Maximum, SingleStep, Prefix, Suffix, Alignment, ReadOnly, Wrapping
- Slider: Value, Minimum, Maximum, SingleStep, PageStep, Orientation, Tracking, SliderPosition
- LineEdit: Text, PlaceholderText, Font, MaxLength, ReadOnly, Modified, ClearButtonEnabled
- TextEdit: Text, PlainText, PlaceholderText, HTML, Font, Alignment, ReadOnly, TextColor, TextBackgroundColor, TabStopWidth, Lexer, LexerColors, LineWrapMode, AcceptRichText
- ColorPicker: Text, Color, Tracking, DoAlpha
- Font: Family, StyleName, PointSize, PixelSize, Bold, Italic, Underline, Overline, StrikeOut, Kerning, Weight, Stretch, MonoSpaced, StyleStrategy
- Icon: File
- TabBar: CurrentIndex, TabsClosable, Expanding, AutoHide, Movable, DrawBase, UsesScrollButtons, DocumentMode, ChangeCurrentOnDrag; arrays TabText[], TabToolTip[], TabWhatsThis[], TabTextColor[]
- Tree: ColumnCount, SortingEnabled, ItemsExpandable, ExpandsOnDoubleClick, AutoExpandDelay, HeaderHidden, IconSize, RootIsDecorated, Animated, AllColumnsShowFocus, WordWrap, TreePosition, SelectionBehavior, SelectionMode, UniformRowHeights, Indentation, VerticalScrollMode, HorizontalScrollMode, AutoScroll, AutoScrollMargin, TabKeyNavigation, AlternatingRowColors, FrameStyle, LineWidth, MidLineWidth, FrameRect, FrameShape, FrameShadow; array ColumnWidth[]
- TreeItem: Selected, Hidden, Expanded, Disabled, FirstColumnSpanned, Flags, ChildIndicatorPolicy; arrays Text[], StatusTip[], ToolTip[], WhatsThis[], SizeHint[], TextAlignment[], CheckState[], BackgroundColor[], TextColor[], Icon[], Font[] (zero-based, e.g. `item.Text[2] = "x"`)

Layout: `ui.VGroup`, `ui.HGroup` (`Spacing`, `Weight`), `ui.HGap(n[, weight])`, `ui.VGap(n[, weight])`. Weight 0 = minimum size; other weights share space proportionally. Attributes can be set at creation or later (`win.Find('btn').Text = "..."`).

Element methods (all): `Show Hide Raise Lower Close()->bool Find(ID) GetChildren AddChild RemoveChild SetParent Move(pt) Resize(size) Size() Pos() HasFocus SetFocus(reason) FocusWidget IsActiveWindow SetTabOrder Update Repaint SetPaletteColor(r,g,b) QueueEvent(name, info) GetItems()`. Focus reasons: `"MouseFocusReason"`, `"TabFocusReason"`, `"ActiveWindowFocusReason"`, `"OtherFocusReason"`, ...
Per-type methods:
- Label: SetSelection, HasSelection, SelectedText, SelectionStart
- Button/CheckBox: Click, Toggle, AnimateClick
- ComboBox: AddItem, InsertItem, AddItems, InsertItems, InsertSeparator, RemoveItem, Clear, SetEditText, ClearEditText, Count, ShowPopup, HidePopup
- SpinBox: SetRange, StepBy, StepUp, StepDown, SelectAll, Clear
- Slider: SetRange, TriggerAction
- LineEdit: SetSelection, HasSelectedText, SelectedText, SelectionStart, SelectAll, Clear, Cut, Copy, Paste, Undo, Redo, Deselect, Insert, Backspace, Del, Home, End, CursorPositionAt
- TextEdit: InsertPlainText, InsertHTML, Append, SelectAll, Clear, Cut, Copy, Paste, Undo, Redo, ScrollToAnchor, ZoomIn, ZoomOut, EnsureCursorVisible, MoveCursor, CanPaste, AnchorAt, Find
- TabBar: AddTab, InsertTab, Count, RemoveTab, MoveTab
- Tree: AddTopLevelItem, InsertTopLevelItem, SetHeaderLabel(s), CurrentColumn, SortColumn, TopLevelItemCount, CurrentItem, TopLevelItem, TakeTopLevelItem, InvisibleRootItem, HeaderItem, IndexOfTopLevelItem, ItemAbove, ItemBelow, ItemAt, Clear, VisualItemRect, SetHeaderItem, InsertTopLevelItems, AddTopLevelItems, SelectedItems, FindItems, SortItems, ScrollToItem, ResetIndentation, SortByColumn, FrameWidth
- TreeItem: AddChild, InsertChild, RemoveChild, SortChildren, InsertChildren, AddChildren, IndexOfChild, Clone, TreeWidget, Parent, Child, TakeChild, ChildCount, ColumnCount
- Window: Show, Hide, RecalcLayout. Dialog: Exec, IsRunning, Done, RecalcLayout

### Events
Assign with `win.On[ID].Event = fn` (or `win.On.myID.Event = fn`); `fn(ev)` receives a dict (who, what, when, sender, modifiers, plus event-specific keys).
- Button, CheckBox: Clicked, Toggled, Pressed, Released
- ComboBox: CurrentIndexChanged, CurrentTextChanged, TextEdited, EditTextChanged, EditingFinished, ReturnPressed, Activated
- SpinBox: ValueChanged, EditingFinished
- Slider: ValueChanged, SliderMoved, ActionTriggered, SliderPressed, SliderReleased, RangeChanged
- LineEdit: TextChanged, TextEdited, EditingFinished, ReturnPressed, SelectionChanged, CursorPositionChanged
- TextEdit: TextChanged, SelectionChanged, CursorPositionChanged
- ColorPicker: ColorChanged
- TabBar: CurrentChanged, CloseRequested, TabMoved, TabBarClicked, TabBarDoubleClicked
- Tree: CurrentItemChanged, ItemClicked, ItemPressed, ItemActivated, ItemDoubleClicked, ItemChanged, ItemEntered, ItemExpanded, ItemCollapsed, ItemSelectionChanged
- Window: Close, Show, Hide, Resize, MousePress, MouseRelease, MouseDoubleClick, MouseMove, Wheel, KeyPress, KeyRelease, FocusIn, FocusOut, ContextMenu, Enter, Leave, Move
- Event extras: Mouse* have Pos, GlobalPos, Button, Buttons; Wheel has Pos, GlobalPos, Buttons, Delta, PixelDelta, AngleDelta, Orientation, Phase; Key* have Key, Text, IsAutoRepeat, Count; ContextMenu has Pos, GlobalPos; Move has Pos, OldPos; Focus* has Reason.
- Some events are off by default (Clicked and Close are on). Enable with `'Events': {'SliderMoved': True}` on the element.
- Qt widget docs apply to element behavior.

## 8. Checklist and pitfalls

1. `manifest.xml` `<Id>` must equal the string passed to `Initialize`/`InitializePromise`.
2. Put the newest `WorkflowIntegration.node` beside `main.js`.
3. Restart Resolve after adding or changing a plugin.
4. New plugins: sandbox pattern (5a). Only use `nodeIntegration: true` / `contextIsolation: false` to port old code.
5. Initialize once, cache, and call `CleanUp()` at quit (`beforeunload` -> IPC -> main).
6. Return plain data across IPC; null-check every Resolve result.
7. Timeline index (`GetTimelineByIndex`) is 1-based; marker positions are frames.
8. Promise mode: every call returns a Promise, including getters; await `InitializePromise` before issuing parallel calls.
9. `GetRenderPresets` vs `GetRenderPresetList`: both appear in samples; if one fails, try the other.
10. When Resolve shows a modal dialog, API calls could stall before 20.1; 20.1 improved this, and `SetAPITimeout(secs)` can bound waits.
11. Never ship `eval` of user text (the script-test host is for experiments only).
12. Version notes: 19.0.2 enforced sandbox/context isolation; 20.0 performance work; 20.1 Promise APIs, Electron 36.3.2, better large-list handling, fixes for unresponsive queries under modal dialogs.
