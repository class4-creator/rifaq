import React from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { GradeStatus, RoleCode } from '../../types/sis';
import { canPerformAction, getEffectiveRoleCode } from '../../utils/rbac';

interface PermissionGateProps {
  allowedRoles: RoleCode[];
  requiredPermission?: string;
  allowQaWorkspaceMutation?: boolean;
  recordStatus?: GradeStatus | string;
  blockWhenLocked?: boolean;
  blockOnFinancialHold?: boolean;
  financialHold?: boolean;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

export const PermissionGate: React.FC<PermissionGateProps> = ({
  allowedRoles,
  requiredPermission,
  allowQaWorkspaceMutation = false,
  recordStatus,
  blockWhenLocked = true,
  blockOnFinancialHold = false,
  financialHold = false,
  fallback = null,
  children,
}) => {
  const { actor, locale } = useAuth();

  if (blockWhenLocked && recordStatus === GradeStatus.LOCKED_BY_COLLEGE) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 whitespace-nowrap">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>
          {locale === 'ar-LY' ? 'معتمد ومقفل لائحياً' : 'Approved & Statutorily Locked'}
        </span>
      </span>
    );
  }

  if (
    !canPerformAction(actor, allowedRoles, requiredPermission, {
      allowQaWorkspaceMutation,
    })
  ) {
    return <>{fallback}</>;
  }

  if (
    blockOnFinancialHold &&
    financialHold &&
    getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
  ) {
    return (
      <span className="text-xs font-medium text-red-700 whitespace-nowrap">
        {locale === 'ar-LY' ? 'محجوب لوجود التزام مالي' : 'Blocked (Financial Hold)'}
      </span>
    );
  }

  return <>{children}</>;
};
