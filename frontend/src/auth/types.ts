/**
 * Client-side mirror of the authenticated caller. Kept in step with the
 * backend's `shared/auth-context.ts`. The frontend treats these as display
 * hints only — never as an authorization decision (core invariant 7).
 */

export type UserRole = 'admin' | 'teacher' | 'student';
export type UserStatus = 'active' | 'inactive' | 'pending';

/** Role-specific profile from `GET /auth/me`; `null` for admins. */
export interface CurrentUserProfile {
  phone: string | null;
}

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: UserStatus;
  profile: CurrentUserProfile | null;
}

/** Response of `GET /api/v1/auth/me` (F-107), mirroring the backend's `MeResponse`. */
export interface MeResponse {
  user: Omit<CurrentUser, 'profile'> & { createdAt: string; updatedAt: string };
  profile: CurrentUserProfile | null;
}

/** The change-password page inside the caller's own area (F-108). */
export function changePasswordPathForRole(role: UserRole): string {
  return `${homePathForRole(role).replace(/\/$/, '')}/account/password`;
}

/** Landing route for a freshly authenticated user of each role. */
export function homePathForRole(role: UserRole): string {
  switch (role) {
    case 'admin':
      return '/admin';
    case 'teacher':
      return '/teacher';
    case 'student':
      return '/';
  }
}
