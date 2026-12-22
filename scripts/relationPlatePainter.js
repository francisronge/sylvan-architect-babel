// The browser half of buildRelationPlates.mjs: draws one small tree with
// Replay's renderer, then resets it as a miniature. Every mark keeps the shape
// and place Replay gave it; lettering and line weights are set for the size it
// is read at, as an engraver would for a small plate.
import '/styles.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import Tree from '/components/TreeVisualizer.tsx';
import { scene } from '/components/annotations/scene.ts';
import { composeRelation, recipes } from '/services/annotationRelations.ts';

const WIDTH = 158, HEIGHT = 118;
const LABEL = 10.5, ROW = 8;
const holder = document.getElementById('root');
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const round = value => Math.round(value * 10) / 10;
const escape = text => text.replace(/[&<>]/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[sign]);

async function draw({ relation, at, rows, tree, sentence }) {
  const recipe = recipes.find(entry => entry.relation === relation);
  const claim = composeRelation(recipe, at, rows.map(([key, value]) => ({ key, value })));
  const stage = { statement: 'Plate', stageRecord: 'Plate', relations: [claim], workspaceForest: [tree] };
  const view = scene({ derivationStages: [stage], finalForest: [tree], tree,
    annotation: { sentence, notes: [], placements: [], past: [], future: [] } }, Number.MAX_SAFE_INTEGER);
  const mount = document.createElement('div');
  mount.style.cssText = 'width:100%;height:100%';
  holder.replaceChildren(mount);
  const root = createRoot(mount);
  root.render(createElement(Tree, { animated: true, autoPlay: false, initialReplayStep: view.start, preparedReplay: view.replay,
    data: view.data, sentence, inputTokens: view.inputTokens, derivationStages: view.stages }));
  const last = String(view.replay.playbackSteps.length - 1);
  for (;;) {
    await frame();
    const svg = mount.querySelector('svg[data-babel-tree][data-babel-rendered-step]');
    if (svg?.dataset.babelRenderedStep !== last || svg.dataset.babelCameraSettledStep !== last) continue;
    svg.getAnimations({ subtree: true }).forEach(animation => { try { animation.finish(); } catch { animation.cancel(); } });
    await frame(); await frame();
    return { svg, root };
  }
}

/** Where an element's own coordinates fall in the drawing. */
function placed(element, group) {
  const matrix = group.getCTM().inverse().multiply(element.getCTM());
  return (x, y) => ({ x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f });
}
const numbers = text => (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

function paintOf(element) {
  const style = getComputedStyle(element);
  let opacity = 1;
  for (let node = element; node.tagName !== 'svg'; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
  return { style, opacity, ink: opacity < .99 ? ` opacity="${Math.round(opacity * 100) / 100}"` : '' };
}

window.paint = async plate => {
  const { svg, root } = await draw(plate);
  // One size for every plate, so their lettering matches across the shelf: a
  // drawing too wide or too tall for it is set closer, never smaller.
  let across = 1, down = 1, plateSvg, bounds, drawing;
  for (let pass = 0; pass < 6; pass++) {
    drawing = reduce(svg, across, down);
    plateSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    plateSvg.classList.add('ann-plate');
    plateSvg.innerHTML = drawing;
    document.body.append(plateSvg);
    await document.fonts.ready;
    bounds = plateSvg.getBBox();
    plateSvg.remove();
    if (bounds.width <= WIDTH && bounds.height <= HEIGHT) break;
    across *= Math.min(1, (WIDTH - 1) / bounds.width) ** 1.5;
    down *= Math.min(1, (HEIGHT - 1) / bounds.height) ** 1.5;
  }
  root.unmount();
  const w = Math.max(WIDTH, bounds.width), h = Math.max(HEIGHT, bounds.height);
  return [[bounds.x - (w - bounds.width) / 2, bounds.y - (h - bounds.height) / 2, w, h].map(round).join(' '), drawing];
};
window.ready = true;

function reduce(svg, across, down) {
  const group = svg.querySelector(':scope > g');
  const labels = [...group.querySelectorAll('.node-group')].map(node => placed(node, group)(0, 0));
  const left = Math.min(...labels.map(p => p.x)), right = Math.max(...labels.map(p => p.x));
  const depth = Math.max(...labels.map(p => p.y)) + 115;
  const sx = Math.min(.15, (WIDTH - 30) / (right - left || 1)) * across, sy = Math.min(.14, (HEIGHT - 14) / depth) * down;
  // What Replay draws over the root clears the root's larger lettering.
  const at = ({ x, y }) => ({ x: (x - (left + right) / 2) * sx, y: y * sy - (y < -30 ? 11 : 0) });
  const back = [], structure = [], marks = [], words = [], signs = [], loose = [];
  const xy = p => `${round(p.x)} ${round(p.y)}`;

  for (const element of group.querySelectorAll('path,line,ellipse,circle,text')) {
    if (element.closest('defs,mask,marker,[class*=plaque],.babel-theta-grid-plate,.vr-relation-hit-target')) continue;
    if (/shadow/.test(element.getAttribute('class') ?? '')) continue;
    const { style, opacity, ink } = paintOf(element);
    if (style.visibility === 'hidden' || style.display === 'none' || opacity < .05) continue;
    const spot = placed(element, group);
    const move = (x, y) => at(spot(x, y));

    if (element.tagName === 'text') {
      const own = [...element.childNodes].filter(node => !node.classList?.contains('babel-relation-index') && !/\d|^[a-z]$/.test(node.nodeName === 'tspan' && node.getAttribute('dy') ? node.textContent : ''))
        .map(node => node.textContent).join('');
      const index = element.textContent.slice(own.length);
      const terminal = element.classList.contains('terminal-label'), category = element.classList.contains('category-label');
      const lead = element.querySelector('tspan[x]');
      const x = Number(element.getAttribute('x') ?? lead?.getAttribute('x') ?? 0), y = Number(element.getAttribute('y') ?? 0);
      const p = terminal ? move(x, 122) : move(x, y);
      if (!terminal && !category) {
        const mark = element.querySelector('tspan') ?? element, fill = getComputedStyle(mark).fill;
        // An index stands at its label's shoulder; a verdict stands before its phrase.
        if (element.classList.contains('babel-relation-index')) loose.push({ p, fill, ink, text: element.textContent });
        else words.push({ svg: `<text class="v" x="${round(p.x)}" y="${round(p.y + 5)}" fill="${fill}"${ink}>${escape(element.textContent)}</text>` });
        continue;
      }
      const kind = terminal ? 'w' : category ? 'c' : 'i';
      const sub = index ? `<tspan class="i" dx="1" dy="${terminal || category ? 2.5 : 0}">${escape(index)}</tspan>` : '';
      words.push({ kind, p, own, svg: `<text class="${kind}" x="${round(p.x)}" y="${round(p.y)}" fill="${style.fill}"${ink}>${escape(own)}${sub}</text>` });
      continue;
    }
    if (element.tagName === 'ellipse') {
      const n = name => Number(element.getAttribute(name));
      const c = move(n('cx'), n('cy'));
      back.push(`<ellipse cx="${round(c.x)}" cy="${round(c.y)}" rx="${round(n('rx') * sx)}" ry="${round(n('ry') * sy)}" fill="${style.fill}" fill-opacity="${style.fillOpacity}" stroke="${style.stroke}" stroke-width="1"${ink}/>`);
      continue;
    }
    if (element.tagName === 'circle') {
      const c = move(Number(element.getAttribute('cx')), Number(element.getAttribute('cy')));
      marks.push(`<circle cx="${round(c.x)}" cy="${round(c.y)}" r="2" fill="${style.fill}"${ink}/>`);
      continue;
    }
    const branch = element.classList.contains('branch') || element.parentElement.classList.contains('node-group');
    const box = element.getBBox();
    let d;
    const sign = !branch && Math.max(box.width, box.height) < 60;
    if (sign) {
      // A cross or an arrowhead is a sign, not a distance: it keeps its shape.
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const c = move(centre.x, centre.y), k = 7 / Math.max(box.width, box.height);
      const about = (x, y) => xy({ x: c.x + (x - centre.x) * k, y: c.y + (y - centre.y) * k });
      const n = name => Number(element.getAttribute(name));
      d = element.tagName === 'line' ? `M${about(n('x1'), n('y1'))}L${about(n('x2'), n('y2'))}`
        : element.getAttribute('d').replace(/(-?[\d.]+)[ ,]+(-?[\d.]+)/g, (_, x, y) => about(Number(x), Number(y)));
    } else if (element.tagName === 'line') {
      const n = name => Number(element.getAttribute(name));
      d = `M${xy(move(n('x1'), n('y1')))}L${xy(move(n('x2'), n('y2')))}`;
    } else {
      d = element.getAttribute('d').replace(/(-?[\d.]+)[ ,]+(-?[\d.]+)/g, (_, x, y) => xy(move(Number(x), Number(y))));
      // A sampled curve carries far more points than a miniature can show.
      if ((d.match(/L/g) ?? []).length > 12) { let i = 0; const end = d.lastIndexOf('L'); d = d.replace(/ ?L[^L]*/g, (part, offset) => offset >= end - 1 || i++ % 4 === 3 ? part : ''); }
    }
    d = d.replace(/\s*([MCQLZz])\s*/g, '$1').replace(/,\s*/g, ' ');
    if (branch) { structure.push(`<path d="${d}"${element.tagName === 'line' ? ' stroke-dasharray="1.5 2"' : ''}${opacity < .55 ? ` opacity="${round(opacity / .6)}"` : ''}/>`); continue; }
    const dash = style.strokeDasharray !== 'none' ? ' stroke-dasharray="3.2 2.6"' : '';
    (sign ? signs : marks).push(`<path d="${d}" stroke="${style.stroke}"${dash}${ink}/>`);
    const points = numbers(d), ends = [];
    for (let i = 0; i < points.length; i += 2) ends.push({ x: points[i], y: points[i + 1] });
    for (const [name, line] of [['marker-end', ends.toReversed()], ['marker-start', ends]]) {
      const marker = element.getAttribute(name)?.match(/#([^)]+)/)?.[1];
      if (!marker) continue;
      const tip = line[0], from = line.find(p => Math.hypot(tip.x - p.x, tip.y - p.y) >= 1);
      const turn = Math.round(Math.atan2(tip.y - from.y, tip.x - from.x) * 180 / Math.PI);
      const solid = /z\s*$/i.test(svg.querySelector('#' + CSS.escape(marker) + ' path').getAttribute('d'));
      marks.push(`<path transform="translate(${xy(tip)})rotate(${turn})" d="${solid ? 'M1.5 0L-5.5 -3.2V3.2Z' : 'M-4.5 -3.2L.5 0L-4.5 3.2'}" ${solid ? `fill="${style.stroke}" stroke="none"` : `stroke="${style.stroke}"`}/>`);
    }
  }

  const pen = document.createElement('canvas').getContext('2d');
  pen.font = `700 ${LABEL}px Quicksand, sans-serif`;
  for (const { p, fill, ink, text } of loose) {
    const near = words.filter(word => word.kind === 'c').sort((a, b) => Math.hypot(a.p.x - p.x, a.p.y - p.y) - Math.hypot(b.p.x - p.x, b.p.y - p.y))[0];
    words.push({ svg: `<text class="i" x="${round(near.p.x + pen.measureText(near.own).width / 2 + 1)}" y="${round(near.p.y + 2.5)}" fill="${fill}"${ink}>${escape(text)}</text>` });
  }

  // A plaque keeps its rows at a size that can be read. It stands where Replay
  // set it and grows away from the tree.
  pen.font = `700 ${ROW}px "JetBrains Mono", monospace`;
  for (const plaque of group.querySelectorAll('.babel-feature-plaque,[class*=state-plaque],.babel-theta-grid-plate')) {
    const shell = plaque.querySelector('rect'), box = shell.getBBox(), spot = placed(shell, group);
    const theta = plaque.classList.contains('babel-theta-grid-plate');
    const text = name => plaque.querySelector(name)?.textContent ?? '';
    const rows = theta ? [text('.babel-theta-grid-role')] : [...plaque.querySelectorAll('.babel-feature-text,.babel-dependent-case-state')].map(row => row.textContent);
    const height = rows.length * 11 + (theta ? 10 : 0) + 6;
    const width = Math.max(...rows.map(row => pen.measureText(row).width)) + 12;
    const a = at(spot(box.x, box.y)), b = at(spot(box.x + box.width, box.y + box.height));
    const middle = Math.abs(a.x + b.x) / 2 < 12;
    const x = middle ? (a.x + b.x - width) / 2 : a.x + b.x > 0 ? a.x : b.x - width;
    const y = middle ? a.y : (a.y + b.y - height) / 2;
    const paint = getComputedStyle(shell);
    marks.push(`<rect x="${round(x)}" y="${round(y)}" width="${round(width)}" height="${height}" rx="2.5" fill="${paint.fill}" stroke="${paint.stroke}" stroke-width=".8"/>`);
    rows.forEach((row, i) => marks.push(`<text class="r" x="${round(x + width / 2)}" y="${round(y + 11 + i * 11)}">${escape(row)}</text>`));
    if (theta) marks.push(`<path d="M${round(x + 5)} ${round(y + 15)}H${round(x + width - 5)}" stroke="${paint.stroke}" stroke-width=".8"/><text class="i" x="${round(x + width / 2)}" y="${round(y + 23)}" text-anchor="middle" fill="#34d399">${escape(text('.babel-theta-grid-index'))}</text>`);
  }
  const drawing = `<g fill="none">${back.join('')}<g class="b">${structure.join('')}</g><g stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${marks.join('')}</g></g>${words.map(word => word.svg).join('')}${signs.length ? `<g fill="none" stroke-width="1.6" stroke-linecap="round">${signs.join('')}</g>` : ''}`;
  return drawing;
}
