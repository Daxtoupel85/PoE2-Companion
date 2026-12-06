#!/usr/bin/env bash
# Lance la demo headless du moteur (Linux ou WSL).
# Compile LuaJIT et lua-utf8 dans scripts/.deps au premier lancement.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEPS="$ROOT/scripts/.deps"
mkdir -p "$DEPS"

if [ ! -x "$DEPS/LuaJIT/src/luajit" ]; then
  echo "Compilation de LuaJIT..."
  git clone -q https://github.com/LuaJIT/LuaJIT "$DEPS/LuaJIT"
  make -C "$DEPS/LuaJIT" -j"$(nproc)" >/dev/null
fi

if [ ! -f "$DEPS/lua-utf8.so" ]; then
  echo "Compilation de lua-utf8..."
  git clone -q --depth 1 https://github.com/starwing/luautf8 "$DEPS/luautf8"
  gcc -O2 -shared -fPIC -I"$DEPS/LuaJIT/src" "$DEPS/luautf8/lutf8lib.c" -o "$DEPS/lua-utf8.so"
fi

cd "$ROOT/engine/src"
LUA_PATH="../runtime/lua/?.lua;../runtime/lua/?/init.lua;./?.lua" \
LUA_CPATH="$DEPS/?.so" \
  "$DEPS/LuaJIT/src/luajit" "$ROOT/scripts/headless_demo.lua" </dev/null 2>&1 | grep -vE "^(Loading|missing node)"
