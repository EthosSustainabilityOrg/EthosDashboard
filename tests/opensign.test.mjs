/**
 * tests/opensign.test.mjs
 * OpenSign sends, through the real client, both send routes and the webhook.
 * Run with `node --test tests/opensign.test.mjs` (also part of scripts/check.mjs).
 *
 * Nothing leaves this machine: fetch is replaced, and Supabase and the notification
 * layer are in-memory stubs. Replies copy OpenSign's published v1.2 examples.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

const root = new URL('../', import.meta.url);

Object.assign(process.env, {
  OPENSIGN_ENV: 'sandbox',
  OPENSIGN_API_KEY: 'test-token',
  OPENSIGN_WEBHOOK_SECRET: 'test-secret',
  OPENSIGN_WAIVER_TEMPLATE_ID: 'waiverTpl',
  OPENSIGN_CONSENT_TEMPLATE_ID: 'consentTpl',
});

const STUBS = {
  '@/lib/supabase-admin': 'export const supabaseAdmin = globalThis.testSupabase;',
  '@/lib/notifications': 'export function notify() {}',
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) {
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    }
    // next has no exports map, so plain Node needs the extension.
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    return nextResolve(specifier, context);
  },
});

const USER_ID = 'user-1';
let requests;
let reply;
let tables;

/** Just enough of the Supabase query builder for these routes, one row per table. */
function from(table) {
  const row = tables[table];
  let matches = Boolean(row);
  let changes = null;
  const run = () => {
    if (!matches) return null;
    if (changes) Object.assign(row, changes);
    return { ...row };
  };
  const query = {
    select: () => query,
    limit: () => query,
    eq(column, value) {
      matches &&= row[column] === value;
      return query;
    },
    neq(column, value) {
      matches &&= row[column] !== value;
      return query;
    },
    update(values) {
      changes = values;
      return query;
    },
    async insert(values) {
      tables.inserted.push({ table, ...values });
      return { error: null };
    },
    maybeSingle: async () => ({ data: run(), error: null }),
    then(resolve, reject) {
      const result = run();
      return Promise.resolve({ data: result ? [result] : [], error: null }).then(resolve, reject);
    },
  };
  return query;
}

globalThis.testSupabase = {
  from,
  auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) },
};

globalThis.fetch = async (url, init) => {
  requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
  if (reply instanceof Error) throw reply;
  return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), {
    status: reply.status,
  });
};

const SENT = {
  status: 200,
  body: {
    objectId: 'hji2zxcv2P',
    signurl: [{ email: 'mail@example.com', url: 'https://url-to-sign-document.com' }],
    message: 'Document sent successfully!',
  },
};

const { NextRequest } = await import('next/server.js');
const { POST: sendWaiver } = await import('../app/api/onboarding/send-waiver/route.ts');
const { POST: sendConsent } = await import('../app/api/onboarding/send-parental-consent/route.ts');
const { POST: webhook } = await import('../app/api/webhooks/opensign/route.ts');

beforeEach(() => {
  requests = [];
  reply = SENT;
  tables = {
    inserted: [],
    users: {
      user_id: USER_ID,
      org_role_id: 1,
      chapter_id: 'chapter-1',
      first_name: 'Test',
      last_name: 'Volunteer',
      active_login_email: 'volunteer@example.com',
      guardian_name: 'Test Guardian',
      guardian_email: 'guardian@example.com',
    },
    onboarding: {
      onboarding_id: 'onboarding-1',
      user_id: USER_ID,
      waiver_status: 'Not Started',
      waiver_doc_id: null,
      parental_consent_status: 'Not Started',
      parental_consent_doc_id: null,
      completed_at: null,
    },
  };
});

async function call(route) {
  const res = await route(
    new NextRequest('http://localhost/api', {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
    }),
  );
  return { status: res.status, body: await res.json() };
}

function waiverSignedEvent() {
  tables.onboarding.waiver_status = 'Sent';
  tables.onboarding.waiver_doc_id = 'waiverDoc';
  const body = JSON.stringify({ event: 'signed', objectId: 'waiverDoc' });
  const signature = crypto.createHmac('sha256', 'test-secret').update(body).digest('hex');
  return new NextRequest('http://localhost/api', {
    method: 'POST',
    headers: { 'x-webhook-signature': signature },
    body,
  });
}

const GUARDIAN_SIGNER = {
  role: 'Guardian',
  email: 'guardian@example.com',
  name: 'Test Guardian',
};

const ROUTES = [
  {
    name: 'waiver',
    route: sendWaiver,
    template: 'waiverTpl',
    signer: { role: 'Volunteer', email: 'volunteer@example.com', name: 'Test Volunteer' },
    idField: 'waiver_doc_id',
    statusField: 'waiver_status',
  },
  {
    name: 'parental consent',
    route: sendConsent,
    template: 'consentTpl',
    signer: GUARDIAN_SIGNER,
    idField: 'parental_consent_doc_id',
    statusField: 'parental_consent_status',
  },
];

for (const { name, route, template, signer, idField, statusField } of ROUTES) {
  test(`${name}: sends the signer with its role and stores objectId`, async () => {
    const { status, body } = await call(route);

    assert.equal(requests.length, 1);
    assert.equal(
      requests[0].url,
      `https://sandbox.opensignlabs.com/api/v1.2/createdocument/${template}`,
    );
    assert.equal(requests[0].headers['x-api-token'], 'test-token');
    assert.deepEqual(requests[0].body, { signers: [signer] });

    assert.equal(status, 200);
    assert.equal(body.data[idField], 'hji2zxcv2P');
    assert.equal(tables.onboarding[idField], 'hji2zxcv2P');
    assert.equal(tables.onboarding[statusField], 'Sent');
    assert.deepEqual(tables.inserted, []);
  });

  const failures = [
    {
      label: "OpenSign's error text",
      reply: { status: 400, body: { error: 'Please setup template properly!' } },
      message: `OpenSign ${name} send failed: Please setup template properly!`,
      log: `OpenSign ${name} send failed (HTTP 400): Please setup template properly!`,
    },
    {
      label: 'the status of a reply that is not JSON',
      reply: { status: 503, body: '<html>Unavailable</html>' },
      message: `OpenSign ${name} send failed: OpenSign returned HTTP 503`,
      log: `OpenSign ${name} send failed (HTTP 503): OpenSign returned HTTP 503`,
    },
    {
      label: 'a success reply with no document id',
      reply: { status: 200, body: { message: 'Document sent successfully!' } },
      message: `OpenSign ${name} send failed: OpenSign response did not include a document ID`,
      log: `OpenSign ${name} send failed (HTTP 200): OpenSign response did not include a document ID`,
    },
    {
      label: 'a network failure in the log only',
      reply: new Error('connect ECONNREFUSED 10.0.0.1'),
      message: `OpenSign ${name} send failed`,
      log: `OpenSign ${name} send failed: connect ECONNREFUSED 10.0.0.1`,
    },
  ];

  for (const failure of failures) {
    test(`${name}: reports ${failure.label}`, async () => {
      reply = failure.reply;
      const { status, body } = await call(route);

      assert.equal(status, 502);
      assert.deepEqual(body, {
        data: null,
        error: { code: 'INTEGRATION_ERROR', message: failure.message },
      });
      assert.deepEqual(tables.inserted, [
        {
          table: 'system_logs',
          integration: 'OpenSign',
          error_type: 'Document Send Failed',
          error_message: failure.log,
          affected_user_id: USER_ID,
          resolved: false,
        },
      ]);
      assert.equal(tables.onboarding[idField], null);
      assert.equal(tables.onboarding[statusField], 'Not Started');
    });
  }
}

test('webhook: a signed waiver sends consent to the guardian and stores objectId', async () => {
  const res = await webhook(waiverSignedEvent());

  assert.equal(res.status, 200);
  assert.deepEqual(requests.map((request) => request.body), [{ signers: [GUARDIAN_SIGNER] }]);
  assert.equal(tables.onboarding.waiver_status, 'Signed');
  assert.equal(tables.onboarding.parental_consent_doc_id, 'hji2zxcv2P');
  assert.equal(tables.onboarding.parental_consent_status, 'Sent');
});

test('webhook: a failed consent send is logged and still fails the delivery', async () => {
  reply = { status: 400, body: { error: 'Please setup template properly!' } };

  await assert.rejects(webhook(waiverSignedEvent()), /Please setup template properly!/);
  assert.equal(tables.inserted.length, 1);
  assert.equal(
    tables.inserted[0].error_message,
    'OpenSign parental consent send failed (HTTP 400): Please setup template properly!',
  );
  assert.equal(tables.onboarding.parental_consent_status, 'Not Started');
});
