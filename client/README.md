# Browser game bridge

`loader/SELoader.as` preserves the original loader and adds browser callbacks:

- `applyGameSettings`: native music/effects, master volume and stage quality.
- `readGameSettings`: runtime state and tutorial status for the browser UI.
- `applyServerCash`: update the native wallet using the confirmed server balance.
- `flushPendingCommands`: flush the native command queue without reloading maps.
- `orderBattleArmy`: issue native AI attack orders to owned combat units in a loaded NPC assault, and center its target. It does not create units or grant victory.
- `readBattleState`: battle readiness; detailed unit positions are opt-in for diagnostics.
- `setBrowserReady`: acknowledge the first successful player/map load.
- `resumeTutorialInput`: restore normal map controls after closing settings.
- `selectTutorialVillager`: select an existing owned villager during step 3, or
  at the full-population training step. It does not create units or grant money.

A timer makes the tutorial's dark highlight, arrow and host non-interactive so
map clicks reach units. It also resumes the saved `tutorial_step` when reopening
an incomplete tutorial. The tutorial remains active until its normal completion.

The compiled artifact is `assets/flash/SELoaderSettings.swf`. The original
`SELoader.swf` and game SWFs are unchanged. To rebuild with JPEXS FFDec 26.6.0:

```sh
FFDEC_JAR=/absolute/path/to/ffdec.jar sh tools/build_game_loader.sh
```

The browser invokes the callbacks through Ruffle's versioned API. Real settings
are persisted through `/api/preferences`; visual weather/day-night/snow layers
are pointer-transparent and cannot intercept game clicks. The original client
has no building-night-lights or blood setting, so those reference controls are
shown disabled, rather than pretending to modify gameplay.

The bridge timer runs twice per second; the UI reads state every 1.5 seconds
only in visible tabs. Medium quality is the default; existing explicit quality
choices remain available. Loader URLs include a content hash to avoid stale code.
