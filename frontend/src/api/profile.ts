/**
 * The caller's own profile (F-203): `GET/PATCH /api/v1/me/profile`. Mirrors
 * the backend's `OwnProfile`; only name and phone are editable.
 */
import { api } from './client.js';
import type { UserStatus } from '../auth/types.js';

export interface OwnProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OwnProfileChanges {
  fullName?: string;
  phone?: string | null;
}

export const profileApi = {
  get: async (signal?: AbortSignal) =>
    (await api.get<{ profile: OwnProfile }>('/me/profile', { signal })).profile,
  update: async (changes: OwnProfileChanges) =>
    (await api.patch<{ profile: OwnProfile }>('/me/profile', changes)).profile,
};
