"""Supabase Postgres + Realtime Broadcast Cloud Store for Option A (Vercel + Supabase).

Automatically uses Supabase PostgREST + Realtime Broadcast when `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_KEY`) are configured, with a seamless local
JSON/memory fallback for offline development and automated unit tests.
"""

from __future__ import annotations

import json
import os
import random
import string
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional


def _generate_recovery_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "PR-" + "".join(random.choice(alphabet) for _ in range(6))


class CloudStore:
    def __init__(self, local_file: Optional[str] = None) -> None:
        self.supabase_url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
        self.service_key = (
            os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.environ.get("SUPABASE_SECRET_KEY", "").strip()
            or os.environ.get("SUPABASE_KEY", "").strip()
            or os.environ.get("SUPABASE_ANON_KEY", "").strip()
        )
        self.anon_key = (
            os.environ.get("SUPABASE_ANON_KEY", "").strip()
            or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "").strip()
        )
        self.local_path = Path(
            local_file
            or os.environ.get("POLYREALMS_LOCAL_DB", "/tmp/polyrealms_cloud_state.json")
        )
        self._mem: Dict[str, Dict[str, Any]] = {
            "sessions": {},
            "rooms": {},
            "matches": {},
        }
        if not self.is_supabase_configured:
            self._load_local()

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.service_key)

    # ------------------------------------------------------------------
    # Local Fallback Storage (for offline dev & unit tests)
    # ------------------------------------------------------------------
    def _load_local(self) -> None:
        try:
            if self.local_path.exists():
                raw = json.loads(self.local_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    self._mem["sessions"] = raw.get("sessions", {})
                    self._mem["rooms"] = raw.get("rooms", {})
                    self._mem["matches"] = raw.get("matches", {})
        except Exception:
            pass

    def _save_local(self) -> None:
        try:
            self.local_path.parent.mkdir(parents=True, exist_ok=True)
            self.local_path.write_text(json.dumps(self._mem), encoding="utf-8")
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Supabase PostgREST + Realtime Broadcast Helpers
    # ------------------------------------------------------------------
    def _rest_request(
        self,
        method: str,
        table: str,
        query: str = "",
        body: Optional[Any] = None,
        prefer: str = "return=representation",
    ) -> Any:
        url = f"{self.supabase_url}/rest/v1/{table}"
        if query:
            url = f"{url}?{query}"

        headers = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
            "Content-Type": "application/json",
            "Prefer": prefer,
        }
        data_bytes = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=8.0) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"Supabase {method} {table} failed ({exc.code}): {err_body}") from exc

    def broadcast_room_event(
        self, room_code: str, event: str, payload: Dict[str, Any]
    ) -> None:
        """Push an instant WebSocket notification to all browsers in `room_code` via Supabase Realtime!"""
        if not self.is_supabase_configured:
            return
        url = f"{self.supabase_url}/realtime/v1/api/broadcast"
        body = {
            "messages": [
                {
                    "topic": f"polyrealms_{room_code.upper()}",
                    "event": event,
                    "payload": payload,
                }
            ]
        }
        headers = {
            "apikey": self.service_key,
            "Authorization": f"Bearer {self.service_key}",
            "Content-Type": "application/json",
        }
        req = urllib.request.Request(
            url, data=json.dumps(body).encode("utf-8"), headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=3.0):
                pass
        except Exception:
            # Broadcast is a fast push hint; clients also sync cleanly via HTTP
            pass

    # ------------------------------------------------------------------
    # Player Sessions & Cross-Device Recovery Codes
    # ------------------------------------------------------------------
    def get_session_by_token(self, token: str) -> Optional[Dict[str, Any]]:
        if not token:
            return None
        if self.is_supabase_configured:
            q = f"token=eq.{urllib.parse.quote(token)}&limit=1"
            rows = self._rest_request("GET", "polyrealms_sessions", q)
            return rows[0] if rows else None
        return self._mem["sessions"].get(token)

    def get_session_by_recovery_code(self, recovery_code: str) -> Optional[Dict[str, Any]]:
        clean = recovery_code.strip().upper()
        if not clean:
            return None
        if self.is_supabase_configured:
            q = f"recovery_code=eq.{urllib.parse.quote(clean)}&limit=1"
            rows = self._rest_request("GET", "polyrealms_sessions", q)
            return rows[0] if rows else None
        for sess in self._mem["sessions"].values():
            if sess.get("recovery_code", "").upper() == clean:
                return sess
        return None

    def upsert_session(self, session_dict: Dict[str, Any]) -> Dict[str, Any]:
        row = dict(session_dict)
        if not row.get("recovery_code"):
            row["recovery_code"] = _generate_recovery_code()
        row["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        if self.is_supabase_configured:
            res = self._rest_request(
                "POST",
                "polyrealms_sessions",
                query="on_conflict=token",
                body=row,
                prefer="resolution=merge-duplicates,return=representation",
            )
            return res[0] if isinstance(res, list) and res else row

        self._mem["sessions"][row["token"]] = row
        self._save_local()
        return row

    # ------------------------------------------------------------------
    # Online Rooms
    # ------------------------------------------------------------------
    def get_room(self, room_code: str) -> Optional[Dict[str, Any]]:
        code = room_code.strip().upper()
        if self.is_supabase_configured:
            q = f"room_code=eq.{urllib.parse.quote(code)}&limit=1"
            rows = self._rest_request("GET", "polyrealms_rooms", q)
            return rows[0] if rows else None
        return self._mem["rooms"].get(code)

    def upsert_room(self, room_dict: Dict[str, Any]) -> Dict[str, Any]:
        row = dict(room_dict)
        row["room_code"] = row["room_code"].strip().upper()
        row["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        if self.is_supabase_configured:
            res = self._rest_request(
                "POST",
                "polyrealms_rooms",
                query="on_conflict=room_code",
                body=row,
                prefer="resolution=merge-duplicates,return=representation",
            )
            return res[0] if isinstance(res, list) and res else row

        self._mem["rooms"][row["room_code"]] = row
        self._save_local()
        return row

    # ------------------------------------------------------------------
    # Saved & Active Matches (Continue Mode Persistence)
    # ------------------------------------------------------------------
    def list_matches_for_room(self, room_code: str) -> List[Dict[str, Any]]:
        code = room_code.strip().upper()
        if self.is_supabase_configured:
            q = (
                f"room_code=eq.{urllib.parse.quote(code)}"
                "&select=id,room_code,number,creator_faction_id,mode,map_size,map_shape,ai_count,status,cycle,last_tick_epoch,snapshot,created_at,updated_at"
                "&order=number.desc&limit=20"
            )
            rows = self._rest_request("GET", "polyrealms_matches", q)
            return rows or []
        matches = [
            m for m in self._mem["matches"].values() if m.get("room_code") == code
        ]
        matches.sort(key=lambda m: m.get("number", 0), reverse=True)
        return matches[:20]

    def get_match(self, match_id: str) -> Optional[Dict[str, Any]]:
        if not match_id:
            return None
        if self.is_supabase_configured:
            q = f"id=eq.{urllib.parse.quote(match_id)}&limit=1"
            rows = self._rest_request("GET", "polyrealms_matches", q)
            return rows[0] if rows else None
        return self._mem["matches"].get(match_id)

    def upsert_match(self, match_dict: Dict[str, Any]) -> Dict[str, Any]:
        row = dict(match_dict)
        row["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

        if self.is_supabase_configured:
            res = self._rest_request(
                "POST",
                "polyrealms_matches",
                query="on_conflict=id",
                body=row,
                prefer="resolution=merge-duplicates,return=representation",
            )
            return res[0] if isinstance(res, list) and res else row

        self._mem["matches"][row["id"]] = row
        self._save_local()
        return row

    def delete_match(self, match_id: str) -> None:
        if self.is_supabase_configured:
            q = f"id=eq.{urllib.parse.quote(match_id)}"
            self._rest_request("DELETE", "polyrealms_matches", q, prefer="return=minimal")
            return
        self._mem["matches"].pop(match_id, None)
        self._save_local()
