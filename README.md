# VF Companion

A volforce calculator and chart recommender. Type a [Kamaitachi](https://kamai.tachi.ac) username and it shows your volforce, your best 50, your strongest skills, and which charts are most worth playing next.

It runs entirely in your browser: no account, no server, no database. An optional [spice2x](https://github.com/spice2x/spice2x.github.io) plugin puts your session and the current chart in a window over the game, and lets your phone follow along.

## How to use it

**Without the game:** open https://cibers6.github.io/vf-companion/. There is nothing to install.

**With the game (Windows, optional plugin):** download `vf-companion-<version>.zip` from the [latest release](https://github.com/CiberS6/vf-companion/releases/latest) and follow the [plugin guide](plugin/README.md). The app is already inside the zip, ready to use: **you do not need Node.js or `npm`**.

Either way, your scores must already be on Kamaitachi. After importing new ones, press **Update** in the app. It starts in English; change the language with the 🌐 button.

Want to change the code? See [Run the source code](#run-the-source-code).

## What it does

- **Today**: the recap of your last session, how far the next rank is, your list, three charts to play, what changed since your last visit, new charts you haven't played and the goals you saved or achieved
- **Recommendations** with a target score and clear, the volforce gain, your estimated chance and a personal difficulty from 1.0 to 10.0, and why each chart was picked
- **Session**: a list for today, from warm-up to push. Choose the parts, their order, levels and goals, then save lists and reload them later
- **Search** every chart by date, version, level or title, with a goal calculator for each one
- **Random chart** from all charts, your recommendations, or the levels and difficulties you pick
- **Skills**: a radar like the game's, and one relative to your own level
- **History**, next rank, progress per level, player comparison and a shareable best 50 image
- **Import scores from CG** (optional): asks Kamaitachi to fetch your new scores, with a button or, if the plugin is connected, by itself after each song or when the game closes. It shows the records and volforce they brought. It needs a Kamaitachi key that you create
- **Chart viewer** where you can mark the parts you want to practise
- English, Portuguese, Spanish, Japanese, Korean and Simplified Chinese

Chances are estimates based on your own scores, not promises.

## Online site or plugin app?

It is the same app, but **the online site and the app served by the plugin do not share data**. Favourites, goals, sessions and marked parts saved in one do not show up in the other. To move them, use **Save or load your data** at the bottom of the page: save a file in one and load it in the other.

| | Online site | Plugin app (`http://localhost:8573`) |
|---|---|---|
| Needs | Only a browser | The game running with the plugin |
| Saves your data | In that browser, on that device | On the PC with the game, shared by every device you connect |
| Current chart, jump to a song, session in the game window | No | Yes |

Use the plugin app when you play at home, and the online site anywhere else. Your scores are the same in both, because they come from Kamaitachi.

## Run the source code

**This is only for changing the code.** These commands do not work in the release zip, which has no source code.

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. On the repository page, choose **Code > Download ZIP** and extract it, or clone the repository.
3. Open a terminal in the folder that contains `package.json` and run:

```
npm ci
npm run dev
```

4. Open `http://localhost:5173`.

### Other commands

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

The app reads public Kamaitachi profiles directly from your browser. Favourites, goals and sessions stay on your device, or on your own PC if you use the plugin. If you add a Kamaitachi key to import scores, it stays in that browser, is only sent to Kamaitachi and is left out of the data file. The plugin asks GitHub for new versions when the game starts; you can turn that off.

## Credits

- Scores and chart data: [Kamaitachi / Tachi](https://github.com/zkldi/Tachi)
- Radar values, jackets and chart images: [this chart index](https://sdvxindex.com). Images are loaded from that site and are not included here. To turn them off, set `JACKETS_URL` and `CHART_IMAGES_URL` to `null` in `src/config.ts`
- Radar formula: [Cloudy Boy](https://note.com/cloudy_boy/n/n458e55e6a91b) and [たくマリオ](https://note.com/takumario66/n/nccf9239a98ee)
- Plugin window: [Dear ImGui](https://github.com/ocornut/imgui) and [MinHook](https://github.com/TsudaKageyu/minhook). Plugin SDK: [spice2x](https://github.com/spice2x/spice2x.github.io)

## Contributors

- [CiberS6](https://github.com/CiberS6): idea, direction and in-game testing
- [Claude](https://claude.com/claude-code), by Anthropic: code and documentation

