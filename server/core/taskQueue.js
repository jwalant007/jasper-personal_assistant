/**
 * J.A.S.P.E.R. Sprint 01 — Part 6: Centralized Priority-Based Task Queue
 *
 * Features:
 *   - Priority scheduling (CRITICAL > HIGH > NORMAL > LOW, FIFO within same priority)
 *   - Configurable maximum concurrency limit
 *   - Duplicate-execution protection (in-flight & queued ID tracking)
 *   - Immediate cancellation of queued tasks
 *   - Safe error isolation (one failing runner never stalls the queue)
 */
'use strict';

const PRIORITY_WEIGHT = Object.freeze({
  CRITICAL: 4,
  HIGH: 3,
  NORMAL: 2,
  LOW: 1
});

function createTaskQueue({ maxConcurrent = 4, onUpdate = () => {} } = {}) {
  const queue = []; // { taskId, priority, enqueuedAt, run, resolve, reject, cancelled }
  const queuedIds = new Set();
  const runningIds = new Set();
  let runningCount = 0;

  function sortQueue() {
    queue.sort((a, b) => {
      const pw = (PRIORITY_WEIGHT[b.priority] || 2) - (PRIORITY_WEIGHT[a.priority] || 2);
      if (pw !== 0) return pw;
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  function drain() {
    while (runningCount < maxConcurrent && queue.length > 0) {
      const item = queue.shift();
      queuedIds.delete(item.taskId);
      if (item.cancelled) {
        item.resolve({ skipped: true, reason: 'CANCELLED_IN_QUEUE' });
        continue;
      }
      if (runningIds.has(item.taskId)) {
        item.resolve({ skipped: true, reason: 'ALREADY_RUNNING' });
        continue;
      }

      runningCount += 1;
      runningIds.add(item.taskId);
      try { onUpdate({ type: 'started', taskId: item.taskId, runningCount, queuedCount: queue.length }); } catch {}

      Promise.resolve()
        .then(() => item.run())
        .then(
          (res) => item.resolve(res),
          (err) => item.reject(err)
        )
        .finally(() => {
          runningCount = Math.max(0, runningCount - 1);
          runningIds.delete(item.taskId);
          try { onUpdate({ type: 'finished', taskId: item.taskId, runningCount, queuedCount: queue.length }); } catch {}
          drain();
        });
    }
  }

  function enqueue({ taskId, priority = 'NORMAL', run }) {
    if (!taskId || typeof run !== 'function') {
      return Promise.reject(new Error('taskId and run function are required to enqueue.'));
    }
    if (queuedIds.has(taskId) || runningIds.has(taskId)) {
      return Promise.resolve({ skipped: true, reason: 'DUPLICATE_IN_QUEUE' });
    }
    return new Promise((resolve, reject) => {
      const item = {
        taskId,
        priority: PRIORITY_WEIGHT[priority] ? priority : 'NORMAL',
        enqueuedAt: Date.now(),
        run,
        resolve,
        reject,
        cancelled: false
      };
      queue.push(item);
      queuedIds.add(taskId);
      sortQueue();
      try { onUpdate({ type: 'enqueued', taskId, priority: item.priority, runningCount, queuedCount: queue.length }); } catch {}
      drain();
    });
  }

  function cancel(taskId) {
    const idx = queue.findIndex(item => item.taskId === taskId);
    if (idx === -1) return { removedFromQueue: false, isRunning: runningIds.has(taskId) };
    const [item] = queue.splice(idx, 1);
    item.cancelled = true;
    queuedIds.delete(taskId);
    item.resolve({ skipped: true, reason: 'CANCELLED_IN_QUEUE' });
    try { onUpdate({ type: 'cancelled', taskId, runningCount, queuedCount: queue.length }); } catch {}
    return { removedFromQueue: true, isRunning: false };
  }

  function getStatus() {
    return {
      maxConcurrent,
      runningCount,
      queuedCount: queue.length,
      runningTaskIds: [...runningIds],
      queuedTaskIds: queue.map(q => ({ taskId: q.taskId, priority: q.priority, enqueuedAt: q.enqueuedAt }))
    };
  }

  return {
    enqueue,
    cancel,
    isQueued: (taskId) => queuedIds.has(taskId),
    isRunning: (taskId) => runningIds.has(taskId),
    getStatus
  };
}

module.exports = {
  PRIORITY_WEIGHT,
  createTaskQueue
};
