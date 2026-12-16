'use client';

import { useEffect, useMemo, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import type { NotificationPreferences } from '@/types/notification-preferences';
import { Button } from '@/components/ui/Button';

/**
 * Asks a member once whether they want announcement emails. Announcements are
 * in-app only by default, and the card recommends turning on both email and Slack
 * (decisions 2026-12-16).
 *
 * Shown only while announcement_email_prompted_at is null. Either answer sets
 * announcement_email, and the API stamps the prompted time on that first write, so
 * the prompt does not return. Before migration 030 the field is absent rather than
 * null, and the prompt stays hidden.
 */
export function AnnouncementEmailPrompt() {
  const [isVisible, setIsVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const supabase = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      ),
    [],
  );

  async function getAuthHeaders() {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    return {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  }

  useEffect(() => {
    async function checkPrompt() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) return;

      const response = await fetch('/api/notification-preferences/me', {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
      });
      const body = (await response.json().catch(() => null)) as ApiResponse<NotificationPreferences> | null;

      setIsVisible(body?.data?.announcement_email_prompted_at === null);
    }

    void checkPrompt();
  }, [supabase]);

  type Choice = { announcement_email: boolean; announcement_slack?: boolean };

  async function answer(choice: Choice) {
    setIsSaving(true);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/notification-preferences/me', {
        method: 'PATCH',
        headers: await getAuthHeaders(),
        body: JSON.stringify(choice),
      });
      const body = (await response.json().catch(() => null)) as ApiResponse<NotificationPreferences> | null;

      if (!response.ok || !body?.data) {
        setErrorMessage(body?.error?.message ?? 'Your choice could not be saved. Please try again.');
        return;
      }

      setIsVisible(false);
    } catch {
      setErrorMessage('Your choice could not be saved. Please try again.');
    } finally {
      setIsSaving(false);
    }
  }

  if (!isVisible) return null;

  return (
    <section className="mb-8 rounded-xl border border-peach bg-cream p-5" aria-labelledby="announcement-email-prompt">
      <h2 id="announcement-email-prompt" className="text-lg font-bold text-espresso">
        Get Ethos announcements by email and Slack?
      </h2>
      <p className="mt-2 text-sm text-espresso">
        New announcements always show up in the app. We recommend also turning on email and
        Slack so you do not miss one. Slack messages reach you once your Slack account is
        connected. You can change this any time in Account settings.
      </p>

      {errorMessage ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-espresso">
          {errorMessage}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-3">
        <Button
          onClick={() => void answer({ announcement_email: true, announcement_slack: true })}
          disabled={isSaving}
        >
          Turn on email and Slack (recommended)
        </Button>
        <Button
          variant="ghost"
          className="border border-sand"
          onClick={() => void answer({ announcement_email: true })}
          disabled={isSaving}
        >
          Email only
        </Button>
        <Button
          variant="ghost"
          className="border border-sand"
          onClick={() => void answer({ announcement_email: false })}
          disabled={isSaving}
        >
          No thanks
        </Button>
      </div>
    </section>
  );
}
