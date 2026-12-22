import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildReplayChromeCss, REPLAY_CHROME_PATH } from '../scripts/orchardReplayChrome.mjs';
import { existsSync } from 'node:fs';
import { orchardSourceCitations } from '../docs/research/relation-orchard/source-citations.ts';
import {
  orchardResearchImages,
  orchardSourcePreviewPath
} from '../docs/research/relation-orchard/source-research-images.ts';
import { archivedExampleArchetypes, rawCases } from '../docs/design/visual-relations-lab-cards.ts';
import postcss from 'postcss';

// The Relation Orchard's cards are examples of what Babel draws. Their page
// cannot load the app's stylesheet, so these checks keep the conditions a card
// paints under the same as the app's: the same font faces, the app's own Replay
// chrome styles, and a tree canvas sized like the app's.

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const PAGES = ['docs/design/babel-visual-relations-research.production-only-audit.html',
  'docs/research/relation-orchard/orchard.html'];
const FONTS = 'docs/research/relation-orchard/fonts.css';
const faceKey = face => ['font-family', 'font-style', 'font-weight', 'unicode-range']
  .map(name => new RegExp(`${name}:\\s*([^;]+);`).exec(face)?.[1].replace(/["']/g, '').trim() ?? '').join(' | ');

test('the Orchard loads every font face the app loads', async () => {
  const appStyles = await read('styles.css');
  const imports = [...appStyles.matchAll(/@import '@fontsource\/([^']+\.css)';/g)].map(match => match[1]);
  assert(imports.length > 0);
  const expected = [];
  for (const entry of imports) {
    const css = await read(`node_modules/@fontsource/${entry}`);
    expected.push(...[...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map(([face]) => faceKey(face)));
  }
  const published = await read(FONTS).catch(() => '');
  const faces = [...published.matchAll(/@font-face\s*\{[^}]*\}/g)].map(([face]) => face);
  assert.deepEqual(faces.map(faceKey).sort(), expected.sort(), `${FONTS} differs from the app's faces; run npm run orchard:build`);
  for (const face of faces) {
    const file = /url\(([^)]+\.woff2)\)/.exec(face)[1];
    await access(new URL(file, new URL(FONTS, root)));
  }
  for (const page of PAGES) {
    const html = await read(page);
    const href = /<link rel="stylesheet" href="([^"?]*fonts\.css)(?:\?[^"]*)?">/.exec(html)?.[1];
    assert(href, `${page} does not load ${FONTS}`);
    assert.equal(new URL(href, new URL(page, root)).href, new URL(FONTS, root).href);
    assert.doesNotMatch(html, /@font-face/, `${page} declares its own font faces`);
  }
});

test('Orchard pages size only the tree canvas, not the nested svg of a scrolling plaque', async () => {
  for (const page of PAGES) {
    const html = await read(page);
    assert.doesNotMatch(html, /\.babel-render-mount svg\s*\{/, page);
    assert.match(html, /\.babel-render-mount svg\[data-babel-tree="true"\]\s*\{\s*width: 100%;\s*height: 100%;/, page);
  }
});

test('a card\'s Replay chrome is styled by the app\'s own rules, not a hand-made copy', async () => {
  // The Orchard once restyled the header and panel by hand; when the app added
  // a growth icon to the header, the copy left it unsized, it filled each card,
  // and the camera fitted every tree into a sliver below it.
  const published = await read(REPLAY_CHROME_PATH).catch(() => '');
  assert.equal(published, await buildReplayChromeCss(), `${REPLAY_CHROME_PATH} differs from the app's styles; run npm run orchard:build`);
  for (const page of PAGES) {
    const html = await read(page);
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    assert.doesNotMatch(style, /data-babel-replay-(panel|header|timeline|details)|\.babel-replay-|\.babel-render-mount > div/,
      `${page} restyles the app's Replay chrome`);
    const link = /<link rel="stylesheet" href="([^"?]*replay-chrome\.css)(?:\?[^"]*)?">/.exec(html);
    assert(link, `${page} does not load ${REPLAY_CHROME_PATH}`);
    assert.equal(new URL(link[1], new URL(page, root)).href, new URL(REPLAY_CHROME_PATH, root).href);
    // Inside a card the app's element resets must beat the page's own element rules.
    assert(link.index > html.indexOf('</style>'), `${page} must load ${REPLAY_CHROME_PATH} after its own styles`);
  }
});

test('every public Orchard card has an explicit, classified provenance entry', () => {
  assert.ok(archivedExampleArchetypes.size > 0, 'archived archetype list must remain discoverable');
  const publicCodes = rawCases.map((card) => card.archetype.split('.')[0])
    .filter((code) => !archivedExampleArchetypes.has(code));
  assert.equal(new Set(publicCodes).size, publicCodes.length, 'public card codes must be unique');
  assert.deepEqual(Object.keys(orchardSourceCitations).sort(), publicCodes.sort());

  const kinds = new Set(['source figure', 'adapted convention', 'Babel composition', 'source unverified']);
  for (const [code, source] of Object.entries(orchardSourceCitations)) {
    assert.ok(kinds.has(source.kind), `${code}: unknown provenance class`);
    assert.ok(source.citation && source.note, `${code}: provenance needs a name and explanation`);
    if (source.kind === 'source figure' || source.kind === 'adapted convention') {
      assert.ok(source.location && source.url, `${code}: source mapping needs a locator and link`);
    }
    if (source.image) {
      assert.ok(source.url && source.image.licenseUrl, `${code}: image needs source and license links`);
      assert.ok(existsSync(new URL(`../docs/research/relation-orchard/${source.image.path}`, import.meta.url)), `${code}: cited image must be present`);
    }
  }
});

test('research captures map to public Orchard cards and shipped previews', () => {
  const localCache = new URL('../docs/design/visual-relations-assets/', import.meta.url);
  const cachePresent = existsSync(localCache);
  for (const [code, images] of Object.entries(orchardResearchImages)) {
    assert.ok(orchardSourceCitations[code], `${code}: image has no public Orchard card`);
    assert.ok(images.length > 0, `${code}: empty research image list`);
    for (const image of images) {
      assert.ok(image.label, `${code}: image needs a figure label`);
      assert.ok(['cited figure', 'visual precedent'].includes(image.role), `${code}: unknown image role`);
      assert.ok(!image.path.startsWith('/') && !image.path.includes('..'), `${code}: image path must stay in the research cache`);
      assert.ok(existsSync(new URL(`../docs/research/relation-orchard/${orchardSourcePreviewPath(image.path)}`, import.meta.url)), `${code}: public preview is missing for ${image.path}`);
      if (cachePresent) {
        assert.ok(existsSync(new URL(image.path, localCache)), `${code}: missing local research capture ${image.path}`);
      }
    }
  }
});


const sharedUrl = new URL('../components/renderer/relation-visuals.css', import.meta.url);
const publishedUrl = new URL('../docs/research/relation-orchard/relation-visuals.css', import.meta.url);
const css = await readFile(sharedUrl, 'utf8');
const sheet = postcss.parse(css);
const properties = selector => {
  const result = {};
  sheet.walkRules(rule => { if (rule.selectors.includes(selector)) rule.walkDecls(d => { result[d.prop] = d.value; }); });
  return result;
};

test('the application owns the drawing stylesheet and both Orchard pages load its published copy', async () => {
  const app = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(app, /@import '\.\/components\/renderer\/relation-visuals.css';/);
  assert.doesNotMatch(app, /@import '[^']*docs\//, 'the application stylesheet cannot depend on documentation');
  assert.equal(await readFile(publishedUrl, 'utf8'), css,
    'the research copy differs from components/renderer/relation-visuals.css; run npm run orchard:build');
  for (const location of ['../docs/design/babel-visual-relations-research.production-only-audit.html',
    '../docs/research/relation-orchard/orchard.html']) {
    const url = new URL(location, import.meta.url), html = await readFile(url, 'utf8');
    const href = html.match(/<link rel="stylesheet" href="([^"]*relation-visuals.css)"/)[1];
    assert.equal(new URL(href, url).href, publishedUrl.href);
    const inline = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
    assert.doesNotMatch(inline, /\.babel-agree-cycle-badge circle|\.babel-control-domain\s*\{/);
  }
  assert.doesNotMatch(css, /\.babel-replay-|\.babel-render-card|opacity:\s*0;/,
    'drawing paint cannot hide layers or change page layout');
});

test('production agreement curves cannot use SVG default black fills', () => {
  const curve = properties('.babel-agree-directed-path');
  assert.equal(curve.fill, 'none');
  assert.match(curve.stroke, /rgba?\(/);
  assert.equal(curve['vector-effect'], 'non-scaling-stroke');
  assert.match(properties('.babel-agree-arrowhead').fill, /rgba?\(/);
});

test('native paths and deletion marks cannot inherit invisible strokes or opaque default fills', () => {
  for (const name of ['control-domain', 'control-dependency', 'predication-path', 'feature-sharing-vine',
    'dependent-case-elbow', 'phase-arc', 'accord-path', 'strong-npi-path', 'intervention-search-path',
    'multidominance-branch', 'constituent-enclosure']) {
    const style = properties(`.babel-${name}`);
    assert.equal(style.fill, 'none', name);
    assert(style.stroke && style.stroke !== 'none', name);
    assert(style['stroke-width'], name);
  }
  for (const name of ['partial-copy-deletion-strike', 'lf-strike']) {
    assert(properties(`.babel-${name}`).stroke, name);
  }
});
