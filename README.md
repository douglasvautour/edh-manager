# EDH Manager

A phone-first web app (PWA) for managing a Magic: The Gathering collection and Commander decks.
Card data and images come from [Scryfall](https://scryfall.com).

## Put it on GitHub Pages

1. Create a new repository on GitHub (for example `edh-manager`).
2. Click **Add file → Upload files** and drag in *everything inside this folder* (index.html, sw.js, manifest.webmanifest and the css, js and icons folders), then commit.
3. Go to **Settings → Pages**, set **Source** to *Deploy from a branch*, branch `main`, folder `/ (root)`, and save.
4. After a minute the app is at `https://<your-username>.github.io/edh-manager/`.

## Install on iPhone

Open the address in Safari → **Share → Add to Home Screen**, then open it from the Home Screen icon.
On first launch it downloads the card data from Scryfall (use Wi-Fi). After that it works offline.

## Updating the app

When you upload changed files, also change `VERSION` at the top of `sw.js` (for example `v1` → `v2`)
so phones pick up the new version, and set the same number in `js/version.js` (shown at the bottom of Settings). Close and reopen the app twice to see it.

## Your data

Your collection and decks are stored only on the device. Use **Settings → Back up everything** regularly.
