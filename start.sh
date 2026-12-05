#!/bin/sh
# Starts the shop. Run:  ./start.sh
# The first time it asks what you will sell. Press Ctrl+C to stop the shop.
cd "$(dirname "$0")" || exit 1

if command -v python3 >/dev/null 2>&1; then
    exec python3 app.py --open "$@"
elif command -v python >/dev/null 2>&1; then
    exec python app.py --open "$@"
fi

echo "Python was not found on this computer."
echo "Please install Python 3.8 or newer from https://www.python.org/downloads/"
exit 1
