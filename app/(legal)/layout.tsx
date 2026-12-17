import type * as React from 'react';
import Link from 'next/link';
import { EthosLogo } from '@/components/layout/EthosLogo';

type LegalLayoutProps = {
  children: React.ReactNode;
};

/**
 * Shared layout for the Privacy Policy and Terms pages.
 *
 * Deliberately public: no auth check here, and middleware makes no authorization
 * decisions. Guardians and people who have not signed in must be able to read these.
 */
export default function LegalLayout({ children }: LegalLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-cream text-espresso">
      <header className="bg-espresso">
        <div className="mx-auto flex w-full max-w-3xl items-center px-5 py-4 sm:px-8">
          <Link href="/" aria-label="Ethos home">
            <EthosLogo variant="dark" size="md" />
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
        {children}
      </main>

      <footer className="border-t border-sand">
        <nav
          aria-label="Legal"
          className="mx-auto flex w-full max-w-3xl flex-wrap gap-x-6 gap-y-2 px-5 py-6 text-sm text-brown-mid sm:px-8"
        >
          <Link href="/privacy" className="underline-offset-4 hover:text-espresso hover:underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="underline-offset-4 hover:text-espresso hover:underline">
            Terms of Service
          </Link>
        </nav>
      </footer>
    </div>
  );
}
