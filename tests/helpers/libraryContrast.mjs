import { readFileSync } from 'node:fs';
import postcss from 'postcss';

// The book uses its own stylesheet. Read the actual declarations, including
// shared inks, so a change to one colour remeasures every place it is used.
const file = 'components/library/library.css';
const sheet = postcss.parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8'));
const styles = new Map();
for (const rule of sheet.nodes) {
  if (rule.type !== 'rule') continue;
  for (const selector of rule.selectors) {
    for (const decl of rule.nodes) {
      if (decl.type === 'decl') styles.set(selector + ':' + decl.prop, decl.value);
    }
  }
}
function ink(selector, property = 'color') {
  const value = styles.get(selector + ':' + property);
  if (!value) throw Error(`Missing Library ${property} for ${selector}`);
  const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  return name ? ink('.library-shell', name) : value;
}
const TEXT = 4.5, ICON = 3;
function pair(where, selector, bg, min = TEXT, property = 'color') {
  return { where: 'Tree Bank ' + where, file, snippet: selector, fg: ink(selector, property), bg: [bg], min };
}

// Lightest loading stop, shadowed printing area inside the leaf
// margins and darkest dialog stop. These cover the flat UI. They cannot
// evaluate moving text against a camera-dependent 3D background.
const PAPER = '#d6c4a2', DIALOG = '#e4d3b2';
const GREEN = ink('.library-shell', '--verdigris'), RED = ink('.library-shell', '--oxblood');

export const LIBRARY_CONTRAST_PAIRS = [
  pair('loading and flat library', '.library-loading', '#16372d'),
  pair('catalogue search key', '.lib-search kbd', PAPER),
  pair('catalogue selected result', '.lib-title[data-cursor]', PAPER),
  pair('catalogue gallery picker', '.lib-scope svg', PAPER, ICON),
  pair('catalogue entries and book titles', '.lib-folio', PAPER),
  pair('ordinary book text', '.lib-type text', PAPER, TEXT, 'fill'),
  pair('running heads, page numbers and selection controls', '.lib-running', PAPER),
  pair('catalogue headings', '.lib-list-heading h2', PAPER),
  pair('gallery links', '.lib-inklink', PAPER),
  pair('gallery numbers', '.lib-room-list span', PAPER),
  pair('gallery engraving', '.lib-plan', PAPER),
  pair('catalogue count, numbers and dates', '.lib-title time', PAPER),
  pair('catalogue search', '.lib-search input', PAPER),
  pair('catalogue search context', '.lib-match', PAPER),
  pair('catalogue search prompt', '.lib-search input::placeholder', PAPER),
  pair('catalogue search icon', '.lib-search', PAPER, ICON),
  pair('catalogue empty message', '.lib-none', PAPER),
  pair('book metadata', '.lib-colophon', PAPER),
  pair('edit title icon', '.lib-title-edit svg', PAPER, ICON),
  pair('note on the page', '.lib-record .lib-slip', PAPER),
  pair('title and note text', '.lib-write textarea', PAPER),
  pair('title and note prompt', '.lib-write textarea::placeholder', PAPER),
  pair('cancel edits', '.lib-write footer button:first-child', PAPER),
  pair('save edits', '.lib-write footer button', PAPER),
  pair('tabs', '.lib-ribbons button', '#d2bd92'),
  pair('Replay tab', '.lib-ribbons button.lib-positive', GREEN),
  pair('Delete tab', '.lib-ribbons button.lib-negative', RED),
  pair('dialog instructions', '.lib-dialog', DIALOG),
  pair('gallery name prompt', '.lib-dialog input::placeholder', DIALOG),
  pair('dialog errors', '.lib-dialog [role=alert]', DIALOG),
  pair('dialog actions', '.lib-dialog button', DIALOG),
  { ...pair('backup privacy link', '.lib-dialog a', DIALOG),
    where: 'Public: Tree Bank privacy link', file: 'publicApp/PublicApp.tsx', snippet: '<a href={PRIVACY_URL}' },
  pair('primary action', '.lib-dialog .lib-primary', GREEN),
  pair('destructive action', '.lib-dialog .lib-red', RED),
  pair('delete dialog text', '.library-confirm', DIALOG),
  pair('delete dialog title', '.library-confirm h3', DIALOG),
  pair('delete dialog cancel', '.library-confirm button', DIALOG),
  pair('delete dialog confirm', '.library-confirm button:last-child', RED),
  pair('backup reminder', '.lib-retention', DIALOG),
  pair('draft versions', '.lib-versions dt', DIALOG),
  pair('export format heading', '.lib-format legend', DIALOG),
  pair('export format details', '.lib-format label span', DIALOG),
  pair('export preview', '.lib-export .lib-proof', '#04140e'),
  pair('export preview error', '.lib-export .lib-proof [role=alert]', '#04140e'),
  pair('received tree save button', '.lib-received>header button:last-of-type', '#061b16'),
  pair('received tree error', '.lib-received>p[role=alert]', '#351e17'),
];
