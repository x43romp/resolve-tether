// Runs scans and transfers one at a time and owns the two opt-in timers.
function createScheduler({
  settings, doScan, doTransfer,
  setIntervalFn = setInterval, clearIntervalFn = clearInterval,
}) {
  let busy = false;
  let lastScan = null;
  let timers = [];

  async function exclusive(fn) {
    if (busy) return { ok: false, reason: 'busy' };
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  }

  async function runScan() {
    return exclusive(async () => {
      const result = await doScan();
      if (result.ok) lastScan = result;
      return result;
    });
  }

  async function runTransfer() {
    return exclusive(async () => {
      if (!lastScan) return { ok: false, reason: 'Run a scan first.' };
      const pending = lastScan.results.filter((r) => r.status === 'stray');
      if (pending.length === 0) return { ok: true, results: [] };
      const result = await doTransfer({ pending, projectDir: lastScan.projectDir });
      if (result.ok) {
        const done = new Map(result.results.map((r) => [r.id, r.status]));
        lastScan = {
          ...lastScan,
          results: lastScan.results.map((r) =>
            (done.get(r.id) === 'copied' || done.get(r.id) === 'duplicate') ? { ...r, status: 'clean' } : r),
        };
      }
      return result;
    });
  }

  function stop() {
    for (const t of timers) clearIntervalFn(t);
    timers = [];
  }

  async function start() {
    stop();
    const s = await settings.get();
    // A tick that finds a run active returns { reason: 'busy' } and is dropped.
    if (s.scanTimerEnabled) timers.push(setIntervalFn(() => { runScan(); }, s.scanIntervalSeconds * 1000));
    if (s.autoTransferEnabled) timers.push(setIntervalFn(() => { runTransfer(); }, s.autoTransferIntervalSeconds * 1000));
  }

  return {
    runScan, runTransfer, start, stop,
    getLastScan: () => lastScan,
    isBusy: () => busy,
  };
}

module.exports = { createScheduler };
