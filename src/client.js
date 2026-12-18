import { loadConfig } from './config.js';

// A connection that was never established carries a transport code. ECONNREFUSED
// means the service was not listening, so the request never reached it and the
// same call can be sent again safely. A timeout or a reset socket does not say
// that: the service may already be running the call, and replaying a write then
// would be a second dispatch.
const RETRYABLE_CONNECT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
// 5 retries over ~8s: long enough to ride out the watchdog's ~10s relaunch
// cycle (probe interval + start.ps1), short enough that a service that is really
// down still fails in seconds instead of hanging the caller.
export const SERVICE_DOWN_RETRY_DELAYS_MS = [800, 1200, 1600, 2000, 2400];

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function connectionErrorKind(error) {
  const codes = [error?.code, error?.cause?.code];
  if (Array.isArray(error?.cause?.errors)) for (const item of error.cause.errors) codes.push(item?.code);
  if (codes.some(code => RETRYABLE_CONNECT_CODES.has(code))) return 'refused';
  if (error?.name === 'TimeoutError' || /timeout|abort/i.test(String(error?.message ?? ''))) return 'timeout';
  return 'connection';
}

function serviceDownError(base, error, attempts, elapsedMs, refused) {
  const detail = error?.cause?.message ?? error?.message ?? String(error);
  const tries = attempts > 1 ? ` after ${attempts} attempts over ${(elapsedMs / 1000).toFixed(1)}s` : '';
  const failure = refused
    ? new Error(`Bridge service is not listening on ${base}${tries} (${detail}). State: service-down. Nothing was dispatched, so the same call can be retried. The local watchdog relaunches the service within about 10-15 seconds; wait briefly and retry. If it stays down, run 'node src/cli.js doctor' for the service-side diagnosis instead of starting a second service.`)
    : new Error(`Bridge service connection failed on ${base}${tries} (${detail}). State: service-down. The request may or may not have reached the service, so do not replay a write: re-observe the page first. Run 'node src/cli.js doctor' for the service-side diagnosis.`);
  failure.code = 'SERVICE_DOWN';
  failure.reason = refused ? 'service_down' : 'service_connection_failed';
  failure.state = 'service-down';
  failure.retryable = refused;
  if (refused) failure.retryAfterMs = 2000;
  failure.nextStep = {
    kind: refused ? 'wait' : 'diagnose',
    tool: 'browser_health',
    arguments: {},
    why: refused
      ? 'The bridge service refused the connection, which means nothing reached it. The watchdog relaunches it within about 10-15 seconds; retry the same call after a short wait.'
      : 'The connection failed after the request may have been sent. Re-check the service with browser_health, then re-observe the page before any write.'
  };
  return failure;
}

function serviceTimeoutError(base, error) {
  const failure = new Error(`Bridge service timed out on ${base} (${error?.message ?? error}). State: service-busy-or-unresponsive. The service may still be running the request: re-observe the page (browser_read) before any new write and never replay a write; a queued call keeps its place in the service.`);
  failure.code = 'SERVICE_TIMEOUT';
  failure.reason = 'service_timeout';
  failure.state = 'service-unresponsive';
  failure.retryable = false;
  failure.nextStep = {
    kind: 'diagnose',
    tool: 'browser_health',
    arguments: {},
    why: 'A client-side timeout does not cancel a queued or in-flight call. Check the service, then re-observe the page before deciding anything about a write.'
  };
  return failure;
}

export async function fetchWithServiceRetry(url, init, options = {}) {
  const fetchImpl = options.fetch ?? fetch;
  const sleepImpl = options.sleep ?? defaultSleep;
  const delays = options.retryDelays ?? [];
  let attempts = 0;
  const startedAt = Date.now();
  for (;;) {
    attempts++;
    try {
      return await fetchImpl(url, init());
    } catch (error) {
      const kind = connectionErrorKind(error);
      if (kind === 'refused' && attempts <= delays.length) {
        await sleepImpl(delays[attempts - 1]);
        continue;
      }
      if (kind === 'timeout') throw serviceTimeoutError(new URL(url).origin, error);
      throw serviceDownError(new URL(url).origin, error, attempts, Date.now() - startedAt, kind === 'refused');
    }
  }
}

export async function request(path, data, options = {}) {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    throw new Error(`Bridge configuration is missing or unreadable (${error.message}). Run 'node src/cli.js setup' then start.ps1.`);
  }
  const base = `http://127.0.0.1:${config.port}`;
  // Only tool calls wait out a restart. A /status probe (doctor, heartbeat,
  // watchdog) answers quickly so a dead service is reported as dead instead of
  // turning a one-second diagnosis into an eight-second stall.
  const retryDelays = options.retryDelays ?? (path === '/call' ? SERVICE_DOWN_RETRY_DELAYS_MS : []);
  const res = await fetchWithServiceRetry(`${base}${path}`, () => ({
    method: data ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${config.agentToken}`, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(360000)
  }), { ...options, retryDelays });
  let result;
  try {
    result = await res.json();
  } catch (error) {
    const text = await res.text().catch(() => '');
    throw new Error(`Bridge returned a non-JSON response (HTTP ${res.status}) from ${path}: ${text.slice(0, 200) || error.message}`);
  }
  if (!res.ok) {
    const error = new Error(result.error || `HTTP ${res.status}`);
    // A thrown failure is still a failure, and the caller still needs one next
    // move. Without this the guidance existed only for results that came back,
    // so the most common real failure - a stale ref thrown by the extension -
    // arrived as a bare sentence and the caller guessed.
    if (result.nextStep) error.nextStep = result.nextStep;
    // The service's errorSurfaceFields already structured the 400 body; keep
    // the same fields on the thrown error so the MCP surface forwards them
    // instead of flattening an UNKNOWN_TOOL or a retryable refusal to a string.
    for (const key of ['code', 'reason', 'suggestedTools', 'toolSurface']) {
      if (result[key] !== undefined) error[key] = result[key];
    }
    if (result.retryable === true) error.retryable = true;
    if (Number.isFinite(result.retryAfterMs)) error.retryAfterMs = result.retryAfterMs;
    if (typeof result.state === 'string') error.state = result.state;
    throw error;
  }
  return result;
}
