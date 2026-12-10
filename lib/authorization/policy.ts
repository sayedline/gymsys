import type { UserRole } from "@/db/schema/enums";
import { ForbiddenError } from "@/lib/errors";

/** The authenticated caller. Always derived from the server-side session, never from input. */
export type Actor = { id: string; role: UserRole };

/**
 * Role-level permission baseline (Phase 1). Ownership and assignment scoping
 * (own records, a trainer's own classes) is enforced in the service queries.
 */
export const PERMISSIONS = {
  "users:list": ["ADMIN"],
  "users:manage": ["ADMIN"],
  "memberships:read": ["ADMIN", "MEMBER"],
  "memberships:manage": ["ADMIN"],
  "classes:read": ["ADMIN", "TRAINER", "MEMBER"],
  "classes:create": ["ADMIN", "TRAINER"],
  "classes:update": ["ADMIN", "TRAINER"],
  "bookings:read": ["ADMIN", "TRAINER", "MEMBER"],
  // TRAINER booking on a member's behalf needs a business decision; deferred.
  "bookings:create": ["ADMIN", "MEMBER"],
  "bookings:cancel": ["ADMIN", "TRAINER", "MEMBER"],
} as const satisfies Record<string, readonly UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(actor: Actor, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly UserRole[]).includes(actor.role);
}

export function authorize(actor: Actor, permission: Permission): void {
  if (!can(actor, permission)) throw new ForbiddenError();
}

export function requireRole(actor: Actor, ...roles: UserRole[]): void {
  if (!roles.includes(actor.role)) throw new ForbiddenError();
}
