import { redirect } from 'next/navigation';

/**
 * The old sign-up form was a fake (no API call, just redirected home).
 * Accounts are created by the operator via the CLI bootstrap; anyone landing
 * on this URL belongs on the login page (R-9.6).
 */
export default function SignUpPage() {
  redirect('/login');
}
