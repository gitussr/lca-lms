/**
 * Request helpers for `app.inject` tests.
 *
 * F-1302 rejects every state-changing request (anything but GET / HEAD /
 * OPTIONS) whose `Origin` isn't in `CORS_ORIGIN` — a browser always sends
 * one on a write, so tests that act as the SPA must send it too:
 *
 *   app.inject({ method: 'POST', url, headers: { ...fromSpa, cookie } })
 */
import { config } from '../shared/config.js';

/** The SPA's origin: the first allowed `CORS_ORIGIN` entry. */
export const SPA_ORIGIN: string = config.corsOrigin[0] as string;

/** Headers a browser running the SPA attaches to a state-changing request. */
export const fromSpa: Readonly<{ origin: string }> = { origin: SPA_ORIGIN };
