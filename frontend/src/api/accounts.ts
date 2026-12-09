/**
 * Admin account management API calls, shared by students (F-201) and teachers
 * (F-202), plus account status (F-110). Shapes mirror the backend's
 * `users/accounts.service.ts` `ManagedAccount`. Also set-password links (F-109).
 */
import { api } from './client.js';
import type { UserStatus } from '../auth/types.js';

/** The roles an admin manages through `/admin/<role>s`; never `admin`. */
export type ManagedRole = 'student' | 'teacher';

export interface ManagedAccount {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface AccountInput {
  fullName: string;
  email: string;
  phone: string | null;
}

export interface AccountPage {
  items: ManagedAccount[];
  page: number;
  pageSize: number;
  total: number;
}

export interface AccountQuery {
  q?: string;
  status?: UserStatus;
  includeArchived?: boolean;
  page: number;
  pageSize: number;
}

export function accountListPath(role: ManagedRole, query: AccountQuery): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.status) params.set('status', query.status);
  if (query.includeArchived) params.set('includeArchived', 'true');
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  return `/admin/${role}s?${params.toString()}`;
}

export interface AccountsApi {
  list: (query: AccountQuery, signal?: AbortSignal) => Promise<AccountPage>;
  create: (input: AccountInput) => Promise<ManagedAccount>;
  update: (id: string, changes: Partial<AccountInput>) => Promise<ManagedAccount>;
  archive: (id: string) => Promise<ManagedAccount>;
  setStatus: (id: string, status: 'active' | 'inactive') => Promise<{ status: UserStatus }>;
  /** F-109: a one-time set-password token for the account. Shown once. */
  issuePasswordLink: (id: string) => Promise<PasswordLink>;
}

export interface PasswordLink {
  token: string;
  expiresAt: string;
}

/**
 * The link the user opens. The token rides in the URL fragment, which
 * browsers never send to a server — so it stays out of access logs and
 * `Referer` headers.
 */
export function setPasswordUrl(token: string, origin = window.location.origin): string {
  return `${origin}/set-password#token=${encodeURIComponent(token)}`;
}

/** The API for one role; the server wraps each account in a key named after it. */
export function createAccountsApi(role: ManagedRole): AccountsApi {
  type One = Record<ManagedRole, ManagedAccount>;
  const base = `/admin/${role}s`;
  return {
    list: (query, signal) => api.get<AccountPage>(accountListPath(role, query), { signal }),
    create: async (input) => (await api.post<One>(base, input))[role],
    update: async (id, changes) => (await api.patch<One>(`${base}/${id}`, changes))[role],
    archive: async (id) => (await api.post<One>(`${base}/${id}/archive`))[role],
    setStatus: async (id, status) =>
      (await api.patch<{ user: { status: UserStatus } }>(`/admin/users/${id}/status`, { status }))
        .user,
    issuePasswordLink: (id) => api.post<PasswordLink>(`/admin/users/${id}/password-link`),
  };
}
