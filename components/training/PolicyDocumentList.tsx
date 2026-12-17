'use client';

import { useMemo, useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import type { ApiResponse } from '@/types/api';
import { AddFileSheet } from '@/components/project-detail/AddFileSheet';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export type PolicyDocument = {
  file_id: string;
  file_name: string;
  drive_url: string;
  acknowledged: boolean;
  acknowledged_at: string | null;
};

type PolicyDocumentListProps = {
  documents: PolicyDocument[];
  isBoard?: boolean;
};

type AcknowledgeResponse = {
  acknowledgment_id: string;
  user_id: string;
  file_id: string;
  acknowledged_at: string;
};

export function PolicyDocumentList({ documents, isBoard = false }: PolicyDocumentListProps) {
  const [policyDocuments, setPolicyDocuments] = useState(documents);
  const [message, setMessage] = useState('');
  const [addPolicyOpen, setAddPolicyOpen] = useState(false);
  const allAcknowledged =
    policyDocuments.length > 0 && policyDocuments.every((document) => document.acknowledged);

  const supabase = useMemo(
    () =>
      createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
      ),
    [],
  );

  async function markReviewed(fileId: string) {
    setMessage('');

    const {
      data: { session },
    } = await supabase.auth.getSession();

    const response = await fetch('/api/policy-acknowledgments/me', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({ file_id: fileId }),
    });

    const body = (await response.json()) as ApiResponse<AcknowledgeResponse>;

    if (!response.ok || body.error) {
      setMessage(body.error?.message ?? 'Could not mark this document as reviewed.');
      return;
    }

    setPolicyDocuments((current) =>
      current.map((document) =>
        document.file_id === fileId
          ? {
              ...document,
              acknowledged: true,
              acknowledged_at: body.data.acknowledged_at,
            }
          : document,
      ),
    );
  }

  return (
    <div className="rounded-xl border border-sand bg-cream">
      {isBoard ? (
        <div className="flex justify-end border-b border-sand px-5 py-4">
          <Button variant="primary" size="sm" onClick={() => setAddPolicyOpen(true)}>
            Add Policy Document
          </Button>
        </div>
      ) : null}

      {allAcknowledged ? (
        <div className="border-b border-sand px-5 py-4 text-sm font-semibold text-green-700">
          All documents reviewed ✓
        </div>
      ) : null}

      {policyDocuments.length > 0 ? (
        policyDocuments.map((document) => (
          <div
            key={document.file_id}
            className="flex flex-col gap-3 border-b border-sand px-5 py-4 last:border-b-0 lg:flex-row lg:items-center lg:gap-4"
          >
            <a
              href={document.drive_url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 break-words font-semibold text-espresso underline-offset-4 hover:underline lg:flex-1 lg:truncate"
            >
              {document.file_name}
            </a>

            <div className="flex shrink-0 flex-wrap items-center gap-3">
            {document.acknowledged ? (
              <Badge label="Reviewed ✓" variant="success" />
            ) : (
              <>
                <Badge label="Review required" variant="peach" />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void markReviewed(document.file_id);
                  }}
                >
                  Mark as reviewed
                </Button>
              </>
            )}
            </div>
          </div>
        ))
      ) : (
        <p className="px-5 py-8 text-center text-sm text-warm-gray">
          No policy documents yet
        </p>
      )}

      {message ? <p className="border-t border-sand px-5 py-3 text-sm text-red-500">{message}</p> : null}

      {addPolicyOpen ? (
        <AddFileSheet
          forceCategory="Universal"
          forceIsPolicy
          onClose={() => setAddPolicyOpen(false)}
          onAdded={(file) => {
            setPolicyDocuments((current) => [
              {
                file_id: file.file_id,
                file_name: file.file_name,
                drive_url: file.drive_url,
                acknowledged: false,
                acknowledged_at: null,
              },
              ...current,
            ]);
            setAddPolicyOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
