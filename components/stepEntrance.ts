import type { PlaybackStep } from '../replay/types.ts';

const FADE_MS = 340;
const SWEEP_DELAY_MS = 90;
const SWEEP_MS = 520;

/** What the last painted step showed, and when the current one began. */
export interface StepEntrance {
  steps: PlaybackStep[];
  stepIndex: number;
  startedAt: number;
  /** The ink of the step before this one, by mark; null when this step was not reached by one Next. */
  before: Map<string, number> | null;
  shown: Map<string, number>;
}
type Ref = { current: StepEntrance | null };

/** Every step repaints the whole picture, so a mark is recognised by what it
 * stands for: a node, a branch, or any one of the claims a relation mark serves,
 * since a later claim can join a mark that is already there. */
function marks(root: SVGGElement) {
  const found: Array<{ keys: string[]; element: SVGElement }> = [];
  const taken = new Map<string, number>();
  const add = (names: string | string[], element: SVGElement) => found.push({ element, keys: [names].flat().map(name => {
    const count = (taken.get(name) ?? 0) + 1;
    taken.set(name, count);
    return `${name}#${count}`;
  }) });
  root.querySelectorAll<SVGElement>('.node-group').forEach(node => add(`node ${node.dataset.nodeGroupId}`, node));
  root.querySelectorAll<SVGElement>('path.branch').forEach(branch =>
    add(`branch ${branch.dataset.sourceNodeId} ${branch.dataset.targetNodeId}`, branch));
  root.querySelectorAll<SVGElement>('.vr-item:not(.vr-relation-hit-target)').forEach(item => {
    if (item.parentElement?.closest('.vr-item')) return;
    const kind = [...item.classList].filter(name => !name.startsWith('vr-relation-')).join('.');
    const claims = (item.dataset.vrOwnerRefs ?? '').split(' ').map(claim => `relation ${claim} ${kind}`);
    // Its own place first; an index can also pass from one word to another.
    add([...claims.map(claim => `${claim} ${item.parentElement?.getAttribute('class') ?? ''}`), ...claims], item);
  });
  return found;
}

/** Begin a step, or continue it when fonts or the viewport repaint it. */
export function beginStep(ref: Ref, steps: PlaybackStep[], stepIndex: number, now: number) {
  const last = ref.current;
  if (last?.steps === steps && last.stepIndex === stepIndex) return;
  ref.current = { steps, stepIndex, startedAt: now, shown: new Map(),
    before: last?.steps === steps && stepIndex === last.stepIndex + 1 ? last.shown : null };
}

/**
 * After Next, marks that were not on screen fade in, and marks that grew
 * quieter or stronger ease to their new ink. A new movement path is drawn from
 * its source. Only opacity and a passing mask change: positions, widths and
 * the final paint are those of the step itself. Returns the cleanup.
 */
export function enterStep(root: SVGGElement, ref: Ref, { now, reducedMotion, idPrefix }:
  { now: number; reducedMotion: boolean; idPrefix: string }) {
  const entrance = ref.current;
  if (!entrance) return () => {};
  const elapsed = now - entrance.startedAt;
  const cleanups: Array<() => void> = [];
  const moving = !reducedMotion && entrance.before && elapsed < SWEEP_DELAY_MS + SWEEP_MS ? entrance.before : null;
  // Read every ink before the first animation changes one.
  const inks = marks(root).map(mark => ({ ...mark, ink: Number(getComputedStyle(mark.element).opacity) }));
  entrance.shown = new Map(inks.flatMap(({ keys, ink }) => keys.map(key => [key, ink] as const)));
  if (!moving) return () => {};
  for (const { keys, element, ink } of inks) {
    const from = moving.get(keys.find(key => moving.has(key)) ?? '') ?? 0;
    if (ink < 0.02 || Math.abs(from - ink) < 0.02) continue;
    const path = from === 0 ? element.querySelector<SVGPathElement>('.babel-trajectory-path') : null;
    if (path) {
      const stop = sweep(element, path, { delay: SWEEP_DELAY_MS - elapsed, duration: SWEEP_MS }, `${idPrefix}-${cleanups.length}`);
      if (stop) { cleanups.push(stop); continue; }
    }
    if (elapsed >= FADE_MS) continue;
    // Relation ink is set by an important rule, which only its own variable can move.
    const animation = element.animate([{ opacity: from, '--babel-entering': from / ink }, { opacity: ink, '--babel-entering': 1 }],
      { duration: FADE_MS, delay: -elapsed, easing: 'ease-out' });
    cleanups.push(() => animation.cancel());
  }
  return () => cleanups.forEach(cleanup => cleanup());
}

function sweep(group: SVGElement, path: SVGPathElement, timing: { delay: number; duration: number }, id: string) {
  const length = path.getTotalLength();
  if (group.hasAttribute('mask') || !Number.isFinite(length) || length <= 0) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const box = path.getBBox(), width = 44;
  const mask = document.createElementNS(ns, 'mask'), brush = document.createElementNS(ns, 'path');
  mask.id = id;
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  mask.setAttribute('x', String(box.x - width));
  mask.setAttribute('y', String(box.y - width));
  mask.setAttribute('width', String(box.width + width * 2));
  mask.setAttribute('height', String(box.height + width * 2));
  mask.style.maskType = 'alpha';
  brush.setAttribute('d', path.getAttribute('d') || '');
  brush.style.cssText = `fill:none;stroke:white;stroke-width:${width};stroke-dasharray:${length} ${length * 2}`;
  mask.append(brush);
  group.parentElement!.append(mask);
  group.setAttribute('mask', `url(#${id})`);
  const animation = brush.animate([{ strokeDashoffset: String(length) }, { strokeDashoffset: '0' }],
    { ...timing, fill: 'both', easing: 'cubic-bezier(.45,.05,.35,1)' });
  const restore = () => { group.removeAttribute('mask'); mask.remove(); };
  animation.onfinish = restore;
  return () => { animation.cancel(); restore(); };
}
