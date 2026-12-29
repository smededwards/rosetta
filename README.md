# Rosetta

[![Powered by Supadata](https://supadata.ai/badge/powered-by-supadata-light.svg)](https://supadata.ai/r/QF0PXR7W)

Rosetta is a local library for transcribing public Facebook and YouTube videos. It downloads audio with yt-dlp and transcribes it on your computer with Whisper.cpp. Local transcription uses no Supadata credits.

## Set up

You need Node.js, Python 3, Git, CMake and the macOS command line developer tools. Run the following from the project directory to install the isolated tools and download the multilingual Whisper base model.

~~~sh
bash scripts/setup-local.sh
npm start
~~~

Open <http://localhost:3000>. Setup downloads the model and builds Whisper.cpp for your machine. Python 3.14 is preferred when available. To use another interpreter, set `PYTHON` to its executable when running setup.

## Use the library

1. Paste links, or choose a `.txt` or `.md` file containing links, then select **Add to library**.
2. Select **Transcribe all** to process waiting videos sequentially, or **Transcribe next** for one video. Failed videos are marked and the batch continues. You can retry failures individually.
3. Open a completed transcript to copy it or download it as Markdown. **Export Markdown** downloads all completed transcripts as one `.md` file.

The library is saved in `data/library.json` on this computer. Duplicate links are skipped. If Rosetta stops during processing, the video returns to the waiting list.

Some public videos cannot be downloaded by yt-dlp as platforms change. Failed links can be retried locally or sent to Supadata using the explicit fallback button. This fallback requires `SUPADATA_API_KEY` in `.env` and uses credits. Copy `.env.example` to `.env` to configure it.

Run `node --test` for URL validation and batch queue checks.
