/**
 * tests/slack.test.mjs
 * Connecting Slack, and the Slack gate, through the real routes.
 * Run with `node --test tests/slack.test.mjs` (also part of scripts/check.mjs).
 *
 * Nothing leaves this machine: fetch, Supabase and the notification layer are stubs.
 * Slack replies copy the shapes in docs.slack.dev.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

const root = new URL('../', import.meta.url);

Object.assign(process.env, {
  SLACK_CLIENT_ID: 'client',
  SLACK_CLIENT_SECRET: 'secret',
  SLACK_BOT_TOKEN: 'bot-token',
  OPENSIGN_WEBHOOK_SECRET: 'test-secret',
});

const STUBS = {
  '@/lib/supabase-admin': 'export const supabaseAdmin = globalThis.testSupabase;',
  '@/lib/notifications': 'export function notify(input) { globalThis.testNotices.push(...[input].flat()); }',
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) {
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    }
    if (specifier.startsWith('@/')) return nextResolve(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    return nextResolve(specifier, context);
  },
});

let tables;
let requests;
let replies;

/** Just enough of the Supabase query builder for these routes. */
function from(table) {
  const filters = [];
  let changes = null;
  const run = () => {
    const rows = (tables[table] ??= []).filter((row) => filters.every((passes) => passes(row)));
    if (changes?.slack_user_id && tables.takenSlackIds.includes(changes.slack_user_id)) {
      return { data: null, error: { code: '23505', message: 'duplicate key' } };
    }
    if (changes) rows.forEach((row) => Object.assign(row, changes));
    return { data: rows.map((row) => ({ ...row })), error: null };
  };
  const filter = (passes) => {
    filters.push(passes);
    return query;
  };
  const query = {
    select: () => query,
    limit: () => query,
    returns: () => query,
    eq: (column, value) => filter((row) => row[column] === value),
    neq: (column, value) => filter((row) => row[column] !== value),
    is: (column, value) => filter((row) => (row[column] ?? null) === value),
    not: (column, _is, value) => filter((row) => (row[column] ?? null) !== value),
    gte: (column, value) => filter((row) => row[column] >= value),
    update(values) {
      changes = values;
      return query;
    },
    async insert(values) {
      (tables[table] ??= []).push(values);
      return { error: null };
    },
    async maybeSingle() {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    },
    then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
  };
  return query;
}

globalThis.testSupabase = {
  from,
  auth: { getUser: async () => ({ data: { user: { id: 'member' } }, error: null }) },
};

globalThis.fetch = async (url, init) => {
  const method = url.replace('https://slack.com/api/', '');
  requests.push({ method, token: init.headers.Authorization, body: Object.fromEntries(init.body) });
  const reply = replies[method];
  if (reply instanceof Error) throw reply;
  return Response.json(reply);
};

const { NextRequest } = await import('next/server.js');
const { POST: connectSlack } = await import('../app/api/onboarding/connect-slack/route.ts');
const { GET: getOnboarding } = await import('../app/api/onboarding/me/route.ts');
const { PATCH: saveProgress } = await import('../app/api/onboarding/orientation-progress/route.ts');
const { POST: webhook } = await import('../app/api/webhooks/opensign/route.ts');

const DONE = '2026-12-01T00:00:00.000Z';

beforeEach(() => {
  requests = [];
  globalThis.testNotices = [];
  replies = {
    'openid.connect.token': { ok: true, access_token: 'member-token', token_type: 'Bearer', id_token: 'x' },
    'openid.connect.userInfo': {
      ok: true,
      'https://slack.com/user_id': 'U1',
      'https://slack.com/team_id': 'T-ethos',
    },
    'auth.test': { ok: true, team_id: 'T-ethos', user_id: 'UBOT' },
  };
  tables = {
    takenSlackIds: [],
    users: [
      { user_id: 'member', org_role_id: 1, slack_user_id: null, onboarding_complete: false },
      { user_id: 'board', org_role_id: 3 },
    ],
    onboarding: [
      {
        onboarding_id: 'onboarding-1',
        user_id: 'member',
        slack_connected: false,
        orientation_completed_at: null,
        waiver_status: 'Not Started',
        parental_consent_status: 'Not Started',
        completed_at: null,
      },
    ],
    applications: [
      { application_id: 'a1', user_id: 'member', status: 'Pending', projects: { name: 'Garden', created_by: 'lead' } },
    ],
  };
});

const row = () => tables.onboarding[0];
const allButSlack = () =>
  Object.assign(row(), {
    orientation_completed_at: DONE,
    waiver_status: 'Signed',
    parental_consent_status: 'Signed',
  });

async function connect(body = { slack_code: 'code-1' }) {
  const res = await connectSlack(
    new NextRequest('http://internal/api/onboarding/connect-slack', {
      method: 'POST',
      headers: { authorization: 'Bearer test', host: 'app.example.org', 'x-forwarded-proto': 'https' },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, body: await res.json() };
}

function assertNothingStored() {
  assert.equal(tables.users[0].slack_user_id, null);
  assert.equal(row().slack_connected, false);
}

test('connect: exchanges the code and stores the Slack user id', async () => {
  const { status, body } = await connect();

  assert.equal(status, 200);
  assert.deepEqual(body, { data: { slack_user_id: 'U1', slack_connected: true }, error: null });
  assert.equal(tables.users[0].slack_user_id, 'U1');
  assert.equal(row().slack_connected, true);
  assert.equal(row().completed_at, null);
  assert.deepEqual(requests[0].body, {
    grant_type: 'authorization_code',
    code: 'code-1',
    client_id: 'client',
    client_secret: 'secret',
    redirect_uri: 'https://app.example.org/pending/slack',
  });
  assert.equal(requests.find((r) => r.method === 'openid.connect.userInfo').token, 'Bearer member-token');
  assert.equal(requests.find((r) => r.method === 'auth.test').token, 'Bearer bot-token');
});

test('connect: another workspace is refused and nothing is stored', async () => {
  replies['openid.connect.userInfo']['https://slack.com/team_id'] = 'T-other';
  const { status, body } = await connect();
  assert.equal(status, 409);
  assert.match(body.error.message, /different Slack workspace/);
  assertNothingStored();
});

test('connect: a Slack account someone else connected is refused', async () => {
  tables.takenSlackIds = ['U1'];
  const { status, body } = await connect();
  assert.equal(status, 409);
  assert.match(body.error.message, /already connected/);
  assertNothingStored();
});

test('connect: a used code asks for a retry, with no log or reminder', async () => {
  replies['openid.connect.token'] = { ok: false, error: 'invalid_code' };
  const { status, body } = await connect();
  assert.equal(status, 502);
  assert.match(body.error.message, /expired/);
  assert.equal(tables.system_logs, undefined);
  assert.equal(testNotices.length, 0);
  assertNothingStored();
});

for (const [label, reply] of [
  ['a bad app secret', { ok: false, error: 'bad_client_secret' }],
  ['a network failure', new Error('connect ECONNREFUSED')],
]) {
  test(`connect: ${label} is logged, hidden from the member, and reminds once`, async () => {
    replies['openid.connect.token'] = reply;
    const { status, body } = await connect();
    assert.equal(status, 502);
    assert.doesNotMatch(body.error.message, /secret|ECONN/);
    assert.equal(tables.system_logs[0].integration, 'Slack');
    assert.match(tables.system_logs[0].error_message, /bad_client_secret|ECONNREFUSED/);
    assert.equal(testNotices.length, 1);

    tables.notifications = [
      { user_id: 'member', subject: testNotices[0].subject, sent_at: new Date().toISOString() },
    ];
    await connect();
    assert.equal(testNotices.length, 1);
    assertNothingStored();
  });
}

test('connect: no code, and no checklist, are refused before calling Slack', async () => {
  assert.equal((await connect({})).status, 400);
  tables.onboarding = [];
  assert.equal((await connect()).status, 404);
  assert.equal(requests.length, 0);
});

test('gate: Slack finishing last completes onboarding and tells the Lead and Board', async () => {
  allButSlack();
  await connect();
  assert.notEqual(row().completed_at, null);
  assert.deepEqual(testNotices.map((notice) => notice.userId), ['lead', 'board']);
  assert.equal(tables.users[0].onboarding_complete, false);
});

test('gate: Slack finishing last unlocks a member who is already approved', async () => {
  allButSlack();
  tables.applications[0].status = 'Approved';
  await connect();
  assert.equal(tables.users[0].onboarding_complete, true);
});

test('gate: Slack never completes onboarding without signed consent', async () => {
  allButSlack();
  row().parental_consent_status = 'Sent';
  tables.applications[0].status = 'Approved';
  await connect();
  assert.equal(row().completed_at, null);
  assert.equal(tables.users[0].onboarding_complete, false);
});

test('gate: opening the checklist finishes a record whose last two steps raced', async () => {
  allButSlack().slack_connected = true;
  const load = async () =>
    (await getOnboarding(new NextRequest('http://localhost/api', { headers: { authorization: 'Bearer test' } }))).json();
  const { data } = await load();
  assert.equal(data.completed_at, row().completed_at);
  assert.notEqual(data.completed_at, null);
  await load();
  assert.equal(testNotices.length, 2);
});

for (const connected of [true, false]) {
  test(`gate: consent signed with Slack ${connected ? '' : 'not '}connected`, async () => {
    allButSlack();
    Object.assign(row(), {
      slack_connected: connected,
      parental_consent_status: 'Sent',
      parental_consent_doc_id: 'doc',
    });
    const body = JSON.stringify({ event: 'completed', objectId: 'doc' });
    const signature = crypto.createHmac('sha256', 'test-secret').update(body).digest('hex');
    await webhook(
      new NextRequest('http://localhost/api', { method: 'POST', headers: { 'x-webhook-signature': signature }, body }),
    );
    assert.equal(row().parental_consent_status, 'Signed');
    assert.equal(row().completed_at !== null, connected);
  });

  test(`gate: orientation finished last with Slack ${connected ? '' : 'not '}connected`, async () => {
    allButSlack();
    Object.assign(row(), {
      slack_connected: connected,
      orientation_completed_at: null,
      orientation_progress: JSON.stringify({ welcome: true, safety: true, how_we_work: true, faqs: false }),
    });
    await saveProgress(
      new NextRequest('http://localhost/api', {
        method: 'PATCH',
        headers: { authorization: 'Bearer test' },
        body: JSON.stringify({ chapter: 'faqs', completed: true }),
      }),
    );
    assert.equal(row().completed_at !== null, connected);
  });
}
