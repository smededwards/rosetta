#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
python="${PYTHON:-$(command -v python3.14 || command -v python3)}"
for tool in git cmake curl shasum; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
"$python" -m venv .venv
.venv/bin/python -m pip install --upgrade 'yt-dlp[default]' imageio-ffmpeg
git init -q "$work/whisper"
git -C "$work/whisper" fetch -q --depth 1 https://github.com/ggml-org/whisper.cpp.git c331e9ca30b539cb5104150cabd654b6d6cd011c
git -C "$work/whisper" checkout -q FETCH_HEAD
cmake -S "$work/whisper" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_OPENMP=OFF -DWHISPER_BUILD_TESTS=OFF
cmake --build "$work/build" --config Release --target whisper-cli -j 4
mkdir -p .local/bin .models
cp "$work/build/bin/whisper-cli" .local/bin/whisper-cli
curl -fsSL --retry 3 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -o "$work/model.bin"
echo "465707469ff3a37a2b9b8d8f89f2f99de7299dac  $work/model.bin" | shasum -a 1 -c -
cp "$work/model.bin" .models/ggml-base.bin
echo "Local Whisper tools are ready in $root"
