/**
 * R-7.2. Login route. A server component, because Next 15 hands `searchParams`
 * to pages as a Promise; it awaits them and passes plain strings to the client
 * form, where the session logic lives.
 */
import LoginForm from './LoginForm';

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ reason?: string; next?: string }>;
}) {
  const params = (await searchParams) ?? {};
  return <LoginForm reason={params.reason} next={params.next} />;
}
