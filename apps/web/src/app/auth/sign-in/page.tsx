/**
 * R-7.2: the old placeholder page (it "signed in" by navigating) is replaced by
 * the real password login at `/login`. Kept as a redirect so any old link still
 * lands somewhere sensible.
 */
import { redirect } from 'next/navigation';

export default function SignInRedirect() {
  redirect('/login');
}
