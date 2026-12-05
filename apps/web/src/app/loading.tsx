import { PageSkeleton } from '@/components/feedback/Skeleton';

/**
 * Route-level loading UI (App Router): shown while a segment's server render is
 * in flight, so navigation never lands on a blank page.
 */
export default function Loading() {
  return <PageSkeleton />;
}
