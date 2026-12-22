# Sylvan Architect Babel

**Type a sentence. Watch a language model derive it, step by step.**

![Replay of "What did you buy?": the finished tree with its movement arrows, agreement and theta-role plaques, above the model's own account of the last stage](docs/images/replay.webp)

Babel asks a language model for a complete syntactic derivation, checks it, and
plays it back as an interactive tree. Every merge, movement and agreement is
shown at the moment it happens, next to the model's own explanation of it.

- **For students**: see where a tree comes from, not only how it ends.
- **For researchers**: see exactly which analysis a model commits to, in any
  language, and where it goes wrong.

The public app will be at
[sylvanarchitectbabel.com](https://sylvanarchitectbabel.com/). It is paused
until launch. Meanwhile, browse the
[Relation Orchard](https://francisronge.github.io/sylvan-architect-babel/research/relation-orchard/),
Babel's catalogue of drawn syntactic relations.

## How it works

1. **The model writes the whole derivation.** It gets the sentence and returns a
   sequence of stages. Each stage holds the syntax built so far, the relations it
   establishes, and a written account of why.
2. **Babel checks it and adds no syntax of its own.** The stages must fit
   together, and the pronounced words of the last one must spell the sentence. An
   analysis that fails is not repaired.
3. **Everything you see is computed from those stages**: the tree, the order of
   the steps, the arrows and the plaques. Relation names stay open. Babel draws
   the ones it recognises and shows any other with a neutral mark.

An ambiguous sentence can return several derivations, and Babel keeps each one.

Benchmarks such as BLiMP, SyntaxGym and CoLA ask whether a model prefers or
accepts the right sentences. Babel asks whether it can state the structure. It
has not published a benchmark of its own yet; that comes after launch.

Any single tree is the model's proposal, not the last word on the sentence.

## The Library

![The Library of Babel: a hexagonal gallery of books around a well, with the crimson Catalogue floating at its centre](docs/images/library.webp)

Your trees are kept in the Tree Bank, a walk-in version of Borges's Library of
Babel. Each saved tree is a green book among shelves of jumbled ones. You can
search the Catalogue by word, node or relation, write notes on a tree, copy and
edit it, share it as a link, and export it as an image or a film of its Replay.

Your trees are stored only in your browser; see [Privacy](PRIVACY.md). The
[guide](docs/guide.md) covers everything the app can do.

## Run it yourself

You need Node 24 and a key for at least one model provider.

```sh
npm ci
cp .env.example .env    # then add your key
npm run dev             # the research app, with model, effort and theory menus
npm run dev:public      # the public app
```

The research app offers models from OpenAI, Anthropic, Moonshot and xAI, and
analyses under the Minimalist Program or X-bar theory. The public app always
uses Minimalism and Claude Opus 5.6 at medium effort.

`npm run verify:all` runs the type check and the offline tests. No test calls a
model.

## Limits

- Public Babel allows five analyses per browser each day and a set number for
  the whole site each day and month. Limits reset at midnight UTC. Reading, editing and sharing
  saved trees use none.
- A sentence can be up to 600 characters.

### Supported browsers

Babel needs a browser with these features, which its code uses without a
fallback:

- JavaScript modules (the app and its Replay workers are module code)
- `Intl.Segmenter` (spelling checks and label layout)
- `structuredClone` (copying trees while Replay is built)
- `Array.prototype.at` and `Object.hasOwn`
- `ResizeObserver` (keeping the tree fitted to its view)

In practice that means Chrome or Edge 98, Firefox 125, Safari 15.4 or newer.
Before the app loads, `public/browser-support.js` checks for each feature
(never the browser's name or version) and, if any is missing, shows a short
message asking you to update instead of a broken page.

Saving and reopening Tree Bank entries also need a secure page (`https://` or
`localhost`), because records are hashed with the Web Crypto API.

## More

- [Guide](docs/guide.md): reading, keeping, editing and sharing trees
- [Roadmap](ROADMAP.md): what is left to do
- [Documentation map](docs/README.md): how Babel is built and checked
- [Research site](https://francisronge.github.io/sylvan-architect-babel/research/)

## License

Babel's source code and documentation are licensed under the
[Apache License 2.0](LICENSE), except where a file or notice says otherwise.
Bundled software, fonts, research material and model-output records keep their
own terms; see [Third-Party Notices](THIRD_PARTY_NOTICES.md). The official names
and logo are not licensed for use as fork branding; see
[Names and Logo](TRADEMARKS.md).

Logo by Lona Noury.
