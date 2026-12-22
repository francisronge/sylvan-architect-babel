import type { FinishedPicture } from '../replay/stageCamera.ts';
import { paintedShift, type CarryOptions, type PaintedNodes } from '../replay/cameraCarry.ts';

export type ViewportRect = { left: number; top: number; right: number; bottom: number };
export type ViewportSize = { width: number; height: number };

/** Quiet period after the last canvas resize before the painted tree refits. */
export const VIEWPORT_SETTLE_MS = 120;

/**
 * Coalesces canvas resizes. Until a frame is painted, every size applies at
 * once, so opening keeps its first-paint path. After that, a burst of resizes
 * applies only its last size, once, after `delay` without another change; the
 * painted tree stays in place meanwhile. A settled burst always applies, even
 * if it returned to the committed size, so the caller can refit and clear its
 * pending state.
 */
export function createViewportSettler({ apply, painted, schedule, cancel, delay = VIEWPORT_SETTLE_MS }: {
  apply: (size: ViewportSize) => void;
  painted: () => boolean;
  schedule: (callback: () => void, delay: number) => number;
  cancel: (id: number) => void;
  delay?: number;
}) {
  let committed: ViewportSize | null = null;
  let latest: ViewportSize | null = null;
  let timer: number | null = null;
  const commit = (size: ViewportSize) => { committed = size; apply(size); };
  const stop = () => { if (timer !== null) cancel(timer); timer = null; };
  return {
    get pending() { return timer !== null; },
    get committed() { return committed; },
    observe(size: ViewportSize) {
      latest = size;
      const unchanged = committed?.width === size.width && committed.height === size.height;
      if (!painted()) {
        stop();
        if (!unchanged) commit(size);
        return;
      }
      if (unchanged && timer === null) return;
      stop();
      timer = schedule(() => { timer = null; commit(latest!); }, delay);
    },
    dispose: stop
  };
}

export type { PaintedNodes };

/** Entering a new stage, a retained pose that leaves this share of the view
 * more empty on one side of the stage envelope than on the other is lopsided. */
export const CROSSING_LOPSIDED_SHARE = 0.25;

/** Playback does not zoom in merely because a later stage has more room.
 * Preserve the accepted pose until clearance needs a pan or smaller scale.
 * Entering a new stage (`crossing`), an axis that clearance has to pan is
 * centred on the envelope instead of clamped to the edge it overflowed: the
 * camera moves on that axis anyway, and the stage then keeps the pose for all
 * its micro-steps. A retained pose left lopsided on an axis it does not pan
 * (the new stage's envelope shrank or shifted away from one edge, leaving it
 * flush against the other) gives way to the stage's own fit, as direct
 * selection frames it. Within a stage the least pan remains. */
export function advanceFittedCamera(
  previous: { x: number; y: number; k: number },
  fitted: { x: number; y: number; k: number },
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  view: ViewportRect,
  { crossing = false }: { crossing?: boolean } = {}
) {
  if (previous.k > fitted.k + 1e-7) return fitted;
  const contained = containCamera(previous, bounds, view);
  if (!crossing) return contained;
  const epsilon = 1e-6, { k } = contained;
  // containCamera's position before clamping: scaled about the view centre.
  const centerX = (view.left + view.right) / 2, centerY = (view.top + view.bottom) / 2;
  const scaledX = centerX + (previous.x - centerX) * k / previous.k, scaledY = centerY + (previous.y - centerY) * k / previous.k;
  const panX = Math.abs(contained.x - scaledX) > epsilon, panY = Math.abs(contained.y - scaledY) > epsilon;
  const lopsided = (position: number, min: number, max: number, start: number, end: number) =>
    Math.abs((position + min * k - start) - (end - position - max * k)) > CROSSING_LOPSIDED_SHARE * (end - start);
  if ((!panX && lopsided(contained.x, bounds.minX, bounds.maxX, view.left, view.right))
    || (!panY && lopsided(contained.y, bounds.minY, bounds.maxY, view.top, view.bottom))) return fitted;
  if (!panX && !panY) return contained;
  return {
    x: panX ? centerX - (bounds.minX + bounds.maxX) / 2 * k : contained.x,
    y: panY ? centerY - (bounds.minY + bounds.maxY) / 2 * k : contained.y,
    k
  };
}

/** Each stage lays out its syntax in its own coordinates. Translate a pose by the
 * median coordinate shift of the syntax the crossing leaves in place
 * (carryReference in replay/cameraCarry.ts), removing the common translation
 * between the two layouts; residual layout changes still move. A moved
 * constituent, or syntax lowered under a newly inserted parent, travels on screen.
 * Where the stage plan records the syntax a movement's closing leaves in place
 * (`carry.held`), the pose holds that syntax still, and a tie between two
 * blocks follows the wider unmoved syntax (paintedShift), unless, given the
 * `view`, either would first paint any shared syntax that stood within it
 * farther beyond it than the ordinary carry. */
export function carryCamera(pose: { x: number; y: number; k: number }, before: PaintedNodes, after: PaintedNodes, carry: CarryOptions = {},
  view?: ViewportRect) {
  const carried = (options: CarryOptions) => {
    const shift = paintedShift(before, after, { ...options, rises: true });
    return !shift.x && !shift.y ? pose : { x: pose.x - shift.x * pose.k, y: pose.y - shift.y * pose.k, k: pose.k };
  };
  const held = carried(carry);
  if (!view) return held;
  // Holding the plan's held syntax still, or one block of a tie, may leave
  // shared syntax farther beyond the view than the ordinary carry would: then
  // the ordinary carry stands, so a crossing never paints any syntax that stood
  // in view farther off than the ordinary carry would.
  const ordinary = carried({ closing: carry.closing, tie: false });
  if (ordinary.x === held.x && ordinary.y === held.y) return held;
  const outside = (x: number, y: number) => Math.max(view.left - x, x - view.right, view.top - y, y - view.bottom, 0);
  const beyond = (first: { x: number; y: number; k: number }, point: { x: number; y: number }) =>
    outside(first.x + point.x * first.k, first.y + point.y * first.k);
  for (const [id, point] of after) {
    const prior = before.get(id);
    if (prior && !outside(pose.x + prior.x * pose.k, pose.y + prior.y * pose.k) && beyond(held, point) > beyond(ordinary, point) + 1e-6)
      return ordinary;
  }
  return held;
}

/** Retain an accepted fit; correct overflow with the least translation and scale reduction. */
export function containCamera(
  preferred: { x: number; y: number; k: number },
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  view: ViewportRect
) {
  const epsilon = 1e-7;
  if (preferred.x + bounds.minX * preferred.k >= view.left - epsilon
    && preferred.x + bounds.maxX * preferred.k <= view.right + epsilon
    && preferred.y + bounds.minY * preferred.k >= view.top - epsilon
    && preferred.y + bounds.maxY * preferred.k <= view.bottom + epsilon) return preferred;
  const k = Math.min(preferred.k,
    Math.max(1, view.right - view.left) / Math.max(1, bounds.maxX - bounds.minX),
    Math.max(1, view.bottom - view.top) / Math.max(1, bounds.maxY - bounds.minY));
  // Keep the current viewport centre when scale has to change, then clamp only overflowing axes.
  const centerX = (view.left + view.right) / 2;
  const centerY = (view.top + view.bottom) / 2;
  const x = centerX + (preferred.x - centerX) * k / preferred.k;
  const y = centerY + (preferred.y - centerY) * k / preferred.k;
  return {
    x: Math.max(view.left - bounds.minX * k, Math.min(view.right - bounds.maxX * k, x)),
    y: Math.max(view.top - bounds.minY * k, Math.min(view.bottom - bounds.maxY * k, y)),
    k
  };
}

/** The least space kept between the tree and the canvas edge, header or panel. */
const CANVAS_INSET = 16;

/** Canvas-local space left by the measured header, Replay panel and app controls. */
export function availableTreeViewport(
  width: number,
  height: number,
  obstacles: { headerBottom?: number; panelTop?: number; right?: number; bottom?: number } = {}
): ViewportRect {
  const inset = CANVAS_INSET;
  return {
    left: inset,
    top: Math.min(height - inset, Math.max(inset, (obstacles.headerBottom ?? 0) + inset)),
    right: Math.max(inset, width - Math.max(inset, obstacles.right ?? 0)),
    bottom: Math.max(inset, Math.min(height - Math.max(inset, obstacles.bottom ?? 0), (obstacles.panelTop ?? height) - inset))
  };
}

/** The least enlargement worth leaving the space above the Replay panel for, and the
 * scale (words about 20 px tall) past which a small tree gains nothing by growing. */
const BESIDE_PANEL_GAIN = 1.1;
const BESIDE_PANEL_SCALE = 0.36;

/**
 * The Replay panel stands in the canvas's lower left, and a right-branching tree
 * leaves its own lower left empty. When Replay ends, fit such a tree around the
 * panel, using the corner beside it, if that draws it at least
 * `BESIDE_PANEL_GAIN` larger than its ordinary pose in the space above the
 * panel (`above`), and no larger than `BESIDE_PANEL_SCALE`. Null keeps the
 * ordinary fit: on a phone, where the panel spans the canvas, and for a tree
 * with low material on its left.
 *
 * `box` is the painted picture. `corners` holds the lower-left corner of every
 * mark in it, which alone decides whether the mark meets the panel.
 */
export function besidePanelFit(above: ViewportRect, height: number, controls: { bottom: number; panelRight?: number },
  { box, corners }: FinishedPicture, ordinary: { x: number; y: number; k: number }) {
  const view = { ...above, bottom: height - Math.max(CANVAS_INSET, controls.bottom) };
  /** The part of the view the panel takes: everything below its top and left of its right edge. */
  const panel = { top: above.bottom, right: (controls.panelRight ?? Infinity) + CANVAS_INSET };
  if (panel.right >= view.right || view.bottom <= above.bottom) return null;
  const width = Math.max(1, box.maxX - box.minX), depth = Math.max(1, box.maxY - box.minY);
  const clear = ({ x, y, k }: { x: number; y: number; k: number }) =>
    corners.every(point => y + point.y * k <= panel.top || x + point.x * k >= panel.right);
  // The tree clears the panel at some size only if it does at the top right.
  const topRight = (k: number) => ({ x: view.right - box.maxX * k, y: view.top - box.minY * k, k });
  // An ordinary fit that leaves a curve behind the panel needs no gain to be left.
  let low = ordinary.k * (clear(ordinary) ? BESIDE_PANEL_GAIN : 1);
  let high = Math.min(BESIDE_PANEL_SCALE, (view.right - view.left) / width, (view.bottom - view.top) / depth);
  if (low > high || !clear(topRight(low))) return null;
  if (clear(topRight(high))) low = high;
  else for (let round = 0; round < 24; round++) {
    const middle = (low + high) / 2;
    if (clear(topRight(middle))) low = middle; else high = middle;
  }
  // Settle towards the middle of the view as far as the panel allows, first left, then down.
  const start = topRight(low);
  const leftmost = Math.max(view.left - box.minX * low, ...corners
    .filter(point => start.y + point.y * low > panel.top).map(point => panel.right - point.x * low));
  const x = Math.min(start.x, Math.max(leftmost, (view.left + view.right - (box.minX + box.maxX) * low) / 2));
  const lowest = Math.min(view.bottom - box.maxY * low, ...corners
    .filter(point => x + point.x * low < panel.right).map(point => panel.top - point.y * low));
  const y = Math.max(start.y, Math.min(lowest, (view.top + view.bottom - (box.minY + box.maxY) * low) / 2));
  return { view, panel, pose: { x, y, k: low } };
}

/** Local Dislocation's before/after panel (realizationDrawing.ts): a fixed
 * screen size, kept this far from the tree. */
export const LOCAL_DISLOCATION_PANEL = { width: 290, height: 66, gap: 14 } as const;

/**
 * The view a stage with a detached panel fits its tree into. The panel never
 * shrinks and never covers the tree, so it needs a clear place beside, above or
 * below the tree inside `view`, the space between the Replay header and
 * controls. When the ordinary fit (`tree`, its screen box) leaves none, the
 * tree fits above a band the panel takes, provided it keeps at least that much
 * height; a smaller view has no room for both, and the panel stays inside it.
 */
export function detachedPanelFitViewport(view: ViewportRect, tree: ViewportRect,
  panel: { width: number; height: number; gap: number }): ViewportRect {
  const across = panel.width + panel.gap, down = panel.height + panel.gap;
  const clear = tree.left - view.left >= across || view.right - tree.right >= across
    || tree.top - view.top >= down || view.bottom - tree.bottom >= down;
  return clear || view.bottom - view.top < 2 * down ? view : { ...view, bottom: view.bottom - down };
}

/** Keep the existing two-column plate beside the tree, or fit both vertically on narrow canvases. */
export function linearizationViewport(view: ViewportRect, plateHeight: number) {
  const width = Math.max(1, view.right - view.left);
  const height = Math.max(1, view.bottom - view.top);
  const stacked = width < 350 + 260 + 24;
  const scale = Math.min(1, width / 350, stacked ? height / (plateHeight * 2) : height / plateHeight);
  return {
    scale,
    left: stacked ? view.left + (width - 350 * scale) / 2 : view.right - 350 * scale,
    top: view.top,
    treeTop: stacked ? view.top + plateHeight * scale + 24 : view.top,
    treeRight: stacked ? view.right : view.right - 350 * scale - 24
  };
}
