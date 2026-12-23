# OpenCinema PWA frontend (first implementation)

This is a static, installable PWA shell for the OpenCinema importer repository.

## Preview

Publish the `site/` directory as the website root (for example with GitHub Pages). The app itself needs no application server or database. The browser loads WebTorrent from jsDelivr; WebTorrent peers must support WebRTC.

## Catalogue format

Edit `data/catalog.json`:

```json
{
  "movies": [
    {
      "title": "Example film",
      "year": 2024,
      "license": "CC BY 4.0",
      "poster_url": "",
      "magnet_uri": "magnet:?xt=urn:btih:...",
      "announce": []
    }
  ]
}
```

Only add a film after a human has verified the exact media file, video/audio/restoration rights, distribution scope, and source access permissions. Do not add Häxan or Big Buck Bunny from the current review queue: neither entry has passed every importer check. The empty catalogue is intentional.

## Current player capabilities

- WebTorrent browser client; chooses the first MP4/WebM/M4V/OGV file in the torrent.
- Attempts autoplay with sound and shows a **Play with sound** fallback if the browser blocks it.
- Playback seek, play/pause, volume, speed, fullscreen, and best-effort landscape orientation lock.
- Separate torrent progress, downloaded bytes, download speed, ETA, and peer count.
- Lists torrent subtitles in SRT and WebVTT formats; SRT is converted to WebVTT for browser playback.
- Uploads a subtitle file from the device (SRT or VTT, up to 5 MB).
- Customizes subtitle size, colour, background, opacity, and font.
- Groups playback speed, available video versions, subtitles, and subtitle appearance under one settings gear.
- The service worker refreshes the catalogue from the network first and keeps the latest successful copy as an offline fallback.

## Known limitations

- WebTorrent requires WebRTC-capable peers. Ordinary BitTorrent peers are not enough.
- Browser autoplay with sound, fullscreen, and orientation lock are controlled by browser/device policy.
- A single file cannot switch quality. Multiple authorized encodes and a variant selector are needed.
- Embedded subtitle discovery and robust media compatibility checks remain future tasks.
- The service worker caches the app shell, not movies or torrent data.

## Safety and rights

The frontend does not scrape, download, mirror, or approve movies. Only publish catalogue entries after the existing rights-review workflow has cleared the exact file and intended distribution.
