#!/usr/bin/env bash
# Turns the raw recording into demo/out/verichainx-sol-demo.mp4, playing the agent's wait at 8x.
set -euo pipefail
cd "$(dirname "$0")/out"
raw="$(find raw -name video.webm | head -1)"
read -r a b < <(python3 -c 'import json;m=json.load(open("marks.json"));print(m["askStart"]+4, m["askEnd"]-1)')
ffmpeg -v error -y -i "$raw" -filter_complex \
  "[0:v]trim=0:$a,setpts=PTS-STARTPTS[x];[0:v]trim=$a:$b,setpts=(PTS-STARTPTS)/8[y];[0:v]trim=start=$b,setpts=PTS-STARTPTS[z];[x][y][z]concat=n=3:v=1[v]" \
  -map "[v]" -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart verichainx-sol-demo.mp4
ffprobe -v error -show_entries format=duration -of csv=p=0 verichainx-sol-demo.mp4
