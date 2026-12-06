# The Hedera demo film

The film for ETHGlobal Agentic Markets ([shot list](../docs/hedera-video.md)): a real buyer run against `eigenbeleg.eth`, the payment on HashScan, the statement it bought, the seller's public books and their HCS topic. About 2:50, 1920×1080, recorded by Playwright with Belege's [video-kit](https://github.com/Le-Space/belege/tree/main/packages/video-kit). Every account shown is a testnet account; the payer on the statement is made up.

The rules of the event forbid text-to-speech in the film: the voice is the builder's own, recorded line by line.

```bash
# 1. the real run: pays eigenbeleg.eth 1 HBAR on Hedera testnet (once)
node video/run.mjs --day 2026-12-05
pdftoppm -r 130 -png video/out/run/KA-*.pdf video/out/run/ka

# 2. the film, silent, each line held for its reading time
VIDEO_KIT=~/Projects/belege/packages/video-kit DEMO_VOICE=none node video/record.mjs

# 3. with the builder's voice: one file per line, video/takes/<id>.m4a
VIDEO_KIT=~/Projects/belege/packages/video-kit DEMO_VOICE=takes node video/record.mjs
```

- `run.mjs` runs the buyer agent from the ENS name alone; the buyer's account and key come from `.env` (`AGENT_HEDERA_ACCOUNT_ID`, `AGENT_HEDERA_KEY`), read by the agent itself, never printed. Its output is kept with timestamps in `out/run/transcript.json`, and the terminal scene replays it at the pace it came.
- `lines.mjs` holds every line of the film with its id. A take is `takes/<id>.m4a` (or `.wav`, `.aiff`, `.mp3`); silence at both ends is cut and the loudness is evened out. The scene waits for each take, so a slow or fast line moves the picture with it. A line without a take is held silent.
- `DEMO_CAPTIONS=0` leaves the caption bar out of the picture; the `.srt` is written either way. `--only ledger,topic` re-records some scenes and joins the film again.
- `VIDEO_KIT` is a checkout of `packages/video-kit` with its `node_modules` (`pnpm install` in Belege): its patched Playwright records sharp text.

Output in `video/out/film/` (not in git): `eigenbeleg-hedera.mp4`, `.srt`, and `eigenbeleg-hedera.script.txt`, the lines with their take ids and times.
