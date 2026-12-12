import { AppShell } from '@/components/AppShell';

// R-5.10: the profile lives inside the same shell as the planner, so the skip
// link, the sidebar and `aria-current` survive the move from planner to profile.
export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
