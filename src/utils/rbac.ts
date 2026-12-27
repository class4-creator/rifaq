import { RoleCode, type AuthUser } from '../types/sis';

export const BUILT_IN_ROLE_CODES = new Set<string>(Object.values(RoleCode));

export function getEffectiveRoleCode(actor: AuthUser | null | undefined): string {
  if (!actor) return '';
  return (actor.activeRoleMeta?.baseRoleCode as string | null) || actor.activeRole;
}

export function isReadOnlyActor(actor: AuthUser | null | undefined): boolean {
  if (!actor) return false;
  return (
    actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
    Boolean(actor.activeRoleMeta?.isReadOnly) ||
    actor.activeRoleMeta?.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER
  );
}

export function isActiveRoleExpired(actor: AuthUser | null | undefined): boolean {
  if (!actor) return false;
  const activeRoleRecord = (actor.roles ?? []).find((r) => r.roleCode === actor.activeRole);
  if (!activeRoleRecord) return true;
  if (!activeRoleRecord.expiresAt) return false;
  return new Date(activeRoleRecord.expiresAt).getTime() <= Date.now();
}

export function hasRoleOrBase(
  actor: AuthUser | null | undefined,
  allowedRoles: readonly (RoleCode | string)[]
): boolean {
  if (!actor) return false;
  if (allowedRoles.includes(actor.activeRole)) return true;
  const baseCode = actor.activeRoleMeta?.baseRoleCode;
  return Boolean(baseCode && allowedRoles.includes(baseCode));
}

export function getActivePermissionOverride(
  actor: AuthUser | null | undefined,
  permissionCode: string
) {
  if (!actor || !permissionCode) return undefined;
  const now = Date.now();
  return (actor.permissionOverrides ?? []).find(
    (ov) =>
      ov.permissionCode === permissionCode &&
      (!ov.expiresAt || new Date(ov.expiresAt).getTime() > now)
  );
}

export function hasEffectivePermission(
  actor: AuthUser | null | undefined,
  permissionCode: string
): boolean {
  if (!actor || isActiveRoleExpired(actor)) return false;
  const activeOv = getActivePermissionOverride(actor, permissionCode);
  if (activeOv?.effect === 'DENY') return false;
  if (activeOv?.effect === 'ALLOW' && !isReadOnlyActor(actor)) return true;
  return Array.isArray(actor.effectivePermissions)
    ? actor.effectivePermissions.includes(permissionCode)
    : false;
}

export function canPerformAction(
  actor: AuthUser | null | undefined,
  allowedRoles: readonly (RoleCode | string)[],
  requiredPermission?: string,
  options?: { allowQaWorkspaceMutation?: boolean }
): boolean {
  if (!actor) return false;
  const isQaAllowedMutation =
    Boolean(options?.allowQaWorkspaceMutation) &&
    Boolean(requiredPermission) &&
    (requiredPermission === 'AUDIT_COMPLIANCE_VIEW' ||
      requiredPermission!.startsWith('QA_'));

  if (isReadOnlyActor(actor) && !isQaAllowedMutation) {
    return false;
  }

  if (isActiveRoleExpired(actor)) {
    return false;
  }

  if (requiredPermission) {
    const activeOv = getActivePermissionOverride(actor, requiredPermission);
    if (activeOv?.effect === 'DENY') return false;
    if (activeOv?.effect === 'ALLOW' && !isReadOnlyActor(actor)) {
      return true;
    }
  }

  const hasRolePerm =
    !requiredPermission ||
    !Array.isArray(actor.effectivePermissions) ||
    actor.effectivePermissions.includes(requiredPermission);

  if (!hasRolePerm) return false;

  if (hasRoleOrBase(actor, allowedRoles)) return true;

  // Standalone custom roles (no baseRoleCode) authorize via explicit permission assignment
  if (
    requiredPermission &&
    !BUILT_IN_ROLE_CODES.has(actor.activeRole) &&
    !actor.activeRoleMeta?.baseRoleCode &&
    Array.isArray(actor.effectivePermissions) &&
    actor.effectivePermissions.includes(requiredPermission)
  ) {
    return true;
  }

  return false;
}

export function canViewNavigationTab(
  actor: AuthUser | null | undefined,
  allowedRoles: readonly (RoleCode | string)[],
  optionalPermission?: string
): boolean {
  if (!actor || isActiveRoleExpired(actor)) return false;

  if (optionalPermission) {
    const activeOv = getActivePermissionOverride(actor, optionalPermission);
    if (activeOv?.effect === 'DENY') return false;
    if (activeOv?.effect === 'ALLOW' && !isReadOnlyActor(actor)) return true;
  }

  if (hasRoleOrBase(actor, allowedRoles)) {
    return true;
  }

  if (
    optionalPermission &&
    !BUILT_IN_ROLE_CODES.has(actor.activeRole) &&
    Array.isArray(actor.effectivePermissions) &&
    actor.effectivePermissions.includes(optionalPermission)
  ) {
    return true;
  }

  return false;
}
