import type { JSX } from 'react';
import Chip from '@mui/material/Chip';
import type { EnrollmentStatus } from '../api/enrollments.js';

export const ENROLLMENT_STATUS_LABEL: Record<EnrollmentStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  completed: 'Completed',
  withdrawn: 'Withdrawn',
};

const COLOR: Record<EnrollmentStatus, 'success' | 'warning' | 'info' | 'default'> = {
  active: 'success',
  suspended: 'warning',
  completed: 'info',
  withdrawn: 'default',
};

/** An enrollment's status (F-502); shared by the admin and teacher rosters. */
export function EnrollmentStatusChip({ status }: { status: EnrollmentStatus }): JSX.Element {
  return (
    <Chip
      size="small"
      label={ENROLLMENT_STATUS_LABEL[status]}
      color={COLOR[status]}
      variant={status === 'withdrawn' ? 'outlined' : 'filled'}
    />
  );
}
