/**
 * lib/slack-connect-client.ts
 * Browser half of connecting Slack: leaves for Slack, and checks the reply is ours.
 */

/** Where Slack sends the member back. Registered as a redirect URL in the Slack app. */
export const SLACK_CALLBACK_PATH = '/pending/slack';

const STATE_KEY = 'ethos_slack_state';

/**
 * Send the browser to Slack. The random state is kept in this tab and compared on
 * return, so a link crafted by someone else cannot attach their Slack account here.
 */
export function startSlackConnect(clientId: string): void {
  const state = crypto.randomUUID();
  sessionStorage.setItem(STATE_KEY, state);

  const url = new URL('https://slack.com/openid/connect/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    scope: 'openid',
    client_id: clientId,
    state,
    redirect_uri: `${window.location.origin}${SLACK_CALLBACK_PATH}`,
  }).toString();
  window.location.assign(url);
}

/** True once per attempt: the stored state is used up whether or not it matches. */
export function takeSlackState(state: string | null): boolean {
  const expected = sessionStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  return expected !== null && expected === state;
}
