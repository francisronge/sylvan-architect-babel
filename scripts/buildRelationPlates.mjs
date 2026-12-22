// Draws the relation catalogue of the annotation desk: each relation the desk
// can add, on a small tree, painted by Replay's own renderer. Run it after a
// change to how relations are drawn:
//   node scripts/buildRelationPlates.mjs
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { recipes } from '../services/annotationRelations.ts';

let ids = 0;
const word = (key, label, spoken, extra) => ({ key, label, word: spoken, ...extra });
const copy = (key, label, spoken) => word(key, label, spoken, { silent: true });
const head = (key, label) => ({ key, label, silent: true });
const phrase = (label, ...children) => ({ key: label + ++ids, label, children });
const named = (key, label, ...children) => ({ key, label, children });

// `at` lists the participants in the order the relation's roles ask for them.
const plates = {
  AbarMove: { at: ['low', 'high'], tree: phrase('CP', word('high', 'DP', 'who'), phrase('TP', word('d', 'DP', 'she'), phrase('VP', word('v', 'V', 'saw'), copy('low', 'DP', 'who')))) },
  AMove: { at: ['low', 'high'], tree: phrase('TP', word('high', 'DP', 'she'), phrase('vP', copy('low', 'DP', 'she'), word('v', 'V', 'left'))) },
  HeadMove: { at: ['low', 'high'], tree: phrase('vP', named('host', 'v', word('high', 'V', 'eat'), head('little', 'v')), phrase('VP', copy('low', 'V', 'eat'), word('d', 'DP', 'it'))) },
  Lowering: { at: ['t', 'v'], tree: phrase('TP', word('t', 'T', '-ed'), phrase('VP', word('v', 'V', 'walk'), word('a', 'DP', 'it'))) },
  Scrambling: { at: ['low', 'high'], tree: phrase('vP', word('high', 'DP', 'ihn'), phrase('vP', word('s', 'DP', 'sie'), phrase('VP', copy('low', 'DP', 'ihn'), word('v', 'V', 'sah')))) },
  Agree: { at: ['t', 'd'], rows: [['probe', 'uφ'], ['goal', '3sg']], tree: phrase('TP', head('t', 'T'), phrase('vP', word('d', 'DP', 'she'), word('v', 'V', 'runs'))) },
  CaseAssignment: { at: ['v', 'd'], rows: [['case', 'acc']], tree: phrase('vP', head('v', 'v'), phrase('VP', word('V', 'V', 'saw'), word('d', 'DP', 'her'))) },
  FeatureBundle: { at: ['d'], rows: [['number', 'pl']], tree: phrase('DP', word('d', 'D', 'these'), word('n', 'N', 'trees')) },
  ThetaAssignment: { at: ['v', 'd'], rows: [['role', 'Agent']], tree: phrase('vP', word('d', 'DP', 'she'), word('v', 'V', 'ran')) },
  MultipleAgree: { at: ['t', 'a', 'b'], tree: phrase('TP', head('t', 'T'), phrase('vP', word('a', 'DP', 'she'), phrase('VP', word('v', 'V', 'saw'), word('b', 'DP', 'us')))) },
  FeatureSharing: { at: ['d', 'n'], rows: [['feature', 'number'], ['value', 'pl']], tree: phrase('DP', word('d', 'D', 'ces'), word('n', 'N', 'arbres')) },
  DependentCase: { at: ['a', 'b'], rows: [['probeLabel', 'nom'], ['goalLabel', 'acc']], tree: phrase('TP', word('a', 'DP', 'she'), phrase('VP', word('v', 'V', 'saw'), word('b', 'DP', 'him'))) },
  Identity: { at: ['a', 'b'], tree: phrase('TP', word('a', 'DP', 'she'), phrase('vP', copy('b', 'DP', 'she'), word('v', 'V', 'left'))) },
  Coreference: { at: ['a', 'b'], tree: phrase('TP', word('a', 'DP', 'Mia'), phrase('VP', word('v', 'V', 'says'), phrase('TP', word('b', 'DP', 'she'), word('w', 'V', 'won')))) },
  Binding: { at: ['a', 'b', 'tp'], tree: named('tp', 'TP', word('a', 'DP', 'Mia'), phrase('VP', word('v', 'V', 'saw'), word('b', 'DP', 'herself'))) },
  Control: { at: ['a', 'b'], tree: phrase('TP', word('a', 'DP', 'Mia'), phrase('VP', word('v', 'V', 'tried'), phrase('TP', copy('b', 'DP', 'PRO'), word('w', 'V', 'to win')))) },
  OperatorVariableBinding: { at: ['a', 'b'], tree: phrase('CP', word('a', 'DP', 'who'), phrase('TP', copy('b', 'DP', 'x'), word('v', 'V', 'left'))) },
  Predication: { at: ['a', 'b'], tree: phrase('PredP', word('a', 'DP', 'Mia'), word('b', 'AP', 'tall')) },
  PairMerge: { at: ['a', 'b'], tree: phrase('VP', word('a', 'VP', 'ran'), word('b', 'AdvP', 'fast')) },
  Phase: { at: ['cp'], tree: named('cp', 'CP', word('c', 'C', 'that'), phrase('TP', word('d', 'DP', 'she'), word('v', 'V', 'left'))) },
  Ellipsis: { at: ['vp'], tree: phrase('TP', word('t', 'T', 'did'), named('vp', 'VP', copy('v', 'V', 'see'), copy('d', 'DP', 'it'))) },
  Intervention: { at: ['c', 'a', 'b'], rows: [['outcome', 'blocked']], tree: phrase('CP', head('c', 'C'), phrase('vP', word('a', 'DP', 'who'), word('b', 'DP', 'what'))) },
  BlockedExtraction: { at: ['low', 'high', 'pp'], tree: phrase('CP', word('high', 'DP', 'who'), phrase('VP', word('v', 'V', 'left'), named('pp', 'PP', word('c', 'P', 'after'), copy('low', 'DP', 'who')))) },
  IllicitAnalysis: { at: ['tp'], rows: [['judgment', '*']], tree: named('tp', 'TP', word('d', 'DP', 'her'), word('v', 'V', 'left')) }
};

const cases = recipes.map(({ relation }) => {
  const plate = plates[relation];
  if (!plate) throw new Error('Draw a small tree for ' + relation + '.');
  const spoken = [];
  const node = ({ key, children, ...rest }) => {
    if (rest.word && !rest.silent) spoken.push(rest.word);
    return { id: key, ...rest, ...(children ? { children: children.map(node) } : {}) };
  };
  const tree = node(plate.tree);
  return { relation, at: plate.at, rows: plate.rows ?? [], tree, sentence: spoken.join(' ') };
});

const server = await createServer({
  server: { port: 0 }, logLevel: 'error',
  plugins: [{
    name: 'relation-plates',
    configureServer: ({ middlewares, transformIndexHtml }) => { middlewares.use(async (request, response, next) => {
      if (request.url !== '/plates') return next();
      response.setHeader('content-type', 'text/html');
      response.end(await transformIndexHtml('/plates', '<!doctype html><div id="root" style="width:1400px;height:1000px"></div><script type="module" src="/scripts/relationPlatePainter.js"></script>'));
    }); }
  }]
});
await server.listen();
const browser = await chromium.launch();
try {
  const drawn = {};
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => console.error(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'plates');
  await page.waitForFunction(() => window.ready);
  for (const plate of cases) drawn[plate.relation] = await page.evaluate(plate => window.paint(plate), plate);
  const lines = Object.entries(drawn).map(([relation, plate]) => `  ${relation}:${JSON.stringify(plate)}`);
  await writeFile(new URL('../components/annotations/relationPlates.ts', import.meta.url),
    '// Written by scripts/buildRelationPlates.mjs. Do not edit.\nexport const plates:Record<string,[viewBox:string,drawing:string]> = {\n' + lines.join(',\n') + '\n};\n');
} finally {
  await browser.close();
  await server.close();
}
