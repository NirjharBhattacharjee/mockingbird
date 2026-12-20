#!/bin/sh
# Regenerates bench/fixtures: the .wav files with macOS text-to-speech (16 kHz mono PCM16),
# and clip.mp4 and the colour tab's calibration clips with ffmpeg.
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

# The colour tab's calibration clips (apps/web/src/components/colour/decode.ts): one flat
# colour, YUV 150/170/170, tagged full range and BT.601, in the H.264 stream only and also
# in the MP4's colr box. setparams keeps ffmpeg from converting the values to the tags.
assets="$(dirname "$0")/../apps/web/src/assets"
for kind in stream box; do
  tags="range=pc:colorspace=smpte170m"
  [ "$kind" = box ] && tags="$tags:color_primaries=bt709:color_trc=bt709"
  ffmpeg -nostdin -y -loglevel error \
    -f lavfi -i "nullsrc=s=1920x1080:r=2:d=1,format=yuv420p,geq=lum=150:cb=170:cr=170,setparams=$tags" \
    -c:v libx264 -preset veryslow -crf 10 -tune stillimage -movflags +faststart \
    "$assets/calibrate-$kind.mp4"
done
