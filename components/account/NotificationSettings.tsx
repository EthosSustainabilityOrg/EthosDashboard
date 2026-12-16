'use client';

import { useEffect, useMemo, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import type { NotificationPreferences } from '@/types/notification-preferences';
import { Toggle } from '@/components/ui/Toggle';

type ToggleField = Exclude<
  keyof NotificationPreferences,
  'preference_id' | 'user_id' | 'updated_at' | 'announcement_email_prompted_at'
>;

type EventRow = {
  label: string;
  description: string;
  email: ToggleField;
  slack: ToggleField;
};

const EVENT_ROWS: ReadonlyArray<EventRow> = [
  {
    label: 'Application received',
    description: 'When an application is submitted to you or to a project you lead.',
    email: 'application_received_email',
    slack: 'application_received_slack',
  },
  {
    label: 'Application approved',
    description: 'When one of your applications is approved.',
    email: 'application_approved_email',
    slack: 'application_approved_slack',
  },
  {
    label: 'Application not accepted',
    description: 'When one of your applications is not accepted.',
    email: 'application_rejected_email',
    slack: 'application_rejected_slack',
  },
  {
    label: 'Task assigned',
    description: 'When someone assigns you a task.',
    email: 'task_assigned_email',
    slack: 'task_assigned_slack',
  },
  {
    label: 'Task updated',
    description: 'When a task you are part of changes status.',
    email: 'task_updated_email',
    slack: 'task_updated_slack',
  },
  {
    label: 'Badge earned',
    description: 'When you are awarded a badge.',
    email: 'badge_awarded_email',
    slack: 'badge_awarded_slack',
  },
  {
    label: 'Role changed',
    description: 'When your role in Ethos or on a project changes.',
    email: 'role_changed_email',
    slack: 'role_changed_slack',
  },
  {
    label: 'Announcements',
    description: 'New Ethos announcements. Off by default; you can always read them on the Announcements page.',
    email: 'announcement_email',
    slack: 'announcement_slack',
  },
  {
    label: 'Onboarding',
    description: 'Updates about your onboarding steps.',
    email: 'onboarding_step_email',
    slack: 'onboarding_step_slack',
  },
  {
    label: 'Other updates',
    description: 'Project, budget and other updates that do not fit the categories above.',
    email: 'general_email',
    slack: 'general_slack',
  },
];

export function NotificationSettings() {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [savingField, setSavingField] = useState<ToggleField | null>(null);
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
    async function loadPreferences() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const response = await fetch('/api/notification-preferences/me', {
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
      });
      const body = (await response.json().catch(() => null)) as ApiResponse<NotificationPreferences> | null;

      setPreferences(body?.data ?? null);
      setIsLoading(false);
    }

    void loadPreferences();
  }, [supabase]);

  async function updateField(field: ToggleField, value: boolean) {
    setSavingField(field);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/notification-preferences/me', {
        method: 'PATCH',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ [field]: value }),
      });
      const body = (await response.json().catch(() => null)) as ApiResponse<NotificationPreferences> | null;

      if (!response.ok || !body?.data) {
        setErrorMessage(body?.error?.message ?? 'Your notification settings could not be saved.');
        return;
      }

      setPreferences(body.data);
    } catch {
      setErrorMessage('Your notification settings could not be saved.');
    } finally {
      setSavingField(null);
    }
  }

  // A row is shown only when both its columns exist. The Onboarding and Other updates
  // columns arrive with migration 030.
  const rows = preferences
    ? EVENT_ROWS.filter(
        (row) => typeof preferences[row.email] === 'boolean' && typeof preferences[row.slack] === 'boolean',
      )
    : [];

  return (
    <section className="mt-8 rounded-xl border border-sand bg-cream p-6">
      <h2 className="text-xl font-bold text-espresso">Notifications</h2>
      <p className="mt-2 text-sm text-brown-mid">
        Everything always appears in your in-app notifications. Choose what also reaches you by
        email or Slack. We recommend keeping both on so you do not miss anything. Slack
        messages only reach you once your Slack account is connected.
      </p>

      {isLoading ? (
        <p className="mt-6 text-sm text-warm-gray">Loading...</p>
      ) : !preferences ? (
        <p className="mt-6 text-sm text-warm-gray">Notification settings could not be loaded.</p>
      ) : (
        <>
          {errorMessage ? (
            <p role="alert" className="mt-4 rounded-lg bg-peach-light px-4 py-3 text-sm text-espresso">
              {errorMessage}
            </p>
          ) : null}

          <div className="mt-6 divide-y divide-sand">
            {rows.map((row) => (
              <div key={row.email} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="sm:pr-6">
                  <p className="font-semibold text-espresso">{row.label}</p>
                  <p className="mt-1 text-sm text-brown-mid">{row.description}</p>
                </div>
                <div className="flex shrink-0 gap-6">
                  <Toggle
                    label="Email"
                    checked={preferences[row.email] === true}
                    disabled={savingField !== null}
                    onChange={(value) => void updateField(row.email, value)}
                  />
                  <Toggle
                    label="Slack"
                    checked={preferences[row.slack] === true}
                    disabled={savingField !== null}
                    onChange={(value) => void updateField(row.slack, value)}
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
