import type * as React from 'react';
import { EthosLogo } from '@/components/layout/EthosLogo';

type AuthLayoutProps = {
  children: React.ReactNode;
};

export default function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="grid min-h-screen grid-cols-1 grid-rows-[auto_1fr] bg-cream text-espresso md:grid-cols-[2fr_3fr] md:grid-rows-1">
      <section className="flex flex-col items-center justify-center bg-espresso px-10 py-8 text-center md:min-h-screen md:py-0">
        <EthosLogo variant="dark" size="md" />
        <p className="mt-5 max-w-xs text-sm leading-6 text-cream/80">
          Connecting volunteers to meaningful local projects
        </p>
      </section>

      <main className="flex items-center justify-center bg-cream px-6 py-10 md:min-h-screen md:px-8 md:py-0">
        {children}
      </main>
    </div>
  );
}
