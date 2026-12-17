import type { Metadata } from 'next';
import { LegalPlaceholder } from '@/components/legal/LegalPlaceholder';

export const metadata: Metadata = {
  title: 'Privacy Policy | Ethos',
};

// PLACEHOLDER. The policy text is pending review by a qualified person; see
// components/legal/LegalPlaceholder.tsx before changing this page.
export default function PrivacyPage() {
  return <LegalPlaceholder title="Privacy Policy" />;
}
