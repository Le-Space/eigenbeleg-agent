# Chain films of the web page

One short film per chain, in German and in English: what the page makes for a payment that comes with no invoice, shown on the chain's link (`?chain=<id>`, [web-ui.md](../../docs/web-ui.md#a-link-per-chain)). They are recorded by Playwright with Belege's [video-kit](https://github.com/Le-Space/belege/tree/main/packages/video-kit), so a film is made again whenever the page changes.

| Part | What it shows |
|---|---|
| Opening card | Le Space eigenbeleg, the chain's topic |
| Card "The gap" | paid on chain, no invoice; the data is public, the company made up |
| `explorer` | the payer's payments on the chain's public explorer |
| `app` | the chain's link opened (the chain already chosen), the address, the month and the issuer typed in, the documents made |
| `statement`, `receipt` | the statement and the self-issued receipt the page made, page by page |
| `csv` | the CSV, as a spreadsheet shows it |
| `subscribe` | the paid subscription |
| Closing card | the link and its QR |

## The data

**Real and public:** the payer's address and its payments on the chain. Which payer and which month a film shows is set on the machine that records, in `demo.local.json` (not in git; the shape is in `demo.example.json`), or with `DEMO_ADDRESS` and `DEMO_MONTH`. Choose an address whose owner agrees to be shown, or one a project publishes for demos; never one of a person who did not.

**Made up:** the issuer on the receipt (Wolkenfabrik Hosting GmbH, Musterstraße 1). The film says so.

What the page reads from the chain's sources and the rate sources is recorded once into `out/har/<chain>-<month>.har` and played back on every later take: each take shows the same data, and no source is asked again. `--fresh` records anew. The page itself is the live one.

## Recording

```bash
# a dry run: macOS's voice for the timing
VIDEO_KIT=~/Projects/belege/packages/video-kit DEMO_VOICE=say node video/pwa/record.mjs --chain filecoin-pay --lang en

# the film: ElevenLabs (George in English, Marc Philipp in German), its key in the macOS keychain (service "elevenlabs")
VIDEO_KIT=~/Projects/belege/packages/video-kit node video/pwa/record.mjs --chain filecoin-pay --lang en
VIDEO_KIT=~/Projects/belege/packages/video-kit node video/pwa/record.mjs --chain filecoin-pay --lang de

# a local build of the page under its own address, before it is released
VIDEO_KIT=~/Projects/belege/packages/video-kit node video/pwa/record.mjs --chain filecoin-pay --lang en --web apps/web/dist

# re-record some parts and join the film again
VIDEO_KIT=~/Projects/belege/packages/video-kit node video/pwa/record.mjs --chain filecoin-pay --lang en --only app,statement
```

- `lines.mjs` holds what each film says, per chain and language. A changed line is spoken anew; the narrator keeps every line under the hash of its words in `out/voice/`, so a take with the same words costs nothing.
- `brand.mjs`: the cards (Le Space's signet, the wordmark, Belege's night palette, Sora from Belege's checkout) and the narrator per language.
- `pages/doc.html` shows a document's pages (PNG, from the PDF by `pdftoppm`), `pages/csv.html` the CSV; every cell is set as text.
- `VIDEO_KIT` is a checkout of `packages/video-kit` with its `node_modules` (`pnpm install` in Belege): its patched Playwright records sharp text. ffmpeg, pdftoppm and qrencode on the PATH.

Output in `video/pwa/out/` (not in git): `film/<chain>-<lang>.mp4` and `.srt`; the documents of the last take in `docs/<chain>-<lang>/`.

A new chain: its texts in `lines.mjs`, its explorer in the `explorer` scene of `record.mjs`, its payer in `demo.local.json`.
