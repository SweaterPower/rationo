import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Rationo — AI Meal Planning',
  description: 'Open-source, self-hosted AI meal planning app. Bring your own LLM.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}