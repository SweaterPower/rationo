import { redirect } from 'next/navigation';

/**
 * Legacy chat-oriented plan detail — the planner owns meal plans now, and it
 * renders finalized chat plans too (they carry the same userId). Forward here
 * so old links/bookmarks keep working.
 */
export default async function LegacyMealPlanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/planner/plans/${id}`);
}
