import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as search from '../components/library/search.ts';

const compiled = await build({
  stdin: { resolveDir: new URL('../components/', import.meta.url).pathname, loader:'tsx',
    contents: "export {default as Library} from './library/Library'; export {TreeBankDeleteDialog} from './TreeBankView';" },
  bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  plugins: [{ name: 'local-test-dependencies', setup(builder) {
    builder.onResolve({ filter: /^[^./]/ }, ({ path: specifier }) => ({
      path: import.meta.resolve(specifier), external: true
    }));
  } }]
});
const { Library, TreeBankDeleteDialog } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
);
const entries = count => Array.from({ length: count }, (_, index) => ({
  id: `work-${index}`, sentence: `Sentence ${index}`, framework: 'xbar', activeParseIndex: 0,
  createdAt: '2026-10-06T00:00:00.000Z', updatedAt: '2026-10-06T00:00:00.000Z',
  analysisCount: 1, stageCount: 2, previewId: `preview:${index}`, legacy: false
}));
const render = list => renderToStaticMarkup(React.createElement(Library, {
  entries: list, loading: false, error: null, opening: false, onOpen: async () => {}, onDelete: () => {}
}));
const titles = html => (html.match(/aria-label="Read Sentence /g) || []).length;

test('the catalogue mounts only its first leaf while counting every saved tree', () => {
  const html = render(entries(1000));
  assert.equal(titles(html), 5);
  assert.match(html, />1000 trees</);
  assert.match(html, /aria-label="Next page"/);
  assert.match(html, />1 \/ 101</);
  assert.match(html, /Sentence 4/);
  assert.doesNotMatch(html, /Sentence 5\b/);
});

test('a library within one page prints every title without a pager', () => {
  const html = render(entries(3));
  assert.equal(titles(html), 3);
  assert.doesNotMatch(html, /aria-label="Next page"/);
  assert.match(render(entries(6)), />1 \/ 2</);
});

test('the labelled native dialog distinguishes permanent erasure from reversible deletion', () => {
  const html = renderToStaticMarkup(React.createElement(TreeBankDeleteDialog, {
    entry: entries(1)[0], onConfirm: async () => {}, onCancel: () => {}
  }));
  const dialog = /^<dialog [^>]*>/.exec(html)?.[0];
  assert.ok(dialog, 'the confirmation is a native dialog, opened modally on mount');
  const id = name => new RegExp(`${name}="([^"]+)"`).exec(dialog)?.[1];
  assert.ok(html.includes(`<h3 id="${id('aria-labelledby')}"`) && html.includes('>Permanently erase this tree?</h3>'));
  assert.ok(html.includes(`<p id="${id('aria-describedby')}"`));
  assert.match(html, /This cannot be undone\./);
  assert.match(html, />Erase permanently<\/button>/);
  assert.doesNotMatch(html, /Delete Tree|Delete saved tree/);
  assert.match(html, /This will permanently remove <span[^>]*>&quot;Sentence 0&quot;<\/span> from the Library\./);
});

test('an in-view Library error is announced, since the header alert is hidden in this view', () => {
  const html = renderToStaticMarkup(React.createElement(Library, {
    entries: [], loading: false, error: 'Unable to open saved tree.', opening: false, onOpen: async () => {}, onDelete: () => {}
  }));
  assert.match(html, /<div role="alert"[^>]*>Unable to open saved tree\.<\/div>/);
});

function terms(...labels) {
  return search.syntaxTerms({analyses:[{
    tree:{label:'TP',children:labels.map(label=>({label}))},
    derivationStages:[{workspaceForest:[],relations:[{relation:'head_movement'}]}],
  }]});
}

test('case in the query distinguishes vP from VP and from a suffix of AdvP',()=>{
  const v=terms('vP'), V=terms('VP'), both=terms('vP','VP');
  assert.equal(search.syntaxMatch(v,'vP'),'Node · vP');
  assert.equal(search.syntaxMatch(V,'VP'),'Node · VP');
  assert.equal(search.syntaxMatch(V,'vP'),undefined);
  assert.equal(search.syntaxMatch(v,'VP'),undefined);
  assert.equal(search.syntaxMatch(terms('AdvP'),'vP'),undefined);
  assert.equal(search.syntaxMatch(terms('ADVP'),'VP'),undefined);
  assert.equal(search.syntaxMatch(both,'vP'),'Node · vP');
  assert.equal(search.syntaxMatch(both,'VP'),'Node · VP');
  assert.equal(search.syntaxMatch(v,'vp'),'Node · vP');
  assert.equal(search.syntaxMatch(V,'vp'),'Node · VP');
});

test('labels prefer an exact match and relation names stay forgiving',()=>{
  const labels=terms('AdvP','vP','T′',"C'",'NP[acc]','V');
  assert.equal(search.syntaxMatch(labels,'vp'),'Node · vP');
  assert.equal(search.syntaxMatch(labels,'V'),'Node · V');
  assert.equal(search.syntaxMatch(labels,'T′'),'Node · T′');
  assert.equal(search.syntaxMatch(labels,'NP'),'Node · NP[acc]');
  assert.equal(search.syntaxMatch(labels,'Head MOVEMENT'),'Relation · head_movement');
  assert.equal(search.syntaxMatch(labels,'head-movement'),'Relation · head_movement');
});

const book={title:'A Question',sentence:'What did Mia see?',note:'Private preface. Compare the reconstructed reading with binding.'};
const match=(query,words)=>search.matchBook(book,search.searchQuery(query),words);

test('a copy can be found by a visible tree note without revealing hidden notes or earlier edits',()=>{
  const annotation={
    name:'Object shift',sentence:'Which book did she read?',
    notes:[{text:'Why accusative?'},{text:'Private answer',hidden:true}],
    past:[{annotation:{notes:[{text:'Previous wording'}]}}],
  };
  const copy={tree:{label:'VP'},annotation};
  const words=search.syntaxTerms({analyses:[copy]},()=>assert.fail('an annotated copy needs its current text on every visit'));
  assert.equal(match('shift',words),'Analysis · Object shift');
  assert.equal(match('which',words),'Sentence · Which book did she read?');
  assert.equal(match('VP',words),'Node · VP');
  assert.equal(match('Mia "why accusative"',words),'Tree note · Why accusative?');
  assert.equal(match('answer',words),undefined);
  assert.equal(match('previous',words),undefined);
  assert.equal(match('accusative',search.syntaxTerms({analyses:[{annotation:{...annotation,hideNotes:true}}]})),undefined);
});

test('unquoted words can match across title, sentence, private note and syntax in any order',()=>{
  assert.equal(match('question A'),'');
  assert.equal(match('what QUESTION'),book.sentence);
  assert.match(match('binding question'),/^Note · .*binding/i);
  assert.equal(match('MIA "head movement" vP',terms('VP')),undefined);
  const why=match('MIA "head movement" vP',terms('vP'));
  assert.match(why,/Node · vP/);
  assert.match(why,/Relation · head_movement/);
  assert.doesNotMatch(why,/Private|binding/);
  assert.equal(match('head movement',terms('vP')),'Relation · head_movement');
  assert.equal(match('Mia vP VP',terms('vP')),undefined);
  assert.equal(match('What missing',terms('vP')),undefined);
});

test('quoted phrases stay together while typing, including smart quotes from phones',()=>{
  assert.equal(match('Mia what'),book.sentence);
  assert.equal(match('"Mia what"'),undefined);
  assert.equal(match('“what did” QUESTION'),book.sentence);
  assert.equal(match('"What did'),book.sentence);
  assert.equal(match('""   '),'');
  assert.equal(match('"question what"'),undefined);
  assert.equal(match('"reconstructed with"'),undefined);
  assert.match(match('"reconstructed reading"'),/^Note · .*reconstructed reading/);
  assert.equal(match('vP',terms('vP')),'Node · vP');
});
