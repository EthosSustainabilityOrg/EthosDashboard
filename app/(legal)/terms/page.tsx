import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/legal/LegalPlaceholder';

export const metadata: Metadata = {
  title: 'Terms of Service | Ethos',
};

// PLACEHOLDER. The terms text is pending review by a qualified person; see
// components/legal/LegalPlaceholder.tsx before changing this page.
export default function TermsPage() {
  return <LegalPlaceholder title="Terms of Service" />;
}
