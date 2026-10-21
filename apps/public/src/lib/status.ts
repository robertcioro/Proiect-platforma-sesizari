import type { StatusTone } from '@sesizo/ui';
import type { TrackingView } from './api.server';

/** Culoarea etichetei de stare, așa cum o vede cetățeanul. */
export const STATUS_TONE: Record<TrackingView['status'], StatusTone> = {
  new: 'new',
  validated: 'validated',
  assigned: 'assigned',
  in_progress: 'in_progress',
  resolved: 'resolved',
  closed: 'resolved',
  rejected: 'rejected',
  redirected: 'rejected',
};
