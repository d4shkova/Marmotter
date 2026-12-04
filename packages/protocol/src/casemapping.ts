/**
 * Casemapping.
 *
 * Nick and channel comparison is case-insensitive, but *which* characters count
 * as equivalent is decided by the network via the `CASEMAPPING` token in
 * ISUPPORT. Under `rfc1459`, `[`, `]`, `\` and `~` are the uppercase forms of
 * `{`, `}`, `|` and `^`, because those pairs were considered case variants in
 * Scandinavian character sets.
 *
 * Getting this wrong means treating `nick[]` and `nick{}` as two people on some
 * networks and one on others, so every comparison and every map key in Marmotter
 * goes through this module. `toLowerCase()` is never correct here: it would also
 * fold non-ASCII characters the server does not fold.
 */

export type CaseMapping = 'ascii' | 'rfc1459' | 'rfc1459-strict';

export const DEFAULT_CASEMAPPING: CaseMapping = 'rfc1459';

const KNOWN: readonly CaseMapping[] = ['ascii', 'rfc1459', 'rfc1459-strict'];

/**
 * Interprets a `CASEMAPPING` token value.
 *
 * An unrecognised value falls back to `rfc1459`, which is what the token
 * defaults to when a server omits it entirely.
 */
export function parseCaseMapping(value: string): CaseMapping {
  const lowered = foldAscii(value);
  return KNOWN.includes(lowered as CaseMapping) ? (lowered as CaseMapping) : DEFAULT_CASEMAPPING;
}

/**
 * The characters each mapping folds. Each folds to the character 0x20 above
 * it: `A`→`a`, and under `rfc1459` `[`→`{`, `\`→`|`, `]`→`}`, `^`→`~`.
 */
const FOLDED: Readonly<Record<CaseMapping, RegExp>> = {
  ascii: /[A-Z]/g,
  rfc1459: /[A-Z[\\\]^]/g,
  'rfc1459-strict': /[A-Z[\\\]]/g,
};

const lower = (char: string): string => String.fromCharCode(char.charCodeAt(0) + 0x20);

/** Folds ASCII `A`–`Z` only. */
function foldAscii(value: string): string {
  return value.replace(FOLDED.ascii, lower);
}

/**
 * Folds a nick or channel name to its canonical comparison form.
 *
 * The result is only meaningful as a map key or for equality against another
 * folded string. It is never displayed: the user sees the name as the server
 * sent it.
 *
 * Runs on every channel and member lookup, so it is a single regular
 * expression pass, which hands back the very same string when nothing in it
 * needs folding — the common case, since most names are already lowercase.
 */
export function fold(value: string, mapping: CaseMapping): string {
  return value.replace(FOLDED[mapping], lower);
}

/** Whether two names refer to the same target under the given mapping. */
export function sameTarget(a: string, b: string, mapping: CaseMapping): boolean {
  return fold(a, mapping) === fold(b, mapping);
}

/**
 * A Map keyed by folded target name, preserving the display form of each key.
 *
 * Channel and member collections use this so lookups are correct under the
 * network's casemapping while the original spelling survives for the interface.
 */
export class TargetMap<V> {
  private readonly entries = new Map<string, { display: string; value: V }>();

  constructor(private readonly mapping: CaseMapping) {}

  get size(): number {
    return this.entries.size;
  }

  set(name: string, value: V): this {
    this.entries.set(fold(name, this.mapping), { display: name, value });
    return this;
  }

  get(name: string): V | undefined {
    return this.entries.get(fold(name, this.mapping))?.value;
  }

  has(name: string): boolean {
    return this.entries.has(fold(name, this.mapping));
  }

  delete(name: string): boolean {
    return this.entries.delete(fold(name, this.mapping));
  }

  clear(): void {
    this.entries.clear();
  }

  /** The name as it was last written, not the folded key. */
  displayName(name: string): string | undefined {
    return this.entries.get(fold(name, this.mapping))?.display;
  }

  *[Symbol.iterator](): IterableIterator<[string, V]> {
    for (const { display, value } of this.entries.values()) {
      yield [display, value];
    }
  }

  values(): IterableIterator<V> {
    const iterator = this.entries.values();
    return (function* () {
      for (const entry of iterator) {
        yield entry.value;
      }
    })();
  }

  keys(): IterableIterator<string> {
    const iterator = this.entries.values();
    return (function* () {
      for (const entry of iterator) {
        yield entry.display;
      }
    })();
  }
}
