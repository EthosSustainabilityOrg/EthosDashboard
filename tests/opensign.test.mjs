/**
 * tests/opensign.test.mjs
 * OpenSign sends, through the real client and every route that starts one.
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
  const filters = [];
  let changes = null;
  // Filters are checked when the query runs, as Postgres does, so racing updates are real.
  const run = () => {
    if (!row || !filters.every((passes) => passes())) return null;
    if (changes) Object.assign(row, changes);
    return { ...row };
  };
  const query = {
    select: () => query,
    limit: () => query,
    eq(column, value) {
      filters.push(() => row[column] === value);
      return query;
    },
    neq(column, value) {
      filters.push(() => row[column] !== value);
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
const { PATCH: saveProgress } = await import('../app/api/onboarding/orientation-progress/route.ts');
const { POST: resendConsent } = await import('../app/api/system-logs/[log_id]/resend-consent/route.ts');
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
    errorType: 'Waiver Send Failed',
    idField: 'waiver_doc_id',
    statusField: 'waiver_status',
  },
  {
    name: 'parental consent',
    route: sendConsent,
    template: 'consentTpl',
    signer: GUARDIAN_SIGNER,
    errorType: 'Parental Consent Send Failed',
    idField: 'parental_consent_doc_id',
    statusField: 'parental_consent_status',
  },
];

for (const { name, route, template, signer, errorType, idField, statusField } of ROUTES) {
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
          error_type: errorType,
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

const ALL_BUT_FAQS = { welcome: true, safety: true, how_we_work: true, faqs: false };

async function completeChapter(chapter) {
  const res = await saveProgress(
    new NextRequest('http://localhost/api', {
      method: 'PATCH',
      headers: { authorization: 'Bearer test' },
      body: JSON.stringify({ chapter, completed: true }),
    }),
  );
  return { status: res.status, body: await res.json() };
}

test('orientation: the last chapter sends the waiver', async () => {
  tables.onboarding.orientation_progress = JSON.stringify(ALL_BUT_FAQS);
  const { status, body } = await completeChapter('faqs');

  assert.equal(status, 200);
  assert.deepEqual(requests.map((request) => request.body), [{ signers: [ROUTES[0].signer] }]);
  assert.equal(body.data.waiver_status, 'Sent');
  assert.equal(body.data.waiver_doc_id, 'hji2zxcv2P');
  assert.equal(tables.onboarding.waiver_status, 'Sent');
  assert.equal(tables.onboarding.waiver_doc_id, 'hji2zxcv2P');
});

test('orientation: an earlier chapter sends nothing', async () => {
  await completeChapter('welcome');
  assert.equal(requests.length, 0);
});

test('orientation: finishing twice at once sends one waiver', async () => {
  tables.onboarding.orientation_progress = JSON.stringify(ALL_BUT_FAQS);
  const results = await Promise.all([completeChapter('faqs'), completeChapter('faqs')]);

  assert.deepEqual(results.map((result) => result.status), [200, 200]);
  assert.equal(requests.length, 1);
});

for (const waiverStatus of ['Sent', 'Signed']) {
  test(`orientation: a waiver already ${waiverStatus} is left alone`, async () => {
    tables.onboarding.orientation_progress = JSON.stringify(ALL_BUT_FAQS);
    tables.onboarding.waiver_status = waiverStatus;
    await completeChapter('faqs');

    assert.equal(requests.length, 0);
    assert.equal(tables.onboarding.waiver_status, waiverStatus);
  });
}

test('orientation: a failed waiver keeps the progress, logs, and can be retried', async () => {
  tables.onboarding.orientation_progress = JSON.stringify(ALL_BUT_FAQS);
  reply = { status: 400, body: { error: 'Please setup template properly!' } };
  const { status, body } = await completeChapter('faqs');

  assert.equal(status, 200);
  assert.equal(body.data.orientation_progress.faqs, true);
  assert.equal(body.data.waiver_status, 'Not Started');
  assert.equal(tables.onboarding.waiver_status, 'Not Started');
  assert.deepEqual(tables.inserted.map((log) => log.error_type), ['Waiver Send Failed']);

  reply = SENT;
  await completeChapter('faqs');
  assert.equal(tables.onboarding.waiver_status, 'Sent');
});

function setUpFailedConsent({ role = 3, waiver = 'Signed', consent = 'Not Started', errorType } = {}) {
  tables.users.org_role_id = role;
  tables.onboarding.waiver_status = waiver;
  tables.onboarding.parental_consent_status = consent;
  tables.system_logs = {
    log_id: 'log-1',
    error_type: errorType ?? 'Parental Consent Send Failed',
    affected_user_id: USER_ID,
    resolved: false,
  };
}

const callResend = () =>
  call((req) => resendConsent(req, { params: Promise.resolve({ log_id: 'log-1' }) }));

test('resend consent: the Board sends it to the guardian and the log is resolved', async () => {
  setUpFailedConsent();
  const { status, body } = await callResend();

  assert.equal(status, 200);
  assert.deepEqual(body, { data: { parental_consent_status: 'Sent' }, error: null });
  assert.deepEqual(requests.map((request) => request.body), [{ signers: [GUARDIAN_SIGNER] }]);
  assert.equal(tables.onboarding.parental_consent_doc_id, 'hji2zxcv2P');
  assert.equal(tables.onboarding.parental_consent_status, 'Sent');
  assert.equal(tables.system_logs.resolved, true);
});

const REFUSALS = [
  { label: 'a Member', setup: { role: 1 }, status: 403 },
  { label: 'a Project Lead', setup: { role: 2 }, status: 403 },
  { label: 'an unsigned waiver', setup: { waiver: 'Sent' }, status: 409 },
  { label: 'consent already sent', setup: { consent: 'Sent' }, status: 409 },
  { label: 'consent already signed', setup: { consent: 'Signed' }, status: 409 },
  { label: 'a log for something else', setup: { errorType: 'Waiver Send Failed' }, status: 404 },
];

for (const { label, setup, status } of REFUSALS) {
  test(`resend consent: refuses ${label}`, async () => {
    setUpFailedConsent(setup);
    const result = await callResend();

    assert.equal(result.status, status);
    assert.equal(requests.length, 0);
    assert.equal(tables.system_logs.resolved, false);
    assert.equal(tables.onboarding.parental_consent_status, setup.consent ?? 'Not Started');
  });
}

test('resend consent: a second failure is reported and the log stays open', async () => {
  setUpFailedConsent();
  reply = { status: 400, body: { error: 'Please setup template properly!' } };
  const { status, body } = await callResend();

  assert.equal(status, 502);
  assert.match(body.error.message, /Please setup template properly!/);
  assert.equal(tables.inserted.length, 1);
  assert.equal(tables.system_logs.resolved, false);
  assert.equal(tables.onboarding.parental_consent_status, 'Not Started');
});
