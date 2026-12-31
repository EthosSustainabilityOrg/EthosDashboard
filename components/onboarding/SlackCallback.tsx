'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import { takeSlackState } from '@/lib/slack-connect-client';

type SlackCallbackProps = {
  /** Missing when the member cancelled at Slack. */
  code: string | null;
  state: string | null;
};

const NOT_CONNECTED = 'Slack was not connected. You can try again from your checklist.';
const FAILED = 'Slack could not be connected. Please try again.';

/** Returns what to tell the member, or null when Slack is connected. */
async function connect(code: string | null, state: string | null): Promise<string | null> {
  if (!takeSlackState(state) || !code) return NOT_CONNECTED;

  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  );

  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const response = await fetch('/api/onboarding/connect-slack', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({ slack_code: code }),
    });
    const body = (await response.json()) as ApiResponse<unknown>;
    return response.ok && !body.error ? null : (body.error?.message ?? FAILED);
  } catch {
    return FAILED;
  }
}

export function SlackCallback({ code, state }: SlackCallbackProps) {
  const router = useRouter();
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    // A Slack code works once, so the effect must not run it twice.
    if (started.current) return;
    started.current = true;

    void connect(code, state).then((message) => {
      if (message) setProblem(message);
      else router.replace('/pending');
    });
  }, [code, state, router]);

  if (!problem) {
    return <p className="text-center text-sm text-brown-mid">Connecting your Slack account...</p>;
  }

  return (
    <section className="rounded-xl border border-sand bg-cream p-6 text-center" role="alert">
      <h1 className="text-xl font-bold text-espresso">Slack isn&apos;t connected yet</h1>
      <p className="mt-2 text-sm text-brown-mid">{problem}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-x-6 gap-y-3 text-sm font-semibold text-espresso">
        <Link className="underline" href="/pending">
          Back to checklist
        </Link>
        <Link className="underline" href="/pending/orientation">
          Skip for now
        </Link>
      </div>
    </section>
  );
}
