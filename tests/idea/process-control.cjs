const { spawn } = require('node:child_process');

// Separate POSIX process groups keep cancellation scoped to owned test workers.
async function runOwnedProcess(command, args, options = {}) {
  const { timeoutMillis, graceMillis = 2000, onStart, completeWhen, label = 'Test process', ...spawnOptions } = options;
  const child = spawn(command, args, { ...spawnOptions, detached: true });
  let interrupted;
  let escalation;
  let timeout;
  let completionPoll;
  let completed = false;
  const completion = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => resolve(code));
  });
  function signalGroup(signal) {
    if (!child.pid) return;
    try { process.kill(-child.pid, signal); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  function stop(reason) {
    if (interrupted) return;
    interrupted = reason;
    signalGroup('SIGTERM');
    escalation = setTimeout(() => signalGroup('SIGKILL'), graceMillis);
    escalation.unref();
  }
  if (completeWhen) completionPoll = setInterval(() => {
    if (interrupted || completed || !completeWhen()) return;
    completed = true;
    clearTimeout(timeout);
    signalGroup('SIGTERM');
    escalation = setTimeout(() => signalGroup('SIGKILL'), graceMillis);
  }, 25);
  const interrupt = () => stop('interrupted');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  if (timeoutMillis) timeout = setTimeout(() => stop('timed out'), timeoutMillis);
  try {
    if (child.pid) onStart?.(child);
    const code = await completion;
    // A finished group leader may leave a descendant that ignored SIGTERM.
    // The group is owned exclusively by this completed test worker.
    signalGroup('SIGKILL');
    if (interrupted) throw new Error(`${label} ${interrupted}; its owned process group was stopped`);
    return completed ? 0 : code;
  } finally {
    clearTimeout(timeout);
    clearTimeout(escalation);
    clearInterval(completionPoll);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

module.exports = { runOwnedProcess };
