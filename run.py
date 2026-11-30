"""Launcher for the PolyRealms LAN Server."""

import argparse
import uvicorn
from backend.main import game_server


def main() -> None:
    parser = argparse.ArgumentParser(description="Start PolyRealms LAN Strategy Server")
    parser.add_argument("--host", default="0.0.0.0", help="Bind host (default: 0.0.0.0 for LAN)")
    parser.add_argument("--port", type=int, default=8000, help="Port (default: 8000)")
    args = parser.parse_args()

    game_server.port = args.port
    uvicorn.run("backend.main:app", host=args.host, port=args.port, reload=False)


if __name__ == "__main__":
    main()
