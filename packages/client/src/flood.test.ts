import type { CloseReason, ConnectOptions, Transport } from '@marmotter/shared';
import { defaultLoggingPolicy } from '@marmotter/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenBucket, isPriorityLine, isSendableLine } from './flood.js';
import { createSession } from './session.js';

class FakeTransport implements Transport {
  readonly sent: string[] = [];
  private lines: ((line: string) => void)[] = [];
  async connect(_options: ConnectOptions): Promise<void> {}
  send(line: string): void {
    this.sent.push(line);
  }
  onLine(callback: (line: string) => void): () => void {
    this.lines.push(callback);
    return () => {};
  }
  onClose(_callback: (reason: CloseReason) => void): () => void {
    return () => {};
  }
  disconnect(): void {}
  receive(...lines: string[]): void {
    for (const line of lines) {
      for (const callback of this.lines) {
        callback(line);
      }
    }
  }
}

const build = (floodControl?: { burst: number; intervalMs: number } | false) => {
  const transport = new FakeTransport();
  const session = createSession({
    profile: {
      id: 'n',
      name: 'Net',
      servers: [{ host: 'irc.test', port: 6697, tls: { mode: 'tls', verifyCert: true } }],
      identity: { nick: 'marmot', altNicks: [], username: 'marmot', realname: 'Marmot' },
      autojoin: [],
      connectCommands: [],
      encoding: 'utf-8',
      autoReconnect: false,
      logging: defaultLoggingPolicy,
    },
    transport,
    keepaliveIdleMs: 0,
    ...(floodControl === undefined ? {} : { floodControl }),
  });
  return { transport, session };
};

describe('the token bucket', () => {
  it('allows the burst, then one per interval', () => {
    let at = 0;
    const bucket = new TokenBucket({ burst: 2, intervalMs: 1000 }, () => at);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    expect(bucket.waitMs()).toBe(1000);
    at = 1000;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it('never banks more than the burst', () => {
    let at = 0;
    const bucket = new TokenBucket({ burst: 2, intervalMs: 1000 }, () => at);
    at = 60_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
  });
});

describe('which lines are special', () => {
  it('lets registration and keepalive past the queue', () => {
    expect(isPriorityLine('PONG :x')).toBe(true);
    expect(isPriorityLine('CAP END')).toBe(true);
    expect(isPriorityLine('QUIT')).toBe(true);
    expect(isPriorityLine('PRIVMSG #a :hi')).toBe(false);
    expect(isPriorityLine('NICKSERV identify')).toBe(false);
  });

  it('refuses a line with a line break in it', () => {
    expect(isSendableLine('JOIN #a')).toBe(true);
    expect(isSendableLine('JOIN #a\r\nQUIT')).toBe(false);
    expect(isSendableLine('JOIN #a\nQUIT')).toBe(false);
    expect(isSendableLine('NICK a\0b')).toBe(false);
  });
});

describe('sending through a session', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('paces a long paste instead of sending it all at once', () => {
    const { transport, session } = build({ burst: 3, intervalMs: 1000 });
    session.sendMessage('#a', ['1', '2', '3', '4', '5'].join('\n'));
    expect(transport.sent).toEqual(['PRIVMSG #a :1', 'PRIVMSG #a :2', 'PRIVMSG #a :3']);

    vi.advanceTimersByTime(1000);
    expect(transport.sent).toHaveLength(4);
    vi.advanceTimersByTime(1000);
    expect(transport.sent.at(-1)).toBe('PRIVMSG #a :5');
  });

  it('answers a PING at once even behind a queue', () => {
    const { transport, session } = build({ burst: 1, intervalMs: 1000 });
    session.sendMessage('#a', 'one\ntwo');
    transport.receive('PING :token');
    expect(transport.sent).toEqual(['PRIVMSG #a :one', 'PONG :token']);
  });

  it('sends everything at once when pacing is off', () => {
    const { transport, session } = build(false);
    session.sendMessage('#a', Array.from({ length: 20 }, (_, i) => String(i)).join('\n'));
    expect(transport.sent).toHaveLength(20);
  });

  it('splits on a carriage return as well as a newline', () => {
    const { transport, session } = build(false);
    session.sendMessage('#a', 'one\r\ntwo\rthree');
    expect(transport.sent).toEqual(['PRIVMSG #a :one', 'PRIVMSG #a :two', 'PRIVMSG #a :three']);
  });

  it('never sends a line that would smuggle in a second command', () => {
    const { transport, session } = build(false);
    session.join('#a\r\nQUIT');
    session.send('AWAY :back\nPART #b');
    expect(transport.sent).toEqual([]);
    expect(session.state.serverNotices).toHaveLength(2);
    expect(session.state.serverNotices[0]?.text).toContain('contained a line break');
  });

  it('stops answering a flood of CTCP requests after a few', () => {
    const { transport } = build(false);
    for (let index = 0; index < 10; index += 1) {
      transport.receive(`:bot${index}!b@h PRIVMSG #a :\u0001VERSION\u0001`);
    }
    const answers = transport.sent.filter((line) => line.startsWith('NOTICE'));
    expect(answers).toHaveLength(3);
  });
});
