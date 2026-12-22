import { createClient } from 'redis';

describe('RedisDriver', () => {
  describe('flush', () => {
    test('removes all keys from redis', async () => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyFlushAll = jest.spyOn(driver.api(), 'flushAll').mockImplementation();
      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());

      await driver.flush();

      // @ts-ignore
      expect(driver.api().flushAll).toHaveBeenCalled();

      spyFlushAll.mockRestore();
      spyConnect.mockRestore();
    });
  });

  describe('get', () => {
    test('returns "null" if no key is found and no fallback is provided', async () => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      const spyHas = jest.spyOn(driver, 'has').mockResolvedValue(false);

      expect(await driver.get('foo')).toBeNull();

      spyConnect.mockRestore();
      spyHas.mockRestore();
    });

    test('returns given fallback value if given key is not found', async () => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      const spyHas = jest.spyOn(driver, 'has').mockResolvedValue(false);

      expect(await driver.get('foo', 'baz')).toBe('baz');

      spyConnect.mockRestore();
      spyHas.mockRestore();
    });

    test('returns given fallback callback value if given key is not found', async () => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      const spyHas = jest.spyOn(driver, 'has').mockResolvedValue(false);
      const fallback = jest.fn(async () => 'baz');

      expect(await driver.get('foo', fallback)).toBe('baz');
      expect(fallback).toHaveBeenCalled();

      spyConnect.mockRestore();
      spyHas.mockRestore();
    });

    test('returns cache for given key', async () => {
      const expected = { test: true };

      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      const spyHas = jest.spyOn(driver, 'has').mockResolvedValue(true);
      // @ts-ignore
      const spyApiGet = jest.spyOn(driver.api(), 'get').mockResolvedValue(JSON.stringify(expected));
      const fallback = jest.fn(async () => 'bar');

      expect(await driver.get('foo', fallback)).toEqual(expected);
      expect(fallback).not.toHaveBeenCalled();

      spyConnect.mockRestore();
      spyHas.mockRestore();
      spyApiGet.mockRestore();
    });
  });

  describe('has', () => {
    test.each([true, false])('[%p] returns whether a key exists in the cache', async (exists) => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      // @ts-ignore
      const spyApiExists = jest.spyOn(driver.api(), 'exists').mockResolvedValue(exists);

      expect(await driver.has('foo')).toBe(exists);
      expect(spyApiExists).toHaveBeenCalledWith('foo');

      spyConnect.mockRestore();
      spyApiExists.mockRestore();
    });
  });

  describe('put', () => {
    test.each([null, new Date()])('%# stores an item in the cache with the given key', async (expires) => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      // @ts-ignore
      const spySet = jest.spyOn(driver.api(), 'set').mockResolvedValue('OK');
      // @ts-ignore

      const actual = await driver.put('foo', 'bar', expires);

      expect(actual).toBe('bar');
      expect(spySet).toHaveBeenCalledWith('foo', JSON.stringify('bar'), expires ? { PXAT: expires.getTime() } : {});

      spyConnect.mockRestore();
      spySet.mockRestore();
    });
  });

  describe('remember', () => {
    test.each<[string | null, string]>([
      [null, 'baz'],
      ['bar', 'bar']
    ])('%# returns the cached item if it exists else return the value of the callback', async (cache, expected) => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyGet = jest.spyOn(driver, 'get').mockResolvedValue(cache);
      const spyPut = jest.spyOn(driver, 'put').mockImplementation((_key, value, _expires) => Promise.resolve(value));

      const callback = jest.fn(() => 'baz');

      const actual = await driver.remember('foo', callback);

      expect(actual).toBe(expected);
      expect(spyGet).toHaveBeenCalledWith('foo');

      if (cache === null) {
        expect(spyPut).toHaveBeenCalledWith('foo', 'baz', null);
        expect(callback).toHaveBeenCalled();
      } else {
        expect(spyPut).not.toHaveBeenCalled();
        expect(callback).not.toHaveBeenCalled();
      }

      spyGet.mockRestore();
      spyPut.mockRestore();
    });
  });

  describe('remove', () => {
    test('removes a key from the cache', async () => {
      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver, 'connect').mockImplementation(callback => callback());
      // @ts-ignore
      const spyDel = jest.spyOn(driver.api(), 'del').mockImplementation();

      await driver.remove('foo');

      expect(spyDel).toHaveBeenCalledWith('foo');

      spyConnect.mockRestore();
      spyDel.mockRestore();
    });
  });

  describe('connect', () => {
    test('connects to Redis if not already connected and return given callback value', async () => {      
      jest.useFakeTimers({
        advanceTimers: 0,
        legacyFakeTimers: false,
        now: new Date('2020-01-01'),
        timerLimit: 1000,
      });

      const { default: RedisDriver } = await import('./redis');
      const driver = new RedisDriver(createClient());

      // @ts-ignore
      const spyIsOpen = jest.spyOn(driver.store, 'isOpen', 'get').mockReturnValue(false);
      // A client whose `connect()` resolved is ready, and only a ready client is closed when idle (HS-23756).
      // @ts-ignore
      jest.spyOn(driver.store, 'isReady', 'get').mockImplementation(() => spyIsOpen());

      // @ts-ignore
      const spyConnect = jest.spyOn(driver.store, 'connect').mockImplementation(async () => {
        // @ts-ignore
        spyIsOpen.mockReset().mockReturnValue(true);
        // driver.store.isOpen = true;
      });
      // @ts-ignore
      const spyDisconnect = jest.spyOn(driver.store, 'disconnect').mockImplementation(async () => {
        // @ts-ignore
        spyIsOpen.mockReset().mockReturnValue(false);
      });

      const callback = jest.fn().mockResolvedValue('foo');

      // @ts-ignore
      await driver.connect(callback);

      expect(spyConnect).toHaveBeenCalled();
      // @ts-ignore
      expect(driver.store.isOpen).toBe(true);
      expect(callback).toHaveBeenCalled();

      // Fast forward time to ensure all set timeouts are executed
      jest.advanceTimersByTime(60_000); // Advance time by a minute

      expect(spyDisconnect).toHaveBeenCalled();
      // @ts-ignore
      expect(driver.store.isOpen).toBe(false);

      jest.useRealTimers();
      spyConnect.mockRestore();
      spyDisconnect.mockRestore();
    });
  });
});

/*
 * HS-20198. node-redis sets `isOpen` as soon as `connect()` starts and queues commands until
 * `isReady`, retries a refused handshake for ever and has no command timeout, so a Redis that
 * would not answer held hs-360 requests until Vercel killed them at 700 seconds.
 */
describe('RedisDriver, against a Redis that does not answer', () => {
  const never = <T>() => new Promise<T>(() => { /* never settles */ });

  /* Lets the awaits between the steps of `connect` run, which fake timers do not advance. */
  const settle = async () => {
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
  };

  const setup = async ({ isOpen, isReady }: { isOpen: boolean; isReady: boolean }) => {
    const { default: RedisDriver, COMMAND_DEADLINE_MS } = await import('./redis');
    const { default: CacheTimeoutError } = await import('../support/cache-timeout-error');
    const client = createClient();
    const driver = new RedisDriver(client);
    const state = { isOpen, isReady };

    jest.spyOn(client, 'isOpen', 'get').mockImplementation(() => state.isOpen);
    jest.spyOn(client, 'isReady', 'get').mockImplementation(() => state.isReady);
    const connect = jest.spyOn(client, 'connect');
    const exists = jest.spyOn(client, 'exists');
    jest.spyOn(client, 'quit').mockImplementation(async () => 'OK');
    // As node-redis: a closed client refuses to disconnect; an open one is torn down at once.
    const { ClientClosedError } = await import('redis');
    const disconnect = jest.spyOn(client, 'disconnect').mockImplementation(async () => {
      if (!state.isOpen) throw new ClientClosedError();
      state.isOpen = false;
      state.isReady = false;
    });

    return { client, driver, state, connect, exists, disconnect, COMMAND_DEADLINE_MS, CacheTimeoutError };
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('runs a command on a ready client without opening it again', async () => {
    const { driver, connect, exists } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(1);

    await expect(driver.has('foo')).resolves.toBe(true);
    expect(connect).not.toHaveBeenCalled();
  });

  test('waits for a client that is open but still connecting, rather than sending into its queue', async () => {
    const { client, driver, state, connect, exists } = await setup({ isOpen: true, isReady: false });
    exists.mockResolvedValue(0);

    // The driver's own `ready` listener stays; each wait must remove the one it adds.
    const listening = client.listenerCount('ready');
    const outcome = driver.has('foo');
    await settle();
    expect(exists).not.toHaveBeenCalled();

    state.isReady = true;
    client.emit('ready');

    await expect(outcome).resolves.toBe(false);
    expect(connect).not.toHaveBeenCalled();
    expect(client.listenerCount('ready')).toBe(listening);
  });

  test('gives a client that never finishes connecting up at the deadline, and stops listening for it', async () => {
    const { client, driver, exists, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: true, isReady: false });

    // The driver's own `ready` listener stays; each wait must remove the one it adds.
    const listening = client.listenerCount('ready');
    const outcome = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);

    await expect(outcome).rejects.toBeInstanceOf(CacheTimeoutError);
    expect(exists).not.toHaveBeenCalled();
    expect(client.listenerCount('ready')).toBe(listening);
  });

  test('gives a handshake that never completes up at the deadline', async () => {
    const { driver, connect, exists, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: false, isReady: false });
    connect.mockImplementation(never);

    const outcome = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);

    await expect(outcome).rejects.toBeInstanceOf(CacheTimeoutError);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(exists).not.toHaveBeenCalled();
  });

  /* A write that may have landed must not be repeated: a second INCRBY would count twice. */
  test('gives a command that never answers up at the deadline, and does not send it again', async () => {
    const { client, driver, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: true, isReady: true });
    const incrBy = jest.spyOn(client, 'incrBy').mockImplementation(never);

    const outcome = driver.increment('foo', 25);
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);

    await expect(outcome).rejects.toBeInstanceOf(CacheTimeoutError);
    expect(incrBy).toHaveBeenCalledTimes(1);
  });

  /* The fallback is the caller's own work, not a Redis command, so the deadline must not cut it short. */
  test('lets a slow fallback for a missing key take as long as it needs', async () => {
    const { driver, exists, COMMAND_DEADLINE_MS } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(0);
    const fallback = () => new Promise<string>(resolve => { setTimeout(() => resolve('computed'), COMMAND_DEADLINE_MS + 100); });

    const outcome = driver.get('foo', fallback);
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS + 100);

    await expect(outcome).resolves.toBe('computed');
  });

  /* Otherwise a command that timed out leaves an idle connection nothing ever closes. */
  test('still closes the idle client after a command that timed out', async () => {
    const { client, driver, disconnect, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: true, isReady: true });
    jest.spyOn(client, 'exists').mockImplementation(never);

    const outcome = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);
    await expect(outcome).rejects.toBeInstanceOf(CacheTimeoutError);

    jest.advanceTimersByTime(5_000);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(client.quit).not.toHaveBeenCalled();
  });

  /* An open abandoned at its deadline may still finish: the connection it leaves must still be closed. */
  test('still closes a client whose open finished after the deadline', async () => {
    const { driver, state, connect, disconnect, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: false, isReady: false });
    connect.mockImplementation(() => new Promise<void>(resolve => {
      setTimeout(() => {
        state.isOpen = true;
        state.isReady = true;
        resolve();
      }, COMMAND_DEADLINE_MS + 100);
    }));

    const outcome = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);
    await expect(outcome).rejects.toBeInstanceOf(CacheTimeoutError);

    jest.advanceTimersByTime(5_000);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  test('reports a close that fails rather than leaving its rejection unhandled', async () => {
    const { driver, exists, disconnect } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(1);
    const failure = new Error('ERR close refused');
    disconnect.mockRejectedValue(failure);
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await driver.has('foo');
    jest.advanceTimersByTime(5_000);
    await settle();

    expect(logged).toHaveBeenCalledWith('Cache could not close the client', failure);
  });

  /*
   * HS-21900 and HS-23756. The idle close is immediate, so a call after it never meets a client that is
   * closing: it opens a fresh one.
   */
  test('closes the idle client at once, and the next call opens a fresh one', async () => {
    const { client, driver, state, connect, exists, disconnect } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(1);
    connect.mockImplementation(async () => {
      state.isOpen = true;
      state.isReady = true;
    });

    await expect(driver.has('foo')).resolves.toBe(true);
    jest.advanceTimersByTime(5_000);
    expect(disconnect).toHaveBeenCalledTimes(1);

    await expect(driver.has('foo')).resolves.toBe(true);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(client.quit).not.toHaveBeenCalled();
  });

  /*
   * HS-23756. With nothing listening for `error`, node-redis ends its reconnect loop at the first error and
   * leaves the client open but never ready. The driver listens, so node-redis goes on reconnecting, and it
   * reports the first error of an outage rather than every retry.
   */
  test('listens for client errors, so node-redis goes on reconnecting, and reports each outage once', async () => {
    const { client } = await setup({ isOpen: true, isReady: false });
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => client.emit('error', new Error('Connection timeout'))).not.toThrow();
    client.emit('error', new Error('Connection timeout'));
    expect(logged).toHaveBeenCalledTimes(1);

    client.emit('ready');
    client.emit('error', new Error('Socket closed unexpectedly'));
    expect(logged).toHaveBeenCalledTimes(2);
  });

  /*
   * HS-23756. A client still connecting is left to finish: closing it mid-handshake could leave a socket
   * node-redis no longer tracks, closed but ready. The idle close waits for it to become ready.
   */
  test('leaves an idle client that is still connecting, and closes it once it is ready', async () => {
    const { driver, state, disconnect, COMMAND_DEADLINE_MS, CacheTimeoutError } = await setup({ isOpen: true, isReady: false });

    const waiting = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS);
    await expect(waiting).rejects.toBeInstanceOf(CacheTimeoutError);

    jest.advanceTimersByTime(5_000);
    expect(disconnect).not.toHaveBeenCalled();

    state.isReady = true;
    jest.advanceTimersByTime(5_000);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  /*
   * HS-23756: a QUIT that Redis never answered left node-redis marked closed but still ready, and every
   * later call failed until the process restarted. The idle close of a ready client is a disconnect.
   */
  test('closes an idle ready client with disconnect, never QUIT', async () => {
    const { client, driver, exists, disconnect } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(1);

    await driver.has('foo');
    jest.advanceTimersByTime(5_000);

    expect(client.quit).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  /* The idle timer must not keep a script, job or serverless process alive after its work is done. */
  test('arms an idle timer that does not hold the process open', async () => {
    const { driver, exists } = await setup({ isOpen: true, isReady: true });
    exists.mockResolvedValue(1);

    await driver.has('foo');

    // @ts-ignore the timer is private
    expect(driver.timer.hasRef()).toBe(false);
  });

  /* `get` runs `has` inside its own connect: two arms must leave one timer, not an orphan. */
  test('leaves a single idle timer after a nested read', async () => {
    const { client, driver } = await setup({ isOpen: true, isReady: true });
    jest.spyOn(client, 'exists').mockResolvedValue(1);
    jest.spyOn(client, 'get').mockResolvedValue(JSON.stringify('bar'));

    await expect(driver.get('foo')).resolves.toBe('bar');
    expect(jest.getTimerCount()).toBe(1);
  });

  test('takes an answer that arrives just inside the deadline', async () => {
    const { driver, exists, COMMAND_DEADLINE_MS } = await setup({ isOpen: true, isReady: true });
    exists.mockImplementation(() => new Promise(resolve => { setTimeout(() => resolve(1), COMMAND_DEADLINE_MS - 1); }));

    const outcome = driver.has('foo');
    await settle();
    jest.advanceTimersByTime(COMMAND_DEADLINE_MS - 1);

    await expect(outcome).resolves.toBe(true);
  });
});
