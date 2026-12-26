#!/usr/bin/env bash
set -euo pipefail

version="${1:?version required}"
out_dir="${2:?output directory required}"

if [[ "$version" != "$(node -p 'require("./package.json").version')" ]]; then
  echo "Version must match package.json" >&2
  exit 1
fi

sdk_version="$(node -p "require('./package.json').dependencies['@anthropic-ai/claude-agent-sdk']")"
mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"

platforms=(
  "darwin-arm64|bun-darwin-arm64|@anthropic-ai/claude-agent-sdk-darwin-arm64|claude-agent-acp|claude"
  "darwin-x64|bun-darwin-x64|@anthropic-ai/claude-agent-sdk-darwin-x64|claude-agent-acp|claude"
  "linux-arm64|bun-linux-arm64|@anthropic-ai/claude-agent-sdk-linux-arm64|claude-agent-acp|claude"
  "linux-x64|bun-linux-x64|@anthropic-ai/claude-agent-sdk-linux-x64|claude-agent-acp|claude"
  "win32-arm64|bun-windows-arm64|@anthropic-ai/claude-agent-sdk-win32-arm64|claude-agent-acp.exe|claude.exe"
  "win32-x64|bun-windows-x64|@anthropic-ai/claude-agent-sdk-win32-x64|claude-agent-acp.exe|claude.exe"
)

npm run build

tmp="$(mktemp -d "$out_dir/.build-XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

for item in "${platforms[@]}"; do
  IFS="|" read -r platform bun_target sdk_package adapter_binary sdk_binary <<< "$item"
  work="$tmp/$platform"
  mkdir -p "$work"

  bun build ./src/binary-entry.ts --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig --target="$bun_target" --outfile "$work/$adapter_binary"

  pack_file="$(cd "$work" && npm pack --loglevel=error --ignore-scripts "${sdk_package}@${sdk_version}")"
  integrity="$(node -p 'require("./package-lock.json").packages["node_modules/" + process.argv[1]].integrity' "$sdk_package")"
  if [[ "sha512-$(openssl dgst -sha512 -binary < "$work/$pack_file" | openssl base64 -A)" != "$integrity" ]]; then
    echo "Runtime integrity mismatch for $sdk_package" >&2
    exit 1
  fi
  tar -xzf "$work/$pack_file" -C "$work" "package/$sdk_binary"
  mv "$work/package/$sdk_binary" "$work/$sdk_binary"
  rm -rf "$work/package" "$work/$pack_file"

  chmod +x "$work/$adapter_binary" "$work/$sdk_binary"
  if [[ "$platform" == darwin-* ]]; then
    codesign --force --sign - "$work/$adapter_binary"
    codesign --verify --strict --verbose=2 "$work/$adapter_binary" "$work/$sdk_binary"
    case "$platform:$(uname -m)" in
      darwin-arm64:arm64|darwin-x64:x86_64)
        "$work/$adapter_binary" --version
        "$work/$sdk_binary" --version
        ;;
    esac
  fi
  COPYFILE_DISABLE=1 tar --format ustar --uid 0 --gid 0 --uname root --gname root -C "$work" -czf "$out_dir/claude-agent-acp-${version}-${platform}.tar.gz" "$adapter_binary" "$sdk_binary"
done
