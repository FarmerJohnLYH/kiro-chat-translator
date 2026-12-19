#!/usr/bin/env bash
# Isolated GitHub Linux runner. Only pinned upstream archives are executed.
set -euo pipefail
case "$1" in 4b|8b) variant=$1 ;; *) exit 2 ;; esac
work=$(mktemp -d "$RUNNER_TEMP/model.XXXXXXXX")
echo "WORK=$work" >> "$GITHUB_ENV"
mkdir -p "$work/release" "$work/runtime" "$work/models"
df -h "$work"
cp scripts/qwen/Modelfile "$work/"
export OLLAMA_MODELS="$work/models" OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_HOST=127.0.0.1:11434
python3 scripts/qwen/prepare.py fetch "$variant" "$work" &
fetch=$!
curl -fLsS --retry 4 -o "$work/runtime.tar.zst" https://github.com/ollama/ollama/releases/download/v0.40.24/ollama-linux-amd64.tar.zst
echo "0c19ca9dd31b1c942442ddbe2eb901a9961ee55d127e3d0828f34cb4beef2245  $work/runtime.tar.zst" | sha256sum --check
tar --zstd -xf "$work/runtime.tar.zst" --exclude='*cuda*' --exclude='*rocm*' --exclude='*vulkan*' -C "$work/runtime"
rm "$work/runtime.tar.zst"
export PATH="$work/runtime/bin:$PATH"
ollama serve >"$work/ollama.log" 2>&1 &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true' EXIT
curl -fsS --retry-connrefused --retry 6 localhost:11434/api/version
curl -fLsS --retry 4 -o "$work/live.vsix" 'https://open-vsx.org/api/YuanhaoLiu/kiro-chat-translator/1.6.1/file/YuanhaoLiu.kiro-chat-translator-1.6.1.vsix'
echo "3a5c4aeb4a5827aa6d1322ff4eb9546b1ea0c95bbae1c6ab31842f1acb2f97f6  $work/live.vsix" | sha256sum --check
unzip -q "$work/live.vsix" extension/offline/worker.cjs extension/package.json -d "$work"
wait "$fetch"
if ! (cd "$work" && ollama create "qwen3:$variant" -f Modelfile >create.log 2>&1); then tail -c 900 "$work/create.log"; exit 1; fi
ollama list
ollama show "qwen3:$variant" --modelfile | grep '^FROM ' | head -c 220
report="$work/release/qwen3-$variant-tests.json"
node scripts/qwen/verify-ollama.cjs "qwen${variant%b}" "$report" "$work/extension" || {
    if [ -f "$report" ]; then jq '{failures, cases:[.cases[] | {id,mode,translation,checks,error}]}' "$report"; fi
    tail -n 12 "$work/ollama.log"
    exit 1
}
jq '.cases[] | {id,mode,firstHanMs,fullMs,translation}' "$report"
kill "$daemon" || true
wait "$daemon" || true
trap - EXIT
rm -rf "$work/models"
python3 scripts/qwen/prepare.py split "$variant" "$work"
