import { redirect } from 'next/navigation';

/**
 * Root entry point. The product is a manual meal planner; agent-driven flows
 * arrive later over MCP, so the app must open with no LLM configured anywhere.
 */
export default function RootPage() {
  redirect('/planner');
}
