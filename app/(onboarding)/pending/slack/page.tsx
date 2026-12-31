import { SlackCallback } from '@/components/onboarding/SlackCallback';

type SlackCallbackPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/** Slack returns the member here after they sign in or cancel. */
export default async function SlackCallbackPage({ searchParams }: SlackCallbackPageProps) {
  const { code, state } = await searchParams;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 sm:px-8 py-10">
      <SlackCallback
        code={typeof code === 'string' ? code : null}
        state={typeof state === 'string' ? state : null}
      />
    </div>
  );
}
