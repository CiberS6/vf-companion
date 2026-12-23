# VF Companion

A volforce calculator and chart recommender. Type a [Kamaitachi](https://kamai.tachi.ac) username and it shows your volforce, your best 50, your strongest skills, and which charts are most worth playing next.

**Use it online: https://cibers6.github.io/vf-companion/**

It runs entirely in your browser: no account, no server, no database. An optional [spice2x](https://github.com/spice2x/spice2x.github.io) plugin puts your session and the current chart in a window over the game, and lets your phone follow along.

## What it does

- **Recommendations** with a target score and clear, the volforce gain, your estimated chance and a personal difficulty from 1.0 to 10.0
- **Session**: a list for today, from warm-up to push. Rename the parts, save lists and reload them later
- **Search** every chart by date, version, level or title, with a goal calculator for each one
- **Random chart** from all charts, your recommendations, or the levels and difficulties you pick
- **Skills**: a radar like the game's, and one relative to your own level
- **History**, next rank, progress per level, player comparison and a shareable best 50 image
- **Chart viewer** where you can mark the parts you want to practise
- English, Portuguese, Spanish, Japanese, Korean and Simplified Chinese

Chances are estimates based on your own scores, not promises.

## Online site or plugin app?

It is the same app, but **the online site and the app served by the plugin do not share data**. Favourites, goals, sessions and marked parts saved in one do not show up in the other.

| | Online site | Plugin app (`http://localhost:8573`) |
|---|---|---|
| Needs | Only a browser | The game running with the plugin |
| Saves your data | In that browser, on that device | On the PC with the game, shared by every device you connect |
| Current chart, jump to a song, session in the game window | No | Yes |

Use the plugin app when you play at home, and the online site anywhere else. Your scores are the same in both, because they come from Kamaitachi.

## Run it on your PC

You only need this to change the code. To just use the app, open the link above.

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm ci
npm run dev
```

Open `http://localhost:5173`. The app starts in English; change the language with the 🌐 button.

Either way, your scores must already be on Kamaitachi. After importing new ones, press **Update** in the app.

## In-game plugin (optional, Windows)

See [plugin/README.md](plugin/README.md) for what it does, how to install it and how to connect a phone.

## Development

| Command | What it does |
|---|---|
| `npm test` | Runs the tests |
| `npm run build` | Type-checks and builds the site into `dist/` |
| `npm run charts` | Rebuilds the chart list, `public/charts.json` |
| `npm run check-player -- <username>` | Saves a player's scores locally and checks the volforce |
| `npm run evaluate -- <username>` | Measures how good the predictions are for that player |

While `npm run dev` is running, the chart list is refreshed on its own about once a day. The scripts never store scores in the repository.

The calculations are plain functions in `src/lib/`, separate from the interface in `src/components/`. All interface text is in `src/i18n/`. Code comments and script output are mostly in Portuguese. The translations have not been reviewed by native speakers: corrections are welcome.

## Privacy

The app reads public Kamaitachi profiles directly from your browser. Favourites, goals and sessions stay on your device, or on your own PC if you use the plugin.

## Credits

- Scores and chart data: [Kamaitachi / Tachi](https://github.com/zkldi/Tachi)
- Radar values, jackets and chart images: [this chart index](https://sdvxindex.com). Images are loaded from that site and are not included here. To turn them off, set `JACKETS_URL` and `CHART_IMAGES_URL` to `null` in `src/config.ts`
- Radar formula: [Cloudy Boy](https://note.com/cloudy_boy/n/n458e55e6a91b) and [たくマリオ](https://note.com/takumario66/n/nccf9239a98ee)
- Plugin window: [Dear ImGui](https://github.com/ocornut/imgui). Plugin SDK: [spice2x](https://github.com/spice2x/spice2x.github.io)

## Contributors

- [CiberS6](https://github.com/CiberS6): idea, direction and in-game testing
- [Claude](https://claude.com/claude-code), by Anthropic: code and documentation

