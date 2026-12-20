#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${FALCON_REPO_URL:-https://github.com/new22000111-ux/FALCON.git}"
INSTALL_DIR="${FALCON_HOME:-$HOME/.falcon-agent}"

# Termux support: install launcher into $PREFIX/bin and use pure-Python requirements
# (avoids pydantic-core / maturin / rustup failure on Android aarch64 Python 3.14).
if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux/files/usr/bin" ]; then
  IS_TERMUX=1
  BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
  pkg install -y git python >/dev/null 2>&1 || true
else
  IS_TERMUX=0
  BIN_DIR="${HOME}/.local/bin"
fi

mkdir -p "$BIN_DIR"

if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" config core.fileMode false || true
  git -C "$INSTALL_DIR" -c core.fileMode=false pull --ff-only
elif [ -f "./python_backend/app.py" ]; then
  INSTALL_DIR="$(pwd)"
else
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

if [ "$IS_TERMUX" -eq 1 ]; then
  python3 -m pip install --upgrade pip >/dev/null 2>&1 || true
  python3 -m pip install --quiet -r "$INSTALL_DIR/python_backend/requirements-termux.txt"
else
  if [ ! -d "$INSTALL_DIR/.venv" ]; then
    python3 -m venv "$INSTALL_DIR/.venv"
  fi
  "$INSTALL_DIR/.venv/bin/pip" install --quiet -r "$INSTALL_DIR/python_backend/requirements.txt"
fi

if command -v cargo >/dev/null 2>&1 && [ -f "$INSTALL_DIR/rust_core/Cargo.toml" ]; then
  (cd "$INSTALL_DIR/rust_core" && cargo build --release) || true
fi

chmod +x "$INSTALL_DIR/bin/flacon"
ln -sf "$INSTALL_DIR/bin/flacon" "$BIN_DIR/flacon"
ln -sf "$INSTALL_DIR/bin/flacon" "$BIN_DIR/falcon"

echo "Installed flacon -> $BIN_DIR/flacon"
echo "Run: flacon          (terminal mode)"
echo "Run: flacon gateway  (server + browser)"
