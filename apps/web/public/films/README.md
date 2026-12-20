# Films on the start page

A chain's film (made with `video/pwa`, see its README) is shown on the start page when its files are here at build time:

| File | What |
|---|---|
| `<chain>-de.mp4`, `<chain>-en.mp4` | the film per language, e.g. `filecoin-pay-de.mp4`; the chain's id as in `?chain=<id>` |
| `<chain>-de.vtt`, `<chain>-en.vtt` | its captions |
| `<chain>.jpg` | the still shown until the film plays |

The build names the films it finds (`data-films` on the button `#film-open`); without one the button stays hidden. The page shows the first film in its language; nothing of a film is loaded before the click, the service worker neither precaches nor caches it, and it is served from the page's own origin (no third party is asked).

A film shows a payer's public payments: publish only one whose payer agreed to be shown (`video/pwa/README.md`).

Web size, from the recorded film:

```bash
ffmpeg -i out/film/filecoin-pay-de.mp4 -vf scale=1280:-2 -c:v libx264 -crf 27 -preset slow -c:a aac -b:a 96k -movflags +faststart filecoin-pay-de.mp4
ffmpeg -i out/film/filecoin-pay-de.srt filecoin-pay-de.vtt
```
