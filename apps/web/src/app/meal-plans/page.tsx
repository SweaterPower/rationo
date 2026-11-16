import { redirect } from 'next/navigation';

/** Legacy chat-oriented plan list — the planner owns meal plans now. */
export default function LegacyMealPlansPage() {
  redirect('/planner');
}
