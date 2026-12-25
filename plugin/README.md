# VF Companion, the in-game plugin

A plugin for [spice2x](https://github.com/spice2x/spice2x.github.io) that shows a small window over the game and serves the VF Companion app to your PC and phone.

- **Current map**: your record, the next goal, your last play once it reaches Kamaitachi, and the parts you marked for practice
- **Session**: today's list, with buttons to go to the previous or next chart
- **Random**: draws a chart from the levels and difficulties you pick
- **Settings**: updates, the connection code, phone access, opacity, and what opens with the game

When a goal you saved is achieved, a small notice shows up in song select, even with the window hidden. It never appears during a song, and you can turn it off with **Tell me when I achieve a goal** in **Settings**. It needs the app open and your scores on Kamaitachi.

Goals, favourites, saved sessions and the current chart stay in sync between the game, your PC and your phone.

## Before you start

- It is tested on Windows with 64-bit spice2x `1.0-V-2026-11-20` and game version `2026102700`. On an unknown game version the direct jump turns itself off, and the plugin turns the knob instead.
- It needs spice2x `26-05-12` or newer, the 64-bit version. On versions before `26-09-12`, which cannot draw plugin windows, the plugin draws its own. That mode is new.
- On Linux, it has worked for one player with Wine and an older spice2x. Korean titles may show as `?` there, because the window uses the fonts that are installed.
- It is unofficial. Use it at your own risk, and check the rules of any network you play on.
- It never reads or changes scores or judgements, or what is sent to the network. To follow you, it watches which files the game opens. To jump to a song, it changes the song selection in the game's memory or turns the knob. It never presses START or the buttons.

## Install

Use the files from the release zip, `vf-companion-<version>.zip`. Everything is already built: you do not need Node.js or `npm`.

1. Close the game.
2. Copy `vfcompanion.dll` and the `vfcompanion` folder next to `spice64.exe`.
3. Open `spicecfg.exe`, find **Inject DLL Hooks** (`-k`) and add `vfcompanion.dll`. Keep any hooks that are already there.
4. Start the game. The window opens on its own the first time only. After that, press **Home** to show or hide it. To always start with it open, turn on **Show this window when the game starts** in **Settings**.

If you use an overlay or antivirus that blocks unsigned DLLs, you may have to allow this one. If you would rather not trust a ready-made file, build it from source as described below.

## Connect the app

1. On the same PC, open `http://localhost:8573` in a browser.
2. Type your Kamaitachi username.
3. Open the **Session** tab and type the 6-digit code from the plugin's **Settings** tab.

Each device needs the code only once.

To skip the first step from then on, turn on **Open the app in the browser when the game starts** in the plugin's **Settings**. It uses your default browser and opens the last player you viewed there. If the app is already open on this PC, it does not open another tab.

### Import scores by itself

In the app, open **Import scores from CG** under your profile and follow the steps. The first import runs as soon as you save the key. After that, **Import options** lets you choose when the app imports by itself: **After each song**, **When the game closes** (one import with all your songs) or **Never**.

The page has to stay open, but it can be behind the game. If it was closed when you closed the game, it imports the next time you open it with the game. The **Current map** tab shows the next import and the last result. Once the game is closed and everything is imported, the page opens the recap of your session. When new scores arrive, the record in the **Current map** tab changes too, and **Last play** shows the score, the difference to your record and the volforce it gave. It appears a few minutes after the song, not on the result screen: the score comes from Kamaitachi, never from the game. The app asks for one import at most every two and a half minutes, well below Kamaitachi's limit of 5 per minute.

If a score is not on CG yet, or Kamaitachi fails for a moment, the app tries again by itself up to two times, three minutes apart. Songs waiting to be imported are remembered if you close or reload the page.

Use this address, not the [online site](https://cibers6.github.io/vf-companion/), when you want to control the game. The online site cannot connect to the plugin, and what you save there does not appear in the game.

### Phone over Wi-Fi

1. In the plugin's **Settings**, turn on **Allow phones on my network**. Windows may ask you to allow the game through the firewall: allow private networks only.
2. With the phone on the same network, open the address shown there and type the code.

### Android over USB

Use this if the Wi-Fi is weak. It creates no network, so it does not disturb the game's connection. The Windows mobile hotspot can take the game offline, so avoid it.

1. Download Google's [Android SDK Platform-Tools](https://developer.android.com/tools/releases/platform-tools) and extract the `platform-tools` folder next to `phone-usb.cmd`.
2. Turn on **USB debugging** in the phone's developer options and plug in the cable.
3. Run `phone-usb.cmd`, accept the request on the phone and leave the window open.
4. On the phone, open `http://localhost:8573`.

## Update or remove

- **Update** (from 0.11.0): when a new version is out, the plugin's **Settings** tab and the app show an **Update** button. Press it, wait for "ready", then close the game and open it again. Your session, goals and favourites are kept.
- **Go back**: after an update, **Settings** has a **Go back to** button for the version you had before.
- **Update by hand** (older versions, or if the button fails): close the game, replace `vfcompanion.dll` and delete the `vfcompanion/site` folder before copying the new one.
- **Remove**: take `vfcompanion.dll` out of **Inject DLL Hooks**, then delete it and the `vfcompanion` folder.

When you open it, the app looks for a newer chart list by itself, at most once every six hours, so new charts appear without installing anything. It downloads the list from the online site on GitHub, which takes it from Tachi every day. It sends nothing about you, but GitHub sees your IP address. Without internet it uses the last list it has. A new chart only appears after Tachi adds it.

To find new versions, the plugin asks GitHub once each time the game starts. It sends nothing about you or your scores, but GitHub sees your IP address, as any website does. It never installs anything until you press the button, and it checks that the download matches the one GitHub lists. To stop it asking, turn off **Look for updates when the game starts**.

**Never share `vfcompanion/token.txt`**: it is the key your devices use to connect to your PC.

## Something is wrong

| Problem | Try this |
|---|---|
| No window | Press Home. Check that `log.txt` has lines with `vfcompanion`. If it says `window failed`, the app still works: open the address and use the code written there |
| "Port 8573 is in use" | Close the game, set another `Port=` in `vfcompanion/config.ini` and start again |
| "The vfcompanion/site folder is missing" | Copy the whole `vfcompanion` folder, not just the DLL |
| "Could not reach GitHub" | Check your connection and press **Update** or **Check for updates** again, or update by hand |
| "Stop on a song in song select first" | Move to any song, then try again |
| "That song is not in this folder" | Open a folder in the game that has the song |

A session chart is ticked about 90 seconds after you start it. It means you played it, not that you reached the goal, because the plugin does not read your score.

If you report a problem, check `log.txt` first and remove card numbers, PCBID and server addresses before sharing any of it.

## Build from source

1. Install [Node.js](https://nodejs.org) 22 or newer and [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases) (UCRT, x86_64). Put its `bin` folder in `PATH`, or set `LLVM_MINGW` to its folder.
2. In the project folder, run:

```
npm ci
npm run build
powershell -ExecutionPolicy Bypass -File plugin/build.ps1
powershell -ExecutionPolicy Bypass -File plugin/package.ps1
```

`build.ps1` compiles the plugin, tests it outside the game and leaves the files in `plugin/build/release`. `package.ps1` makes the zip to share.
