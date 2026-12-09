#!/bin/sh
# Regenerates bench/fixtures: the .wav files with macOS text-to-speech (16 kHz mono PCM16),
# and clip.mp4 with ffmpeg.
set -eu

out="$(dirname "$0")/../bench/fixtures"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

make_fixture() {
  name="$1"
  text="$2"
  printf '%s\n' "$text" > "$out/$name.txt"
  say -o "$tmp/$name.aiff" "$text"
  afconvert -f WAVE -d LEI16@16000 -c 1 "$tmp/$name.aiff" "$out/$name.wav"
}

make_fixture hello "Um, so hello world, this is a test of the mockingbird dictation pipeline."
make_fixture short "Yes please."

# Two seconds of test pattern and a tone, for tests that need a real video.
ffmpeg -nostdin -y -loglevel error -f lavfi -i testsrc=duration=2:size=64x36:rate=5 \
  -f lavfi -i sine=frequency=440:duration=2 -pix_fmt yuv420p -c:v libx264 -c:a aac -b:a 16k \
  -shortest "$out/clip.mp4"
