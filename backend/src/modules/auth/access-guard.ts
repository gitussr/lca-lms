/**
 * Marker for access guards (F-106). `enforceRouteGuards` accepts a route only
 * if one of its preHandlers carries this mark (or the route is explicitly
 * public). Lives in its own module so `session.middleware.ts` and
 * `authorize.ts` can both use it without importing each other.
 */
import type { preHandlerAsyncHookHandler } from 'fastify';

const GUARD = Symbol('lca.accessGuard');

type Marked = { [GUARD]?: true };

export function markGuard<T extends preHandlerAsyncHookHandler>(fn: T): T {
  (fn as T & Marked)[GUARD] = true;
  return fn;
}

export function isGuard(fn: unknown): boolean {
  return typeof fn === 'function' && (fn as Marked)[GUARD] === true;
}
