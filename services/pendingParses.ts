import { PARSE_TICKET_KEPT_MS, type PendingParse } from './parseService.ts';

/**
 * Running parses, remembered until their trees are saved. They outlive the
 * tab: a reader who closes it, or whose phone throws it away, finds the tree
 * on the next visit. Each parse has its own key, and the tab waiting for it
 * holds a lock of the same name, so two tabs never collect the same tree. The
 * browser frees the lock when that tab goes.
 */
const PREFIX = 'babel.pendingParse.';

type Locks = Pick<LockManager, 'request'>;
const browserStorage = () => { try { return window.localStorage; } catch { return null; } };
const browserLocks = (): Locks | undefined => typeof navigator === 'undefined' ? undefined : navigator.locks;

// A ticket ends in its signature, which is unlike any other's.
const keyOf = (pending: PendingParse) => PREFIX + pending.ticket.slice(-43);

const readPending = (text: string | null): PendingParse | null => {
  try {
    const value = JSON.parse(text ?? 'null');
    if (value && typeof value.ticket === 'string' && typeof value.sentence === 'string' && value.sentence.trim()
      && Number.isFinite(value.startedAt) && Date.now() - value.startedAt < PARSE_TICKET_KEPT_MS) return value;
  } catch { /* unreadable: nothing to resume */ }
  return null;
};

export interface HeldParse {
  pending: PendingParse;
  /** Forget the parse: its tree is saved, or it failed. */
  forget: () => void;
  /** Stop waiting but leave the parse for another tab or visit. */
  release: () => void;
}

/** Holds a key's lock until `forget`; null when another tab already waits for it. */
const hold = (pending: PendingParse, storage: Storage | null, locks: Locks | undefined): Promise<HeldParse | null> => {
  const key = keyOf(pending);
  const drop = () => { try { storage?.removeItem(key); } catch { /* storage blocked: nothing was kept */ } };
  if (!locks) return Promise.resolve({ pending, forget: drop, release: () => {} });
  return new Promise(resolve => {
    locks.request(key, { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return undefined; }
      return new Promise<void>(release => resolve({ pending, forget: () => { drop(); release(); }, release }));
    }).catch(() => resolve({ pending, forget: drop, release: () => {} }));
  });
};

/** Remembers a parse this tab has just started. */
export const rememberParse = async (
  pending: PendingParse, storage = browserStorage(), locks = browserLocks()
): Promise<HeldParse> => {
  const held = await hold(pending, storage, locks);
  try { storage?.setItem(keyOf(pending), JSON.stringify(pending)); } catch { /* storage full or blocked: no resume */ }
  return held ?? { pending, forget: () => {}, release: () => {} };
};

/** The oldest remembered parse that no other tab is waiting for. */
export const claimParse = async (
  storage = browserStorage(), locks = browserLocks()
): Promise<HeldParse | null> => {
  const waiting: PendingParse[] = [];
  try {
    if (!storage) return null;
    for (const key of Object.keys(storage).filter(name => name.startsWith(PREFIX))) {
      const pending = readPending(storage.getItem(key));
      if (pending && keyOf(pending) === key) waiting.push(pending);
      else storage.removeItem(key);
    }
  } catch { return null; }
  for (const pending of waiting.sort((a, b) => a.startedAt - b.startedAt)) {
    const held = await hold(pending, storage, locks);
    if (held) return held;
  }
  return null;
};
