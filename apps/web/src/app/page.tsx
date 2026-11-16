import { redirect } from 'next/navigation';

/**
 * Root entry point. The product is a meal planner first — chat is the optional
 * assist layer at /assistant, so the app must open without any LLM configured.
 */
export default function RootPage() {
  redirect('/planner');
}
