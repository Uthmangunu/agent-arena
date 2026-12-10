from base64 import urlsafe_b64encode
from dataclasses import dataclass
from hashlib import sha256
from json import dumps
from secrets import compare_digest, token_urlsafe
from time import monotonic
from urllib.parse import urlencode

import httpx

from fastapi import Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

from .providers import OpenRouter, ROUTER

COOKIE = "arena_openrouter_state"
LIFETIME = 600


@dataclass
class Authorization:
    verifier: str | None
    expires: float
    draft: dict | None


class ConnectInput(BaseModel):
    draft: dict | None = None


def register_oauth(app):
    pending: dict[str, Authorization] = {}

    def clean_pending():
        now = monotonic()
        for state in [key for key, value in pending.items() if value.expires <= now]:
            del pending[state]

    @app.post("/api/connection/authorize")
    async def authorize(request: Request, body: ConnectInput):
        if body.draft and len(dumps(body.draft)) > 500_000:
            return JSONResponse({"detail": "Save this large scenario before connecting OpenRouter."}, status_code=422)
        clean_pending()
        old_state = request.cookies.get(COOKIE)
        if old_state:
            pending.pop(old_state, None)
        if len(pending) >= 32:
            return JSONResponse({"detail": "Too many pending connections. Try again shortly."}, status_code=429)
        state = token_urlsafe(32)
        verifier = token_urlsafe(48)
        challenge = urlsafe_b64encode(sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        pending[state] = Authorization(verifier, monotonic() + LIFETIME, body.draft)
        callback = str(request.url_for("oauth_callback").include_query_params(state=state))
        url = "https://openrouter.ai/auth?" + urlencode({
            "callback_url": callback, "code_challenge": challenge, "code_challenge_method": "S256",
            "key_label": "Agent Arena",
        })
        response = JSONResponse({"url": url})
        response.set_cookie(COOKIE, state, max_age=LIFETIME, httponly=True,
                            samesite="lax", secure=request.url.scheme == "https", path="/api/connection")
        return response

    @app.get("/api/connection/callback", name="oauth_callback")
    async def callback(request: Request, state: str = "", code: str = "", error: str = ""):
        clean_pending()
        cookie = request.cookies.get(COOKIE, "")
        item = pending.get(cookie)
        if not state.isascii() or not cookie.isascii() or not compare_digest(state, cookie) or not item or not item.verifier:
            return RedirectResponse("/?connection=invalid", status_code=303)
        verifier = item.verifier
        item.verifier = None
        if error or not code or len(code) > 2048:
            return RedirectResponse("/?connection=cancelled", status_code=303)
        try:
            response = await app.state.client.post(f"{ROUTER}/auth/keys", json={
                "code": code, "code_verifier": verifier, "code_challenge_method": "S256",
            })
            response.raise_for_status()
            key = response.json()["key"]
            if not isinstance(key, str) or not key.strip():
                raise ValueError("Missing provider key")
        except (ValueError, KeyError, TypeError, httpx.HTTPError):
            return RedirectResponse("/?connection=failed", status_code=303)
        app.state.router = OpenRouter(app.state.client, key)
        return RedirectResponse("/?connection=connected", status_code=303)

    @app.post("/api/connection/restore")
    async def restore(request: Request):
        clean_pending()
        state = request.cookies.get(COOKIE, "")
        item = pending.get(state)
        draft = None
        if item and item.verifier is None:
            draft = pending.pop(state).draft
        response = JSONResponse({"draft": draft, "connected": bool(app.state.router.key)})
        response.delete_cookie(COOKIE, path="/api/connection")
        return response
