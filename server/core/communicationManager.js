/**
 * J.A.S.P.E.R. Sprint 01 — Part 3: Dedicated Agent Communication Manager
 *
 * Mediates ALL communication between JASPER CORE and registered agents:
 *   - Enforces Protocol v1.1 UUID request & response schema validation.
 *   - Authenticates internal CORE ↔ Agent dispatch using a process-private HMAC-SHA256 secret.
 *   - Blocks direct agent-to-agent bypasses and unauthorized agent registration.
 *   - Verifies agent availability in the registry before dispatching.
 *   - Tracks active concurrent dispatches independently (Map keyed by request_id + task_id).
 *   - Prevents duplicate execution of in-flight tasks.
 *   - Handles timeouts, cancellations, invalid responses, network errors, and crashes safely.
 *   - Never retries non-idempotent or destructive operations automatically.
 */
'use strict';

const crypto = require('crypto');
const {
  PROTOCOL_VERSION,
  COMM_STATUSES,
  RISK_LEVELS,
  createStandardRequest,
  validateStandardRequest,
  createStandardResponse,
  validateStandardResponse
} = require('./protocol');
const { getAgentById, isAgentAvailable, attemptUnauthorizedRegistration } = require('./agentRegistry');
const { logEvent } = require('./logger');

const DEFAULT_COMM_TIMEOUT_MS = 25000;
const MAX_RECENT_EVENTS = 100;

const ERROR_CODES = Object.freeze({
  AGENT_UNAVAILABLE: 'AGENT_UNAVAILABLE',
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  TIMEOUT: 'TIMEOUT',
  NETWORK_FAILURE: 'NETWORK_FAILURE',
  AUTH_FAILURE: 'AUTH_FAILURE',
  PERMISSION_REJECTED: 'PERMISSION_REJECTED',
  AGENT_CRASH: 'AGENT_CRASH',
  MALFORMED_REQUEST: 'MALFORMED_REQUEST',
  CANCELLED: 'CANCELLED',
  UNAUTHORIZED_COMMUNICATION: 'UNAUTHORIZED_COMMUNICATION',
  DUPLICATE_TASK: 'DUPLICATE_TASK'
});

function classifyErrorCode(err) {
  if (!err) return ERROR_CODES.AGENT_CRASH;
  if (err.code && Object.values(ERROR_CODES).includes(err.code)) return err.code;
  const msg = String(err.message || err).toLowerCase();
  if (err.name === 'AbortError' || msg.includes('aborted') || msg.includes('cancelled')) return ERROR_CODES.CANCELLED;
  if (msg.includes('timed out') || msg.includes('timeout')) return ERROR_CODES.TIMEOUT;
  if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('fetch failed') || msg.includes('network')) {
    return ERROR_CODES.NETWORK_FAILURE;
  }
  if (msg.includes('unauthorized') || msg.includes('authentication') || msg.includes('401')) return ERROR_CODES.AUTH_FAILURE;
  if (msg.includes('forbidden') || msg.includes('permission') || msg.includes('403')) return ERROR_CODES.PERMISSION_REJECTED;
  return ERROR_CODES.AGENT_CRASH;
}

function createCommunicationManager(options = {}) {
  const {
    registryDeps = {},
    defaultTimeoutMs = DEFAULT_COMM_TIMEOUT_MS,
    broadcastFn = () => {}
  } = options;

  // Ephemeral internal HMAC secret — never exposed outside this manager or logged
  const internalSecret = crypto.randomBytes(32);
  const handlers = new Map(); // agentId -> async (request, { signal, authToken }) => response
  const activeDispatches = new Map(); // dispatchKey -> { request, startedAt, controller }
  const inFlightTaskKeys = new Set(); // `${task_id}:${target_agent}:${task_type}`
  const recentEvents = [];
  const stats = {
    dispatched: 0,
    succeeded: 0,
    failed: 0,
    rejectedRequests: 0,
    rejectedResponses: 0,
    timeouts: 0,
    unavailable: 0,
    duplicatesBlocked: 0,
    unauthorizedBlocked: 0,
    cancelled: 0
  };

  function signRequest(request) {
    const payload = `${request.request_id}:${request.task_id}:${request.source}:${request.target_agent}:${request.timestamp}`;
    return crypto.createHmac('sha256', internalSecret).update(payload).digest('hex');
  }

  function verifySignature(request, signature) {
    if (typeof signature !== 'string' || signature.length !== 64) return false;
    try {
      const expected = Buffer.from(signRequest(request), 'hex');
      const actual = Buffer.from(signature, 'hex');
      if (expected.length !== actual.length) return false;
      return crypto.timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  function recordEvent(type, details = {}) {
    const entry = {
      type,
      protocolVersion: PROTOCOL_VERSION,
      timestamp: new Date().toISOString(),
      ...details
    };
    recentEvents.unshift(entry);
    if (recentEvents.length > MAX_RECENT_EVENTS) recentEvents.length = MAX_RECENT_EVENTS;
    try {
      broadcastFn({ type: 'CORE_COMM_EVENT', event: entry, timestamp: entry.timestamp });
    } catch {}
    return entry;
  }

  /**
   * Only CORE (with valid internal capability flag) may bind handlers for registered agents.
   */
  function registerHandler(agentId, handlerFn, { authorizedByCore = false } = {}) {
    if (!authorizedByCore) {
      stats.unauthorizedBlocked += 1;
      logEvent('warn', 'comm.unauthorized_handler_registration', { agentId });
      return attemptUnauthorizedRegistration();
    }
    const def = getAgentById(agentId);
    if (!def) {
      stats.unauthorizedBlocked += 1;
      return { ok: false, error_code: ERROR_CODES.UNAUTHORIZED_COMMUNICATION, error: `Agent "${agentId}" is not in the approved CORE registry.` };
    }
    if (typeof handlerFn !== 'function') {
      return { ok: false, error_code: ERROR_CODES.MALFORMED_REQUEST, error: 'Handler must be a function.' };
    }
    handlers.set(agentId, handlerFn);
    return { ok: true, agentId, version: def.version };
  }

  /**
   * Reject direct agent-to-agent calls that attempt to bypass JASPER CORE.
   */
  function rejectDirectAgentMessage({ fromAgent, toAgent } = {}) {
    stats.unauthorizedBlocked += 1;
    logEvent('warn', 'comm.direct_bypass_blocked', { fromAgent, toAgent });
    recordEvent('UNAUTHORIZED_BYPASS_BLOCKED', { fromAgent, toAgent });
    return {
      ok: false,
      error_code: ERROR_CODES.UNAUTHORIZED_COMMUNICATION,
      error_message: `Direct communication from "${fromAgent}" to "${toAgent}" is prohibited. All messages must route through JASPER CORE.`
    };
  }

  function isRetryAllowed({ riskLevel = RISK_LEVELS.LOW, idempotent = false } = {}) {
    if (riskLevel === RISK_LEVELS.HIGH) return false;
    return idempotent === true;
  }

  function cancelDispatch(taskId) {
    let cancelledAny = false;
    for (const [key, entry] of activeDispatches.entries()) {
      if (entry.request.task_id === taskId) {
        try { entry.controller.abort(); } catch {}
        activeDispatches.delete(key);
        inFlightTaskKeys.delete(`${entry.request.task_id}:${entry.request.target_agent}:${entry.request.task_type}`);
        cancelledAny = true;
      }
    }
    if (cancelledAny) {
      stats.cancelled += 1;
      recordEvent('DISPATCH_CANCELLED', { task_id: taskId });
    }
    return cancelledAny;
  }

  /**
   * Dispatch a validated Protocol v1.1 request strictly from CORE to a registered agent.
   * Returns a strictly validated Protocol v1.1 response.
   */
  async function dispatch(rawRequest, opts = {}) {
    const started = Date.now();
    const timeoutMs = Math.max(20, Math.min(120000, Number(opts.timeoutMs) || defaultTimeoutMs));
    const externalSignal = opts.signal || null;

    // 1. Validate request structure
    const reqValidation = validateStandardRequest(rawRequest);
    if (!reqValidation.valid) {
      stats.rejectedRequests += 1;
      const errMsg = reqValidation.errors.join(' ');
      logEvent('warn', 'comm.invalid_request', { errors: reqValidation.errors });
      return createStandardResponse({
        request_id: rawRequest?.request_id || '',
        task_id: rawRequest?.task_id || '',
        agent_id: rawRequest?.target_agent || 'core',
        status: COMM_STATUSES.FAILED,
        result: null,
        error_code: ERROR_CODES.MALFORMED_REQUEST,
        error_message: errMsg,
        execution_time: Date.now() - started
      });
    }

    const request = rawRequest;

    // 2. Enforce CORE-only authority & internal HMAC authentication
    const signature = opts.internalSignature || (opts.fromCore === true ? signRequest(request) : null);
    if (request.source !== 'core' || !verifySignature(request, signature)) {
      stats.unauthorizedBlocked += 1;
      logEvent('warn', 'comm.unauthorized_dispatch', {
        requestId: request.request_id,
        taskId: request.task_id,
        source: request.source,
        targetAgent: request.target_agent
      });
      recordEvent('AUTH_FAILURE', { request_id: request.request_id, task_id: request.task_id, target_agent: request.target_agent });
      return createStandardResponse({
        request_id: request.request_id,
        task_id: request.task_id,
        agent_id: request.target_agent,
        status: COMM_STATUSES.FAILED,
        result: null,
        error_code: ERROR_CODES.UNAUTHORIZED_COMMUNICATION,
        error_message: 'Unauthorized dispatch: valid CORE origin and internal HMAC signature required.',
        execution_time: Date.now() - started
      });
    }

    // 3. Duplicate in-flight execution protection
    const dedupKey = `${request.task_id}:${request.target_agent}:${request.task_type}`;
    if (inFlightTaskKeys.has(dedupKey)) {
      stats.duplicatesBlocked += 1;
      logEvent('warn', 'comm.duplicate_blocked', { requestId: request.request_id, taskId: request.task_id, agentId: request.target_agent });
      return createStandardResponse({
        request_id: request.request_id,
        task_id: request.task_id,
        agent_id: request.target_agent,
        status: COMM_STATUSES.FAILED,
        result: null,
        error_code: ERROR_CODES.DUPLICATE_TASK,
        error_message: 'Duplicate task dispatch rejected while identical task is already running.',
        execution_time: Date.now() - started
      });
    }

    // 4. Verify registry availability & handler presence
    const avail = isAgentAvailable(request.target_agent, registryDeps);
    const handler = handlers.get(request.target_agent);
    if (!avail.available || !handler) {
      stats.unavailable += 1;
      const reason = !avail.available ? avail.reason : `No active communication handler bound for "${request.target_agent}".`;
      logEvent('warn', 'comm.agent_unavailable', { requestId: request.request_id, taskId: request.task_id, agentId: request.target_agent });
      recordEvent('AGENT_UNAVAILABLE', { request_id: request.request_id, task_id: request.task_id, agent_id: request.target_agent, error_code: ERROR_CODES.AGENT_UNAVAILABLE });
      return createStandardResponse({
        request_id: request.request_id,
        task_id: request.task_id,
        agent_id: request.target_agent,
        status: COMM_STATUSES.UNAVAILABLE,
        result: null,
        error_code: ERROR_CODES.AGENT_UNAVAILABLE,
        error_message: reason,
        execution_time: Date.now() - started
      });
    }

    // 5. Track active dispatch & wire AbortController + timeout
    const controller = new AbortController();
    if (externalSignal) {
      if (externalSignal.aborted) {
        stats.cancelled += 1;
        return createStandardResponse({
          request_id: request.request_id,
          task_id: request.task_id,
          agent_id: request.target_agent,
          status: COMM_STATUSES.CANCELLED,
          result: null,
          error_code: ERROR_CODES.CANCELLED,
          error_message: 'Task cancelled before dispatch.',
          execution_time: Date.now() - started
        });
      }
      externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    inFlightTaskKeys.add(dedupKey);
    activeDispatches.set(request.request_id, { request, startedAt: started, controller });
    stats.dispatched += 1;

    recordEvent('REQUEST_DISPATCHED', {
      request_id: request.request_id,
      task_id: request.task_id,
      agent_id: request.target_agent,
      task_type: request.task_type,
      execution_environment: request.execution_environment,
      status: COMM_STATUSES.RUNNING
    });

    let timer = null;
    let timedOut = false;
    try {
      const execPromise = Promise.resolve().then(() => handler(request, {
        signal: controller.signal,
        authSignature: signature
      }));

      const abortPromise = new Promise((_, reject) => {
        const onAbort = () => {
          if (timedOut) {
            const e = new Error(`Agent "${request.target_agent}" timed out after ${timeoutMs}ms.`);
            e.code = ERROR_CODES.TIMEOUT;
            return reject(e);
          }
          const e = new Error('Dispatch cancelled by CORE.');
          e.name = 'AbortError';
          e.code = ERROR_CODES.CANCELLED;
          return reject(e);
        };
        if (controller.signal.aborted) return onAbort();
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });

      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const e = new Error(`Agent "${request.target_agent}" timed out after ${timeoutMs}ms.`);
          e.code = ERROR_CODES.TIMEOUT;
          reject(e);
          controller.abort();
        }, timeoutMs);
      });

      const rawResponse = await Promise.race([execPromise, abortPromise, timeoutPromise]);

      // 6. Strict response validation before CORE accepts it
      const resValidation = validateStandardResponse(rawResponse, request);
      if (!resValidation.valid) {
        stats.rejectedResponses += 1;
        stats.failed += 1;
        const msg = resValidation.errors.join(' ');
        logEvent('error', 'comm.invalid_response', {
          requestId: request.request_id,
          taskId: request.task_id,
          agentId: request.target_agent,
          errors: resValidation.errors
        });
        recordEvent('INVALID_RESPONSE', {
          request_id: request.request_id,
          task_id: request.task_id,
          agent_id: request.target_agent,
          error_code: ERROR_CODES.INVALID_RESPONSE,
          status: COMM_STATUSES.FAILED
        });
        return createStandardResponse({
          request_id: request.request_id,
          task_id: request.task_id,
          agent_id: request.target_agent,
          status: COMM_STATUSES.FAILED,
          result: null,
          error_code: ERROR_CODES.INVALID_RESPONSE,
          error_message: `Rejected invalid agent response: ${msg}`,
          execution_time: Date.now() - started
        });
      }

      if (rawResponse.status === COMM_STATUSES.SUCCESS) {
        stats.succeeded += 1;
      } else if (rawResponse.status === COMM_STATUSES.CANCELLED) {
        stats.cancelled += 1;
      } else if (rawResponse.status === COMM_STATUSES.UNAVAILABLE) {
        stats.unavailable += 1;
      } else {
        stats.failed += 1;
      }

      recordEvent('RESPONSE_ACCEPTED', {
        request_id: rawResponse.request_id,
        task_id: rawResponse.task_id,
        agent_id: rawResponse.agent_id,
        status: rawResponse.status,
        error_code: rawResponse.error_code,
        execution_time: rawResponse.execution_time
      });

      return rawResponse;
    } catch (err) {
      const code = classifyErrorCode(err);
      if (code === ERROR_CODES.TIMEOUT) stats.timeouts += 1;
      if (code === ERROR_CODES.CANCELLED) stats.cancelled += 1;
      else stats.failed += 1;

      logEvent(code === ERROR_CODES.CANCELLED ? 'info' : 'error', 'comm.dispatch_error', {
        requestId: request.request_id,
        taskId: request.task_id,
        agentId: request.target_agent,
        errorCode: code,
        durationMs: Date.now() - started,
        error: err.message
      });
      recordEvent('DISPATCH_FAILED', {
        request_id: request.request_id,
        task_id: request.task_id,
        agent_id: request.target_agent,
        status: code === ERROR_CODES.CANCELLED ? COMM_STATUSES.CANCELLED : COMM_STATUSES.FAILED,
        error_code: code
      });

      return createStandardResponse({
        request_id: request.request_id,
        task_id: request.task_id,
        agent_id: request.target_agent,
        status: code === ERROR_CODES.CANCELLED ? COMM_STATUSES.CANCELLED : COMM_STATUSES.FAILED,
        result: null,
        error_code: code,
        error_message: err.message || 'Agent communication failure.',
        execution_time: Date.now() - started
      });
    } finally {
      if (timer) clearTimeout(timer);
      activeDispatches.delete(request.request_id);
      inFlightTaskKeys.delete(dedupKey);
    }
  }

  return {
    createRequest: createStandardRequest,
    registerHandler,
    rejectDirectAgentMessage,
    dispatch,
    cancelDispatch,
    isRetryAllowed,
    signRequest,
    verifySignature,
    getStatus: () => ({
      protocolVersion: PROTOCOL_VERSION,
      registeredHandlers: [...handlers.keys()],
      activeCount: activeDispatches.size,
      stats: { ...stats }
    }),
    getRecentEvents: (limit = 40) => recentEvents.slice(0, Math.min(MAX_RECENT_EVENTS, Math.max(1, Number(limit) || 40)))
  };
}

module.exports = {
  ERROR_CODES,
  createCommunicationManager
};
