#!/usr/bin/env bash
# One-command local startup for the fixture-driven demo (Phase A).
# No audio capture, no whisper.cpp, no Ollama, no network calls - it replays
# a canned transcript and runs the real routing/retrieval/privacy logic
# against the sample Vantagee documents in fixtures/docs.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_DIR="$SCRIPT_DIR/../service"

cd "$SERVICE_DIR"

if [ ! -d node_modules ]; then
  echo "Installing service dependencies (first run only)..."
  npm install
fi

echo ""
echo "Starting Meet Copilot local service in FIXTURE/DEMO mode."
echo "This is simulated data for the demo - not a real call."
echo ""
echo "Next steps:"
echo "  1. Open chrome://extensions, enable Developer mode, click 'Load unpacked',"
echo "     and select: $SCRIPT_DIR/../extension"
echo "  2. Open https://meet.google.com/ in a tab (the pre-join screen is fine for the demo)."
echo "  3. Click the Meet Copilot extension icon to open the side panel."
echo "  4. Paste the auth token printed below into the panel's Connection settings."
echo "  5. Check the transcription-consent box and click Start capture."
echo ""

exec npm run start:fixture
