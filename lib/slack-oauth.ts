/**
 * lib/slack-oauth.ts
 * Connects a member's Slack account with Sign in with Slack (OpenID Connect).
 * Contract from docs.slack.dev/authentication/sign-in-with-slack, read 2026-12-31.
 *
 * Server only. The browser half is lib/slack-connect-client.ts.
 */
const SLACK_API = 'https://slack.com/api';
const SLACK_TIMEOUT_MS = 15_000;

/**
 * `reason` decides what the member is told:
 *  - expired: the code was already used or timed out. Trying again fixes it.
 *  - wrong_workspace: they signed in to a Slack workspace that is not Ethos.
 *  - unavailable: Slack or our Slack app settings are at fault, not the member.
 */
export type SlackConnectReason = 'expired' | 'wrong_workspace' | 'unavailable';

export class SlackConnectError extends Error {
  readonly reason: SlackConnectReason;

  constructor(reason: SlackConnectReason, message: string) {
    super(message);
    this.name = 'SlackConnectError';
    this.reason = reason;
  }
}

/**
 * The client id when connecting can work end to end, or null. The bot token is part of
 * the check because it is what tells us which workspace is ours.
 */
export function getSlackClientId(): string | null {
  const { SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_BOT_TOKEN } = process.env;
  return SLACK_CLIENT_ID && SLACK_CLIENT_SECRET && SLACK_BOT_TOKEN ? SLACK_CLIENT_ID : null;
}

async function callSlack(
  method: string,
  params: Record<string, string>,
  token?: string,
): Promise<Record<string, unknown>> {
  let data: unknown;
  try {
    const res = await fetch(`${SLACK_API}/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
    });
    data = await res.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'request failed';
    throw new SlackConnectError('unavailable', `${method}: ${detail}`);
  }

  const reply = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  if (reply.ok !== true) {
    const code = typeof reply.error === 'string' ? reply.error : 'unexpected reply';
    const expired = code === 'invalid_code' || code === 'invalid_grant';
    throw new SlackConnectError(expired ? 'expired' : 'unavailable', `${method}: ${code}`);
  }
  return reply;
}

function readString(reply: Record<string, unknown>, key: string, method: string): string {
  const value = reply[key];
  if (typeof value !== 'string' || !value) {
    throw new SlackConnectError('unavailable', `${method}: reply had no ${key}`);
  }
  return value;
}

/**
 * Exchange the code from Slack for the member's Slack user id.
 *
 * Slack user ids only mean something inside one workspace, and anyone can sign in from
 * any workspace, so the member's workspace must match the bot's. Only `openid` is
 * requested, so no name, email or photo is asked for. The access token is not kept.
 */
export async function identifySlackUser(code: string, redirectUri: string): Promise<string> {
  const clientId = getSlackClientId();
  if (!clientId) throw new SlackConnectError('unavailable', 'Slack app credentials are not set');

  const grant = await callSlack('openid.connect.token', {
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: process.env.SLACK_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri,
  });
  const accessToken = readString(grant, 'access_token', 'openid.connect.token');

  const [member, bot] = await Promise.all([
    callSlack('openid.connect.userInfo', {}, accessToken),
    callSlack('auth.test', {}, process.env.SLACK_BOT_TOKEN),
  ]);

  const memberTeam = readString(member, 'https://slack.com/team_id', 'openid.connect.userInfo');
  if (memberTeam !== readString(bot, 'team_id', 'auth.test')) {
    throw new SlackConnectError('wrong_workspace', 'Signed in to a different workspace');
  }

  return readString(member, 'https://slack.com/user_id', 'openid.connect.userInfo');
}
