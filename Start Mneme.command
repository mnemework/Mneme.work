#!/bin/bash
cd "$(dirname "$0")" || exit 1
PORT=8080
# If an older Mneme server (server.py) is still running on this port, stop it so the new version is served.
for PID in $(lsof -ti tcp:$PORT -sTCP:LISTEN 2>/dev/null); do
  if ps -p "$PID" -o command= | grep -q "server.py"; then kill "$PID" 2>/dev/null; sleep 0.5; fi
done
echo "Starting Mneme at http://localhost:$PORT"
echo "Open that address in Chrome or Brave, where Phantom or Solflare is installed."
echo "Leave this window open while you use Mneme. Close it to stop."
( sleep 1; open "http://localhost:$PORT" ) &
python3 server.py "$PORT"
