# Yummy

Personal media client for movies, TV, manga, and IPTV — built with React Native and Expo.

**v2.3.0** · dark Netflix-inspired UI · no Yummy backend (everything stays on-device)

<p align="center">
  <img src="docs/home.png" alt="Home" width="180" />
  <img src="docs/home-with-continue.png" alt="Home with Continue Watching" width="180" />
  <img src="docs/search.png" alt="Search" width="180" />
  <img src="docs/detail.png" alt="Details" width="180" />
</p>

<p align="center">
  <img src="docs/watchlist.png" alt="My List" width="180" />
  <img src="docs/watch-history.png" alt="Watch History" width="180" />
  <img src="docs/manga.png" alt="Manga" width="180" />
  <img src="docs/manga-detail.png" alt="Manga Details" width="180" />
</p>

<p align="center">
  <img src="docs/iptv.png" alt="IPTV" width="180" />
</p>

## Features

### Movies & TV
- Browse trending, popular, top-rated, and upcoming titles via TMDB
- Filter Home by streaming provider chips
- Search the TMDB catalog
- Details with cast, seasons/episodes, and recommendations
- Person profiles and filmography
- Automatic Cloudflare DNS fallback for TMDB on desktop and a DNS switch on Android
- Play through configurable third-party embed providers (WebView) after accepting an on-device risk notice; real hostnames shown in Settings
- Optional native **Catalog Service** provider: supply the domain of your own OTT service in Settings, activate a one-time session, and titles play through an in-app hls.js/Plyr player
- Android **offline downloads** from Catalog Service: choose available resolution, audio language, and captions in the player; manage progress/pause/resume/delete under More → Downloads and play completed videos without a connection
- Continue Watching saves the position for supported players. A finished episode can queue the next available one. Embedded sources offer a manual **Mark watched** action.
- In-player ad blocking (host blocklist + DOM/popup cleanup)

### Manga
- Discover and search via MangaDex and AniList
- Chapter list and gesture-based reader (pinch / pan)

### IPTV
- Built-in [iptv-org](https://github.com/iptv-org/iptv) category playlist
- Add public HTTPS M3U playlists and custom direct stream channels
- Favorites, recent channels, group/search filters
- Direct HLS / MP4 playback with Plyr

### App
- Custom tab bar and quiet dark chrome (Geist Mono)
- More hub (⋯) for My List, Watch History, and Settings — room to grow
- Background release checks and in-app updates for signed Android and Windows builds
- Privacy-first: device-local settings and library — no Yummy server

## Stack

- Expo SDK 57 · React Native 0.86 · React 19.2 · TypeScript
- Expo Router · AsyncStorage · WebView · Reanimated

## Prerequisites

- Node.js + npm
- A free [TMDB API key](https://www.themoviedb.org/settings/api) (or read-access token)

## Getting Started

```bash
git clone https://github.com/kunalkcube/yummy.git
cd yummy
npm install
cp .env.example .env
```

Edit `.env` if you want a local TMDB key reference (optional — the app reads TMDB credentials from Settings):

```env
TMDB_API_KEY=your_tmdb_api_key_here
```

Start the app:

```bash
npm start
# or
npm run android
npm run ios
```

Then open **More** (⋯ on Home) → **Settings**, accept the stream notice if you use embeds, paste your TMDB API key or bearer token, and pick a stream provider.

## Catalog Service

The **Catalog Service** provider is service-agnostic: Yummy ships no streaming domain. Under **Settings → Playback → Catalog Service**, enter the domain of the OTT service you use (a public HTTPS host) and save it, then tap **Activate**. Activation opens your service's verification page in a browser for ~30 seconds; once it confirms, the session unlocks the catalog for ~12 hours and the player handles playback on Android, iOS, and desktop. The desktop Catalog player opens in a separate window. Changing the domain clears the saved session, so re-activate after a change.

## Linux desktop playback

On Debian or Ubuntu, install the Yummy package with `apt` to pull in its GStreamer dependencies. If Yummy is already installed from an older package, install `gstreamer1.0-plugins-bad` and `gstreamer1.0-libav`, then restart Yummy. Install both packages on the Ubuntu build machine before building an AppImage so Tauri can bundle them.

## IPTV

The IPTV tab ships with the category-grouped [iptv-org playlist](https://iptv-org.github.io/iptv/index.category.m3u).

- Add more playlists under **Settings → IPTV Playlists** (public HTTPS M3U only)
- Add single channels under **Settings → IPTV Channels**
- Streams must allow direct browser playback — DRM, auth-walled, or offline feeds will not play

## Offline downloads (Android)

With **Catalog Service** selected, tap the compact download icon beside **Watch Now**, on a TV episode, or in the player header. Choose from the source's available resolution/audio/caption tracks, then tap **Download video**. Downloading from a detail/episode action does not mark it watched. **More → Downloads** shows poster artwork, All / In progress / Ready filters, progress, pause/resume/cancel controls, and **Play offline** for complete videos. A video is only ready after its selected captions are saved too. Notifications identify the actual movie or episode being saved.

Downloads use a foreground service and private app storage. Poster artwork is also saved locally; older downloads fill in missing artwork when online. They survive app restarts, can be deleted individually, and are removed if Yummy is uninstalled. Offline playback has no network fallback. This first version supports finite HLS videos exposed by Catalog Service; embedded webpage providers and live IPTV are not download sources.

## DNS

If TMDB fails to load because of your network's DNS, open **Settings → General → Connection** in an Android build and enable **Use Cloudflare DNS for TMDB**. It applies immediately to discovery and poster images inside Yummy, and stays enabled after restarting. No root, VPN setup, or changes to Android settings are needed.

The option is off by default. It uses Cloudflare DNS-over-HTTPS for `api.themoviedb.org` and `image.tmdb.org`; if Cloudflare cannot resolve a name, it tries device DNS. It cannot fix every network restriction. Use **Test connection** in General to check TMDB access.

Desktop tries its regular connection first and automatically retries TMDB requests and artwork through Cloudflare DNS when that connection fails. **Test connection** uses the same path as browsing. The Android switch requires an Android build with the native module.

## Privacy

Yummy has **no backend**. TMDB credentials, IPTV playlists/channels, favorites, and stream-disclaimer acceptance stay on this device (AsyncStorage). The Android DNS flag stays in native SharedPreferences so it can be applied before networking starts. Offline media and its Media3 index stay in private app storage. Network traffic goes to the third-party APIs you use (TMDB, IPTV playlists, manga sources, stream embeds and download sources), plus Cloudflare for TMDB DNS lookups when enabled on Android or needed on desktop.

## Software updates

Open **More > Settings > About > Software updates** to check, download, or install. Yummy also checks in the background and shows a link on Home when an update is available. Android keeps downloading if you leave the screen. When you install, Android asks for confirmation and may ask you to allow installs from Yummy the first time.

### Publishing update assets

- Keep `package.json` and `app.json` on the same `X.Y.Z` version and use a stable `vX.Y.Z` GitHub release. Increase `android.versionCode` on each Android release and sign with the same Android release key as the installations you want to update.
- Upload the generated `yummy-vX.Y.Z-<abi>-release.apk` files and the universal APK. Yummy uses GitHub's SHA-256 digest for the selected asset and checks the APK's package, version, and signing certificate against the installed app.
- On Windows, use the Tauri updater key pair. Set `YUMMY_UPDATER_PUBLIC_KEY` to the public key contents and `TAURI_SIGNING_PRIVATE_KEY` to the private key or its path. Set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has a password. For a new channel, generate and back up the key with `npx tauri signer generate --write-keys <private-key-path>` outside this repository. Reuse that key across releases.
- Run `npm run tauri:build:update` on Windows. To include release notes in the updater, pass a Markdown file with `npm run tauri:build:update -- <notes-file>`. Upload the installer, its `.sig`, and `latest.json` from `src-tauri/target/release/bundle/nsis/`. Keep the installer filename that the script puts in `latest.json`.
- Stage the files for both platforms before publishing the draft as the latest stable release. The signed desktop updater reads `latest.json` from that release. Verify an upgrade from the previously published build on each platform before publishing. Existing installations need to install the first updater-enabled build through the previous GitHub download flow.

## Commands

| Command | Description |
| --- | --- |
| `npm start` | Expo dev server |
| `npm run android` / `ios` / `web` | Platform targets |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Typecheck |
| `./gradlew :yummy-tmdb-dns:testReleaseUnitTest` (from `android/`) | Native TMDB DNS resolver tests |
| `./gradlew :yummy-downloads:connectedReleaseAndroidTest` (from `android/`) | Download/track-selection/cache-only playback tests on a connected Android device (public sample media) |

---

Built by [kunalkcube](https://github.com/kunalkcube) · Licensed under [MIT](./LICENSE)
