import { createClient } from 'redis';
import { config } from './config';

export type DeliverFn = (matchId: string, raw: string) => void;

export interface EventBus {
  readonly kind: 'local' | 'redis';
  publish(matchId: string, raw: string): Promise<void>;
  close(): Promise<void>;
}

const CHANNEL_PREFIX = 'krikbuzz:match:';

class LocalBus implements EventBus {
  readonly kind = 'local' as const;
  constructor(private readonly deliver: DeliverFn) {}
  async publish(matchId: string, raw: string): Promise<void> {
    try {
      this.deliver(matchId, raw);
    } catch (err) {
      console.error('[bus] local delivery failed:', (err as Error).message);
    }
  }
  async close(): Promise<void> {
    // Nothing to close.
  }
}

class RedisBus implements EventBus {
  readonly kind = 'redis' as const;
  private readonly pub = createClient({ url: config.redisUrl });
  private readonly sub = createClient({ url: config.redisUrl });
  private ready = false;

  constructor(private readonly deliver: DeliverFn) {
    this.pub.on('error', (err) => console.error('[redis pub] error:', err.message));
    this.sub.on('error', (err) => console.error('[redis sub] error:', err.message));
  }

  async start(): Promise<void> {
    await Promise.all([this.pub.connect(), this.sub.connect()]);
    await this.sub.pSubscribe(`${CHANNEL_PREFIX}*`, (message, channel) => {
      if (!channel.startsWith(CHANNEL_PREFIX)) return;
      this.deliver(channel.slice(CHANNEL_PREFIX.length), message);
    });
    this.ready = true;
  }

  async publish(matchId: string, raw: string): Promise<void> {
    if (!this.ready || !this.pub.isReady) {
      this.deliver(matchId, raw);
      return;
    }
    try {
      await this.pub.publish(`${CHANNEL_PREFIX}${matchId}`, raw);
    } catch (err) {
      console.error('[redis pub] publish failed, delivering locally:', (err as Error).message);
      this.deliver(matchId, raw);
    }
  }

  async close(): Promise<void> {
    this.ready = false;
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}

/**
 * In-process delivery by default. When REDIS_URL is set, every event goes through Redis pub/sub so
 * two or more API/WS instances can fan out to their own sockets.
 */
export async function createEventBus(deliver: DeliverFn): Promise<EventBus> {
  if (!config.redisUrl) return new LocalBus(deliver);
  const bus = new RedisBus(deliver);
  try {
    await bus.start();
    console.log('[bus] Redis pub/sub enabled');
    return bus;
  } catch (err) {
    console.error('[bus] Redis unavailable at startup, falling back to in-process delivery:', (err as Error).message);
    await bus.close().catch(() => undefined);
    return new LocalBus(deliver);
  }
}
