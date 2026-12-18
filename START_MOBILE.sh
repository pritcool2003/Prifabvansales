#!/bin/bash

set -e

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "Vansales local start"
echo
echo "Open two terminals and run:"
echo
echo "Terminal 1 - API server"
echo "  cd \"$ROOT_DIR\""
echo "  npm run server"
echo
echo "Terminal 2 - mobile web preview"
echo "  cd \"$ROOT_DIR/mobile-app\""
echo "  npm run web"
echo
echo "URLs:"
echo "  API server:         http://localhost:3001"
echo "  Mobile web preview: http://localhost:3002"
echo
echo "For full native offline behavior, use a custom dev client or native build."
