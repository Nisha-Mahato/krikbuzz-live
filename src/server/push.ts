import * as webPush from 'web-push';
import { config } from './config';
import { query } from './db';
import { MATCH_ID } from '../shared/types';

let configured = false;

if (config.vapidPublicKey && config.vapidPrivateKey) {
  try {
    webPush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
    configured = true;
  } catch (err) {
    console.error('[push] invalid VAPID configuration:', (err as Error).message);
  }
}

export function pushConfigured(): boolean {
  return configured;
}

export function pushPublicKey(): string | null {
  return configured ? config.vapidPublicKey : null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export async function savePushSubscription(userId: number, subscription: PushSubscriptionInput): Promise<void> {
  await query(
    `INSERT INTO push_subscriptions (user_id, match_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET
       user_id = EXCLUDED.user_id, match_id = EXCLUDED.match_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [userId, MATCH_ID, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth]
  );
}

export async function removePushSubscription(userId: number, endpoint: string): Promise<void> {
  await query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, endpoint]);
}

export interface WicketPushInput {
  seq: number;
  dismissed: string;
  wicketType: string;
  bowler: string;
  battingTeamName: string;
  battingTeamShort: string;
  runs: number;
  wickets: number;
  overs: string;
}

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Fan-out a wicket notification to every browser that opted in. Fire-and-forget from the simulator so
 * a slow or dead push endpoint can never delay the live ball feed. Expired endpoints (404/410) are pruned.
 */
export async function sendWicketPush(input: WicketPushInput): Promise<{ sent: number; removed: number }> {
  if (!configured) return { sent: 0, removed: 0 };
  const result = await query<SubscriptionRow>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE match_id = $1',
    [MATCH_ID]
  );
  if (result.rows.length === 0) return { sent: 0, removed: 0 };

  const how = input.wicketType === 'caught' ? 'caught' : input.wicketType === 'lbw' ? 'lbw' : 'bowled';
  const payload = JSON.stringify({
    title: `Wicket! ${input.dismissed}`,
    body: `${input.dismissed} ${how} b ${input.bowler}. ${input.battingTeamName} ${input.runs}/${input.wickets} after ${input.overs} overs.`,
    url: '/',
    tag: `krikbuzz-wicket-${input.seq}`
  });

  let sent = 0;
  let removed = 0;
  for (const row of result.rows) {
    try {
      await webPush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        payload,
        { TTL: 600, urgency: 'high' }
      );
      sent += 1;
      await query('UPDATE push_subscriptions SET last_success_at = now() WHERE id = $1', [row.id]);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await query('DELETE FROM push_subscriptions WHERE id = $1', [row.id]);
        removed += 1;
      } else {
        console.warn(`[push] delivery failed (${status ?? 'network'}): ${(err as Error).message}`);
      }
    }
  }
  return { sent, removed };
}
