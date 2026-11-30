"""Vercel Python Serverless Entrypoint for PolyRealms (polyrealms.just-developer.online)."""

import os

os.environ.setdefault("POLYREALMS_ONLINE_ONLY", "1")

from backend.main import app  # noqa: E402, F401
