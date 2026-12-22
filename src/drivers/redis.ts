import { ClientClosedError, type createClient } from 'redis';
import CacheDriver from './driver';
import { Config } from './types';
import valueOf from '../support/value-of';
import withinDeadline from '../support/within-deadline';

/**
 * How long opening the client, or one command on it, may take before the driver gives up.
 *
 * A healthy cold TLS handshake to Redis takes a few hundred milliseconds and a command a few, so
 * this leaves room for a slow one. It is short because every caller pays it while Redis is down.
 */
export const COMMAND_DEADLINE_MS = 2_000;

export default class RedisDriver<Client extends ReturnType<typeof createClient>> extends CacheDriver<Client> {
  private timer?: NodeJS.Timer;

  /** The idle `QUIT` while it waits for its reply; cleared once it settles. */
  private quitting?: Promise<unknown>;

  constructor(client: Client, config: Partial<Config> = {}) {
    super(client, config);
  }

  public async decrement(key: string, count = 1): Promise<number> {
    return this.connect(() => {
      const sanatised = this.key(key);

      return count > 1 ? this.store.decrBy(sanatised, count) : this.store.decr(sanatised);
    });
  }

  public async flush(): Promise<void> {
    await this.connect(() => this.store.flushAll());
  }

  public async get<T>(key: string | number): Promise<T | null>;
  public async get<T, U extends T = T>(key: string | number, fallback: T): Promise<U>;
  public async get<T, U extends T = T>(key: string | number, fallback: () => T): Promise<U>;
  public async get<T>(key: string | number, fallback: T = null as unknown as T) {
    // Only the Redis reads are timed: the fallback is the caller's own work, and may rightly take longer.
    const found = await this.connect(async () => (
      await this.has(key) ? { cache: await this.store.get(this.key(key)) } : null
    ));

    if (!found) return valueOf(fallback);

    try {
      return JSON.parse(found.cache!);
    } catch (error) {
      return found.cache;
    }
  }

  public async getMany<T = any>(keys: string[] | number[], fallback: T[] = []): Promise<T[]> {
    return this.connect(async () => {
      const response = await this.api().mGet(keys.map(this.key));

      return response.length > 0
        ? response
          .filter((item): item is string => item !== null)
          .map(item => JSON.parse(item))
        : fallback;
    });
  }

  public async has(key: string | number): Promise<boolean> {
    return !!(await this.connect(() => this.store.exists(this.key(key))));
  }

  public async increment(key: string, count = 1): Promise<number> {
    return this.connect(() => {
      const sanatised = this.key(key);

      return count > 1 ? this.store.incrBy(sanatised, count) : this.store.incr(sanatised);
    });
  }

  public async put<T>(key: string | number, value: T, expires: Date | null = null): Promise<T> {
    return this.connect(async () => {
      try {
        void await this.store.set(
          this.key(key),
          JSON.stringify(value),
          expires ? { PXAT: this.expires(expires).getTime() } : {}
        );
      } catch (error) {
        console.error(error);
      }

      return value;
    });
  }

  public async remove(key: string | number): Promise<void> {
    await this.connect(() => this.store.del(this.key(key)));
  }

  /**
   * Open the client if it is not ready, run one command on it, and give either step up at
   * `COMMAND_DEADLINE_MS` with a `CacheTimeoutError` (HS-20198).
   *
   * Without the deadlines a Redis that would not answer stopped the request outright: node-redis
   * retries a refused handshake for ever, and has no command timeout of its own, so a serverless
   * request waited until the platform killed it. With them, a caller that can do without the cache
   * gets a failure in time to treat it as a miss.
   *
   * A command that missed its deadline is NOT sent again. It may still reach Redis, and repeating
   * an `INCRBY` or a `SET` that landed would count or write it twice.
   *
   * The idle disconnect is armed however the call ends, including an open or a command that timed
   * out or failed, so neither leaves an idle connection, which nothing would otherwise close, holding
   * the process open. An open abandoned at its deadline may still complete afterwards; if it is still
   * connecting when the timer fires, node-redis queues the `QUIT` and sends it once connected. It
   * sends `QUIT` after the commands already queued, so an abandoned command still finishes first.
   */
  private async connect<T>(callback: () => T): Promise<T> {
    clearTimeout(this.timer);

    try {
      await this.open();

      return await withinDeadline(Promise.resolve().then(callback), 'waiting for a command', COMMAND_DEADLINE_MS);
    } finally {
      this.initDisconnect();
    }
  }

  /**
   * Make the client ready to answer, within the deadline.
   *
   * READY, NOT OPEN. node-redis sets `isOpen` the moment `connect()` STARTS, before the handshake,
   * and queues every command sent before `isReady` in its offline queue. So a client that another
   * caller has begun to open, or that is reconnecting after a dropped socket, reports itself open
   * while nothing it is sent will be answered. Checking `isOpen` alone sent such commands straight
   * into that queue, with no deadline, which is how a Redis that never finished a handshake held
   * hs-360 requests for 700 seconds (HS-20191). `connect()` cannot be called again on a socket that
   * is already opening (node-redis throws "Socket already opened"), so that case waits for `ready`.
   */
  private async open(): Promise<void> {
    // A quit in flight leaves the client ready but closed until its reply, and a command sent then
    // rejects with `ClientClosedError`; opening again before it settles has the quit tear down the
    // new socket (HS-21900). So wait for it, then open afresh.
    if (this.quitting) await this.untilQuit(this.quitting);

    if (this.store.isReady) return;

    if (!this.store.isOpen) {
      void await withinDeadline(this.store.connect(), 'opening the client', COMMAND_DEADLINE_MS);
      return;
    }

    await this.untilReady();
  }

  /**
   * Wait for a client that is already opening to become ready.
   *
   * The listener is removed however the wait ends: one left behind by every request that timed out
   * would pile up on a client that never opens, and Node warns past ten.
   */
  private async untilReady(): Promise<void> {
    const signal: { resolve?: () => void } = {};
    const ready = new Promise<void>(resolve => { signal.resolve = resolve; });
    const onReady = () => signal.resolve?.();

    this.store.once('ready', onReady);

    try {
      await withinDeadline(ready, 'waiting for the client to finish opening', COMMAND_DEADLINE_MS);
    } finally {
      this.store.off('ready', onReady);
    }
  }

  /**
   * Wait for an idle quit in flight, within the deadline. A quit that passes it is dropped with a forced
   * disconnect, so the next call opens a fresh client (HS-23756).
   *
   * A quit can wait for ever: node-redis marks the client closed the moment `QUIT` is sent, which also ends
   * its reconnect loop, so a `QUIT` queued on a client that never reconnects is never sent. Without this,
   * every later call waited for it and timed out until the process restarted.
   */
  private async untilQuit(quitting: Promise<unknown>): Promise<void> {
    try {
      await withinDeadline(quitting, 'waiting for the idle client to close', COMMAND_DEADLINE_MS);
    } catch (error) {
      if (this.quitting === quitting) this.quitting = undefined;
      await this.forceDisconnect();
      throw error;
    }
  }

  /**
   * Close the client at once. `disconnect` rejects every command still queued (a stuck `QUIT` among them)
   * before it closes the socket, and then throws `ClientClosedError` on a client already marked closed,
   * which is expected here.
   */
  private async forceDisconnect(): Promise<void> {
    try {
      await this.store.disconnect();
    } catch (error) {
      if (!(error instanceof ClientClosedError)) console.error('Cache could not disconnect the client', error);
    }
  }

  private initDisconnect() {
    // A nested call (`get` runs `has`) arms this twice; an orphaned timer would quit a socket still in use.
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.store.isOpen) return;

      // Open but not ready is a client still connecting or reconnecting. Quitting it would end node-redis's
      // reconnect loop with the `QUIT` still queued, a quit that never settles (HS-23756), so close it now.
      if (!this.store.isReady) {
        void this.forceDisconnect();
        return;
      }

      // `quit` answers with a promise: a client closed under it rejects there rather than throwing,
      // and a rejection nothing handles ends the process under Node's default (HS-21900: it took
      // bookings.hirespace.com down twice on 2 Dec 2026).
      const quitting = new Promise(resolve => { resolve(this.store.quit()); })
        .catch((e: unknown) => {
          if (!(e instanceof ClientClosedError)) console.error('Cache could not quit the idle client', e);
        })
        .finally(() => {
          if (this.quitting === quitting) this.quitting = undefined;
        });

      this.quitting = quitting;
    }, 5e3);
  }
}
