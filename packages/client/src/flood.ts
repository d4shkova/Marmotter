/**
 * Outgoing flood control.
 *
 * Every ircd disconnects a client that sends too much too fast — "Excess
 * Flood" — and the two ordinary ways to get there are innocent: pasting a long
 * block of text, and answering every one of a burst of CTCP requests somebody
 * aimed at a channel to knock its members off. A token bucket is what irssi and
 * HexChat use: a short burst goes out at once, and after that lines leave at a
 * steady rate instead of all together.
 */

export interface FloodControl {
  /** Lines that may go out back to back before pacing starts. */
  readonly burst: number;
  /** How long each further line waits for its turn, in milliseconds. */
  readonly intervalMs: number;
}

/**
 * Conservative enough for InspIRCd's default penalty threshold and solanum's
 * defaults, and fast enough that a short paste does not feel throttled.
 */
export const DEFAULT_FLOOD_CONTROL: FloodControl = { burst: 8, intervalMs: 1000 };

/** CTCP answers: a few, then nothing until the burst has passed. */
export const CTCP_REPLY_CONTROL: FloodControl = { burst: 3, intervalMs: 5000 };

/** A token bucket over an injected clock, so it can be tested without timers. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly control: FloodControl,
    private readonly clock: () => number,
  ) {
    this.tokens = control.burst;
    this.last = clock();
  }

  private refill(): void {
    const at = this.clock();
    const elapsed = Math.max(0, at - this.last);
    this.last = at;
    this.tokens = Math.min(this.control.burst, this.tokens + elapsed / this.control.intervalMs);
  }

  /** Takes one token if there is one. */
  take(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  /** How long until the next token, in milliseconds. */
  waitMs(): number {
    this.refill();
    return this.tokens >= 1 ? 0 : Math.ceil((1 - this.tokens) * this.control.intervalMs);
  }
}

/**
 * Lines that are never held back.
 *
 * Registration and keepalive cannot wait behind a paste — a `PONG` that waits
 * is a connection the server drops — and `QUIT` is somebody leaving.
 */
const PRIORITY = /^(?:PONG|PING|CAP|AUTHENTICATE|PASS|NICK|USER|QUIT)(?: |$)/i;

export function isPriorityLine(line: string): boolean {
  return PRIORITY.test(line);
}

/** CR, LF and NUL end or corrupt a line on the wire. */
const FORBIDDEN = /[\r\n\0]/;

/**
 * Whether a line can be sent as it is.
 *
 * A line with a line break in it is two commands to the server, and the second
 * is whatever followed the break — a channel name taken from a pasted link, a
 * key, an away message. Such a line is refused rather than sent.
 */
export function isSendableLine(line: string): boolean {
  return !FORBIDDEN.test(line);
}
