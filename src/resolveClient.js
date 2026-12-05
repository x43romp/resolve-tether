const PLUGIN_ID = 'com.rompdigital.tether';

// The only module that talks to Resolve. Uses the Promise API (Resolve Studio 20.1+).
function createResolveClient(WorkflowIntegration) {
  let initObj = null;
  let resolve = null;
  let clipsById = new Map();

  async function getResolve() {
    if (resolve) return resolve;
    if (!initObj) initObj = await WorkflowIntegration.InitializePromise(PLUGIN_ID);
    if (!initObj) throw new Error('Could not initialize the Resolve connection.');
    resolve = WorkflowIntegration.GetResolvePromise();
    return resolve;
  }

  async function getProject() {
    const r = await getResolve();
    const pm = await r.GetProjectManager();
    const project = await pm.GetCurrentProject();
    if (!project) throw new Error('No project is open in Resolve.');
    return project;
  }

  async function getProjectMediaLocation() {
    const project = await getProject();
    const settings = await project.GetSettings();
    return (settings && settings.projectMediaLocation) || '';
  }

  async function walk(folder, out) {
    const clips = (await folder.GetClipList()) || [];
    for (const clip of clips) {
      const props = (await clip.GetClipProperty()) || {};
      const id = await clip.GetUniqueId();
      clipsById.set(id, clip);
      out.push({ id, name: props['Clip Name'] || '', filePath: props['File Path'] || '' });
    }
    const subs = (await folder.GetSubFolderList()) || [];
    for (const sub of subs) await walk(sub, out);
  }

  async function listClips() {
    const project = await getProject();
    const mediaPool = await project.GetMediaPool();
    const root = await mediaPool.GetRootFolder();
    clipsById = new Map();
    const out = [];
    await walk(root, out);
    return out;
  }

  async function getCurrentPath(clipId) {
    const clip = clipsById.get(clipId);
    if (!clip) return null;
    const props = (await clip.GetClipProperty()) || {};
    return props['File Path'] || '';
  }

  async function replaceClip(clipId, absolutePath) {
    const clip = clipsById.get(clipId);
    if (!clip) return false;
    return Boolean(await clip.ReplaceClip(absolutePath));
  }

  async function getClipInfo(clipId) {
    const clip = clipsById.get(clipId);
    if (!clip) return null;
    return { id: await clip.GetUniqueId(), properties: (await clip.GetClipProperty()) || {} };
  }

  async function getVersionString() {
    const r = await getResolve();
    return r.GetVersionString();
  }

  function cleanUp() {
    WorkflowIntegration.CleanUp(); // blocking call
    initObj = null;
    resolve = null;
    clipsById = new Map();
  }

  return { getProjectMediaLocation, listClips, getCurrentPath, replaceClip, getClipInfo, getVersionString, cleanUp };
}

module.exports = { createResolveClient, PLUGIN_ID };
