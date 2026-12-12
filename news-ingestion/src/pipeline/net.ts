/**
 * Network failure handling shared by every fetcher.
 *
 * Two different things go wrong during a long run, and they need opposite
 * answers:
 *
 *   ONE SITE is down, slow or blocking us  -> stop asking it for a while
 *     (a per-host circuit breaker), keep working on every other site, and
 *     try it again after a cooldown.
 *   OUR CONNECTION is down                  -> no site is at fault, so none
 *     may be marked as failing. Pause every request, wait for the network,
 *     then carry on from where the run was.
 *
 * Telling them apart: after a network-level error we try a quick TCP
 * connect to hosts that answered recently. If none answers, the problem is
 * ours.
 *
 * Nothing in here crashes a run. Callers get one of two typed errors -
 * `HostUnavailable` (skip this site for now) or `NetworkOffline` (gave up
 * waiting; checkpoints are intact, re-run to resume).
 */
import { EventEmitter } from 'node:events';
import { Socket } from 'node:net';

/* ------------------------------------------------------------------ *
 * classifying a failure
 * ------------------------------------------------------------------ */

export type FailureKind =
  | 'network'       // DNS, refused, reset, unreachable: maybe us, maybe them
  | 'timeout'       // no answer in time
  | 'server'        // 5xx
  | 'rate_limited'  // 429
  | 'blocked'       // 401 / 403
  | 'not_found'     // 404 / 410 - about the URL, never the host
  | 'client'        // other 4xx
  | 'other';

const NETWORK_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH',
  'EHOSTUNREACH', 'ENETDOWN', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_CLOSED',
]);

export function classifyStatus(status: number): FailureKind | null {
  if (status >= 500) return 'server';
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'blocked';
  if (status === 404 || status === 410) return 'not_found';
  if (status >= 400) return 'client';
  return null;
}

export function classifyError(error: unknown): FailureKind {
  if (error instanceof HostUnavailable) return error.kind;
  if (error instanceof NetworkOffline) return 'network';
  if (!(error instanceof Error)) return 'other';
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout';
  const status = /^HTTP (\d{3})/.exec(error.message)?.[1];
  if (status) return classifyStatus(Number(status)) ?? 'other';
  const code = (error as { code?: string }).code
    ?? ((error as { cause?: { code?: string } }).cause?.code);
  if (code && /TIMEOUT/.test(code)) return 'timeout';
  if (code && NETWORK_CODES.has(code)) return 'network';
  if (error.message === 'fetch failed') return 'network';
  return 'other';
}

/**
 * Keep a long-running process alive when a publisher drops a connection.
 *
 * Node's fetch (undici) can emit a socket error on an HTTP/2 stream with no
 * listener ("SocketError: other side closed", UND_ERR_SOCKET). That is an
 * uncaught exception, not a rejection, so the request's own try/catch never
 * sees it and the whole process exits - it took the UI down on 2026-12-12.
 * The request it belonged to has already failed or will time out, and the
 * per-host failure count handles the site. Any other uncaught error still
 * ends the process, as before.
 */
export function survivePeerDisconnects(log: (line: string) => void = console.log): void {
  process.on('uncaughtException', (error) => {
    const code = (error as { code?: string }).code ?? '';
    const peer = code.startsWith('UND_ERR_') || error.name === 'SocketError'
      || NETWORK_CODES.has(code) || /^ERR_HTTP2_/.test(code);
    if (peer) {
      log(`  a site dropped the connection (${code || error.name}: ${error.message}); continuing`.slice(0, 160));
      return;
    }
    console.error(error);
    process.exit(1);
  });
}

/** Worth trying again later: says nothing about the URL itself. */
export const isTransient = (kind: FailureKind): boolean =>
  kind === 'network' || kind === 'timeout' || kind === 'server' || kind === 'rate_limited';

/** Counts against a host's health. 404s are about one URL, not the site. */
const countsAgainstHost = (kind: FailureKind): boolean =>
  isTransient(kind) || kind === 'blocked';

/* ------------------------------------------------------------------ *
 * settings
 * ------------------------------------------------------------------ */

const settings = {
  /** Consecutive failures before a host is left alone. */
  hostFailureLimit: Number(process.env.HOST_FAILURE_LIMIT ?? 4),
  /** First cooldown; doubles each time the same host fails again. */
  hostCooldownMs: Number(process.env.HOST_COOLDOWN_MS ?? 2 * 60_000),
  hostCooldownMaxMs: 30 * 60_000,
  /** How long to wait for the network before giving up (backfill default). */
  offlineMaxWaitMs: Number(process.env.OFFLINE_MAX_WAIT_MS ?? 30 * 60_000),
  /** First re-check during an outage; doubles up to a minute. */
  offlineProbeMs: 5_000,
  /** Fallback probe targets (host or host:port, port 443 by default). */
  probeHosts: (process.env.NET_PROBE_HOSTS ?? '1.1.1.1,8.8.8.8')
    .split(',').map((h) => h.trim()).filter(Boolean),
  log: (line: string): void => console.log(line),
};

/** Scripts tune this once at start: live waits forever, the UI only briefly. */
export function configureNet(overrides: Partial<typeof settings>): void {
  Object.assign(settings, overrides);
}

const stamp = (): string => new Date().toISOString().slice(11, 19);

/* ------------------------------------------------------------------ *
 * typed errors
 * ------------------------------------------------------------------ */

export class HostUnavailable extends Error {
  constructor(
    readonly host: string,
    readonly until: Date,
    readonly kind: FailureKind,
    readonly lastError: string,
  ) {
    super(`${host} skipped until ${until.toISOString().slice(11, 19)} after repeated ${kind} (${lastError.slice(0, 60)})`);
    this.name = 'HostUnavailable';
  }
}

export class NetworkOffline extends Error {
  constructor(waitedMs: number) {
    super(`no network for ${Math.round(waitedMs / 1000)}s - stopped; re-run to resume`);
    this.name = 'NetworkOffline';
  }
}

/* ------------------------------------------------------------------ *
 * per-host circuit breaker
 * ------------------------------------------------------------------ */

interface HostState {
  failures: number;
  /** Set while the host is being left alone. */
  openUntil: number;
  /** How many times it has been opened; drives the cooldown doubling. */
  opened: number;
  lastKind: FailureKind | null;
  lastError: string | null;
  lastFailureAt: string | null;
  lastOkAt: string | null;
}

const hosts = new Map<string, HostState>();

function hostState(host: string): HostState {
  let s = hosts.get(host);
  if (!s) {
    s = { failures: 0, openUntil: 0, opened: 0, lastKind: null, lastError: null, lastFailureAt: null, lastOkAt: null };
    hosts.set(host, s);
  }
  return s;
}

/** Throws `HostUnavailable` while the host is cooling down. */
export function assertHostAvailable(host: string): void {
  const s = hosts.get(host);
  if (s && s.openUntil > Date.now()) {
    throw new HostUnavailable(host, new Date(s.openUntil), s.lastKind ?? 'other', s.lastError ?? '');
  }
}

/** When a host that is cooling down may be tried again (0 = now). */
export function hostRetryAt(host: string): number {
  const s = hosts.get(host);
  return s && s.openUntil > Date.now() ? s.openUntil : 0;
}

export function recordSuccess(host: string): void {
  const s = hostState(host);
  if (s.opened > 0 && s.failures > 0) settings.log(`${stamp()} net: ${host} answering again`);
  s.failures = 0;
  s.openUntil = 0;
  s.lastOkAt = new Date().toISOString();
}

export function recordFailure(host: string, kind: FailureKind, message: string): void {
  if (!countsAgainstHost(kind)) return;
  const s = hostState(host);
  s.failures++;
  s.lastKind = kind;
  s.lastError = message.slice(0, 200);
  s.lastFailureAt = new Date().toISOString();
  if (s.failures >= settings.hostFailureLimit) {
    const cooldown = Math.min(settings.hostCooldownMs * 2 ** s.opened, settings.hostCooldownMaxMs);
    s.openUntil = Date.now() + cooldown;
    s.opened++;
    // Half-open: after the cooldown, ONE more failure reopens it.
    s.failures = settings.hostFailureLimit - 1;
    settings.log(
      `${stamp()} net: ${host} failing (${kind}: ${message.slice(0, 70)}) - ` +
      `skipping it for ${Math.round(cooldown / 60_000)} min, other sites continue`,
    );
  }
}

/** Snapshot for `state/hosts.json`: which sites failed, how, and when. */
export function hostReport(): Record<string, {
  status: 'ok' | 'cooling_down' | 'failing';
  retry_at: string | null;
  consecutive_failures: number;
  times_skipped: number;
  last_kind: FailureKind | null;
  last_error: string | null;
  last_failure_at: string | null;
  last_ok_at: string | null;
}> {
  const out: ReturnType<typeof hostReport> = {};
  for (const [host, s] of [...hosts.entries()].sort()) {
    if (!s.lastFailureAt) continue; // healthy hosts are not news
    out[host] = {
      status: s.openUntil > Date.now() ? 'cooling_down' : s.failures > 0 ? 'failing' : 'ok',
      retry_at: s.openUntil > Date.now() ? new Date(s.openUntil).toISOString() : null,
      consecutive_failures: s.failures,
      times_skipped: s.opened,
      last_kind: s.lastKind,
      last_error: s.lastError,
      last_failure_at: s.lastFailureAt,
      last_ok_at: s.lastOkAt,
    };
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * is it us? the shared offline gate
 * ------------------------------------------------------------------ */

/** TCP connect only - no request is sent. `target` is host or host:port. */
function tcpReachable(target: string, timeoutMs = 4_000): Promise<boolean> {
  const m = /^(.*):(\d+)$/.exec(target);
  const host = m ? m[1]! : target;
  const port = m ? Number(m[2]) : 443;
  return new Promise((resolve) => {
    const socket = new Socket();
    const done = (ok: boolean): void => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host, () => done(true));
  });
}

/** Any of: up to 3 sites that answered recently, else the fallback probes. */
export async function isOnline(): Promise<boolean> {
  const recent = [...hosts.entries()]
    .filter(([, s]) => s.lastOkAt)
    .sort((a, b) => (b[1].lastOkAt ?? '').localeCompare(a[1].lastOkAt ?? ''))
    .slice(0, 3)
    .map(([h]) => h); // URL.host: carries the port when it is not the default
  const targets = recent.length ? recent : settings.probeHosts;
  const results = await Promise.all(targets.map((h) => tcpReachable(h)));
  return results.some(Boolean);
}

let outage: Promise<void> | null = null;

/** Emits 'back' (downtimeMs) when the connection returns after an outage. */
export const netEvents = new EventEmitter();

/**
 * Resolves at once when the network is fine; during an outage, resolves
 * when it is back (or rejects with `NetworkOffline` after the max wait).
 * Every fetcher awaits this before a request, so an outage pauses the whole
 * run in one place instead of failing every site in turn.
 */
export function whenOnline(): Promise<void> {
  return outage ?? Promise.resolve();
}

/**
 * Call after a network-level failure. Returns true when the failure was OUR
 * connection (the caller should retry the same request without blaming the
 * host); false when the network is fine and the host is the problem.
 */
export async function wasOffline(): Promise<boolean> {
  if (outage) { await outage; return true; }
  if (await isOnline()) return false;
  if (!outage) outage = waitForNetwork().finally(() => { outage = null; });
  await outage;
  return true;
}

async function waitForNetwork(): Promise<void> {
  const started = Date.now();
  settings.log(`${stamp()} net: connection lost - pausing all requests until it is back`);
  let delay = settings.offlineProbeMs;
  for (;;) {
    const waited = Date.now() - started;
    if (waited >= settings.offlineMaxWaitMs) {
      settings.log(`${stamp()} net: still offline after ${Math.round(waited / 1000)}s - giving up`);
      throw new NetworkOffline(waited);
    }
    await new Promise((r) => setTimeout(r, Math.min(delay, settings.offlineMaxWaitMs - waited)));
    if (await isOnline()) {
      const downMs = Date.now() - started;
      settings.log(`${stamp()} net: connection back after ${Math.round(downMs / 1000)}s - resuming`);
      netEvents.emit('back', downMs);
      return;
    }
    delay = Math.min(delay * 2, 60_000);
  }
}
