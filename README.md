# Grace Unbound

A deterministic TypeScript story engine and the authored text of the opening
chapters. Explore how an action changes a scene, what characters remember,
and which choices become available on the next turn.

## Run the opening turns

Use Node.js 26 from the repository root.

```sh
npm install
npm test
```

[The opening-turn test](tests/engine.test.ts) loads each prologue, selects
an available action and checks that replaying it produces the same outcome.
Change the seed passed to `blankState` or choose a different action to
explore the rules. The current prologue is [The Last Lantern](content/chapters/the-last-lantern).

## Source layout

- [Content loader](src/game/content.ts) reads and validates the authored chapters.
- [Interpreter](src/game/interpret.ts) maps player text to an intent.
- [Engine](src/game/engine.ts) applies actions and returns state, outcomes and events.
- [Player view](src/game/view.ts) selects the information visible to the player.

This edition covers the engine and text. The web application, hosted services,
artwork, voice recordings and music are outside its scope.
