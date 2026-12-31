"""
Sign-in for the mind map tool: Google, or a six-digit code sent by email.

There are no passwords. A signed-in browser holds a random token in a cookie
that scripts cannot read; only the token's fingerprint is stored. Signing in is
optional: a visitor without an account can still make maps, which then stay in
their own browser (frontend/js/mindmap-store.js).

Environment: GOOGLE_CLIENT_ID turns the Google button on. RESEND_API_KEY and
MAPS_MAIL_FROM turn email codes on. See backend/maps_vault.py for the rest.
"""

import hmac
import json
import os
import re
import secrets
import time
from typing import Any, Dict, Optional
from urllib.parse import urlparse

import jwt
import requests
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from backend import maps_vault as vault

router = APIRouter(prefix="/api/mindmap/account")

COOKIE = "__Host-maps"
SESSION_SECONDS = 90 * 86400
SHARED_SECONDS = 12 * 3600  # "This is a shared computer"
CODE_SECONDS = 600
CODE_TRIES = 5
CODES_PER_EMAIL = 5  # an hour
CODES_PER_NETWORK = 20  # an hour
CODES_PER_DAY = 90  # everyone together: the free email plan stops at 100

_EMAIL_RE = re.compile(r"^[^\s@<>\",;:\\]{1,64}@[^\s@<>\",;:\\]+\.[^\s@<>\",;:\\.]{2,}$")
_google_keys = jwt.PyJWKClient("https://www.googleapis.com/oauth2/v3/certs", cache_keys=True)


# ---------- who is asking ----------

def _own_page(request: Request) -> bool:
    """False when another website is the one asking. Browsers name the asking
    site in Origin on every write, and scripts there cannot change it."""
    origin = request.headers.get("origin")
    if origin is None:
        return request.method in ("GET", "HEAD")
    return urlparse(origin).netloc.lower() == request.headers.get("host", "").lower()


def _session(request: Request) -> Optional[Dict[str, Any]]:
    token = request.cookies.get(COOKIE)
    if not token or not vault.ready() or not _own_page(request):
        return None
    now = int(time.time())
    client = vault.client()
    key = vault.tag("session", token)
    rows = client.execute(
        "SELECT id, user_id, shared, seen_at FROM sessions WHERE token_hash = ? AND expires_at > ?", [key, now]).rows
    if not rows:
        return None
    session = dict(zip(("id", "user_id", "shared", "seen_at"), rows[0]))
    if now - session["seen_at"] > 3600:
        client.execute("UPDATE sessions SET seen_at = ? WHERE token_hash = ?", [now, key])
    return session


def user_of(request: Request) -> Optional[str]:
    """The signed-in person's id, or None. The page also says whose maps it is
    showing (X-Map-User). If someone else has signed in since, in another tab,
    the request counts as signed out, so maps never land in the wrong account."""
    session = _session(request)
    said = request.headers.get("x-map-user")
    if not session or (said and said != session["user_id"]):
        return None
    return session["user_id"]


def need_user(request: Request) -> str:
    user = user_of(request)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in first.")
    return user


def _need_own_page(request: Request) -> None:
    if not _own_page(request):
        raise HTTPException(status_code=403, detail="Please sign in from the mind map page itself.")


def _device(request: Request) -> str:
    agent = request.headers.get("user-agent", "")
    find = lambda pairs: next((name for word, name in pairs if word in agent), "")
    browser = find((("Edg", "Edge"), ("OPR/", "Opera"), ("SamsungBrowser", "Samsung Internet"), ("Firefox", "Firefox"),
                    ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari"))) or "A browser"
    system = find((("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"),
                   ("Mac OS", "Mac"), ("CrOS", "Chromebook"), ("Linux", "Linux")))
    return f"{browser} on {system}" if system else browser


def _start(request: Request, response: Response, email: str, shared: bool,
           name: Optional[str] = None, google: Optional[str] = None) -> Dict[str, Any]:
    """Finds or makes the account for a proven email address and signs in."""
    client, now = vault.client(), int(time.time())
    email_hash, google_hash = vault.tag("email", email), google and vault.tag("google", google)
    find = lambda: (google_hash and client.execute("SELECT id FROM users WHERE google_hash = ?", [google_hash]).rows
                    or client.execute("SELECT id FROM users WHERE email_hash = ?", [email_hash]).rows)
    rows = find()
    if not rows:
        user = secrets.token_urlsafe(12)
        client.execute(
            "INSERT OR IGNORE INTO users (id, email_hash, google_hash, email_box, name_box, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            [user, email_hash, google_hash, vault.lock(email, f"user:{user}:email"), vault.lock(name, f"user:{user}:name"), now])
        rows = find()
    user = rows[0][0]
    if google_hash:
        client.execute("UPDATE users SET google_hash = ?, name_box = ? WHERE id = ? AND (google_hash IS NULL OR google_hash = ?)",
                       [google_hash, vault.lock(name, f"user:{user}:name"), user, google_hash])
    token, life = secrets.token_urlsafe(32), SHARED_SECONDS if shared else SESSION_SECONDS
    old = request.cookies.get(COOKIE)
    if old:
        client.execute("DELETE FROM sessions WHERE token_hash = ?", [vault.tag("session", old)])
    client.execute("DELETE FROM sessions WHERE expires_at < ?", [now])
    client.execute(
        "INSERT INTO sessions (token_hash, id, user_id, device, shared, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [vault.tag("session", token), secrets.token_urlsafe(9), user, _device(request), shared, now, now, now + life])
    # A shared computer gets a cookie that goes when the browser closes.
    response.set_cookie(COOKIE, token, max_age=None if shared else life, path="/", secure=True, httponly=True, samesite="strict")
    return {"user": _describe(user, shared)}


def _describe(user: str, shared: Any) -> Optional[Dict[str, Any]]:
    rows = vault.client().execute("SELECT email_box, name_box FROM users WHERE id = ?", [user]).rows
    if not rows:
        return None
    return {"id": user, "email": vault.unlock(rows[0][0], f"user:{user}:email"),
            "name": vault.unlock(rows[0][1], f"user:{user}:name") or "", "shared": bool(shared)}


# ---------- signing in ----------

class GoogleBody(BaseModel):
    credential: str
    shared: bool = False


class EmailBody(BaseModel):
    email: str


class CodeBody(BaseModel):
    email: str
    code: str
    shared: bool = False


def _mail_ready() -> bool:
    return bool(os.environ.get("RESEND_API_KEY") and os.environ.get("MAPS_MAIL_FROM"))


@router.get("")
def account(request: Request) -> Dict[str, Any]:
    """What this visitor's page needs to start: who they are and how they could sign in."""
    if not vault.ready():
        return {"user": None, "google": None, "email": False}
    session = _session(request)
    return {"user": session and _describe(session["user_id"], session["shared"]),
            "google": os.environ.get("GOOGLE_CLIENT_ID") or None, "email": _mail_ready()}


def read_google(credential: str) -> Dict[str, Any]:
    """The facts in Google's signed note, once its signature, audience and age are checked."""
    try:
        key = _google_keys.get_signing_key_from_jwt(credential).key
        return jwt.decode(credential, key, algorithms=["RS256"], audience=os.environ["GOOGLE_CLIENT_ID"],
                          issuer=["https://accounts.google.com", "accounts.google.com"], leeway=30,
                          options={"require": ["exp", "aud", "iss", "sub"]})
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(status_code=503, detail="Google could not be reached. Please try again.")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Google sign-in did not work. Please try again.")


@router.post("/google")
def sign_in_google(body: GoogleBody, request: Request, response: Response) -> Dict[str, Any]:
    _need_own_page(request)
    if not vault.ready() or not os.environ.get("GOOGLE_CLIENT_ID"):
        raise HTTPException(status_code=503, detail="Google sign-in is not available on this site yet.")
    facts = read_google(body.credential)
    email = str(facts.get("email", "")).strip().lower()
    # Google can only vouch for who holds a Gmail or Google Workspace address today.
    if facts.get("email_verified") is not True or not (email.endswith("@gmail.com") or facts.get("hd")):
        raise HTTPException(status_code=403, detail="Google cannot confirm this email address. Please use an email code instead.")
    return _start(request, response, email, body.shared, str(facts.get("name") or "")[:100] or None, facts["sub"])


def _email(text: str) -> str:
    email = text.strip().lower()
    if len(email) > 200 or not _EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Please check the email address.")
    return email


def send_code(email: str, code: str) -> None:
    res = requests.post(
        "https://api.resend.com/emails", timeout=15, headers={"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}"},
        json={"from": os.environ["MAPS_MAIL_FROM"], "to": [email], "subject": f"{code} is your sign-in code",
              "text": f"Your sign-in code for Mind Maps and Workflows is {code}\n\n"
                      "It works for 10 minutes. Do not give it to anyone, even if they say they are from the site.\n\n"
                      "If you did not ask for it, you can ignore this email."})
    if not res.ok:
        print(f"Sign-in email refused: {res.status_code}")  # never the address
        raise HTTPException(status_code=503, detail="The email could not be sent. Please try again later.")


@router.post("/code")
def ask_code(body: EmailBody, request: Request) -> Dict[str, Any]:
    _need_own_page(request)
    if not vault.ready() or not _mail_ready():
        raise HTTPException(status_code=503, detail="Email codes are not available on this site yet.")
    email, client, now = _email(body.email), vault.client(), int(time.time())
    email_hash, network = vault.tag("email", email), vault.network(request)
    client.execute("DELETE FROM codes WHERE created_at < ?", [now - 86400])
    by_email, by_network, by_day = client.execute(
        "SELECT (SELECT COUNT(*) FROM codes WHERE email_hash = ? AND created_at > ?), "
        "(SELECT COUNT(*) FROM codes WHERE network = ? AND created_at > ?), (SELECT COUNT(*) FROM codes)",
        [email_hash, now - 3600, network, now - 3600]).rows[0]
    if by_email >= CODES_PER_EMAIL or by_network >= CODES_PER_NETWORK:
        raise HTTPException(status_code=429, detail="Too many codes were asked for. Please try again in an hour.")
    if by_day >= CODES_PER_DAY:
        raise HTTPException(status_code=429, detail="No more codes can be sent today. Please try again tomorrow.")
    code, code_id = f"{secrets.randbelow(10**6):06d}", secrets.token_urlsafe(9)
    client.execute("UPDATE codes SET live = 0 WHERE email_hash = ?", [email_hash])  # only the newest works
    client.execute("INSERT INTO codes (id, email_hash, network, code_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                   [code_id, email_hash, network, vault.tag("code", f"{code_id}:{code}"), now])
    send_code(email, code)
    # The same answer whether or not there is an account, so nobody can find out who has one.
    return {"sent": True}


@router.post("/verify")
def sign_in_code(body: CodeBody, request: Request, response: Response) -> Dict[str, Any]:
    _need_own_page(request)
    email, client, now = _email(body.email), vault.client(), int(time.time())
    email_hash, wrong = vault.tag("email", email), HTTPException(status_code=401, detail="That code is not right, or it is too old.")
    rows = client.execute("SELECT id, code_hash FROM codes WHERE email_hash = ? AND live = 1", [email_hash]).rows
    if not rows:
        raise wrong
    code_id, code_hash = rows[0]
    # The try is counted before the code is looked at, so guesses sent all at once are counted too.
    if not client.execute("UPDATE codes SET tries = tries + 1 WHERE id = ? AND live = 1 AND tries < ? AND created_at > ?",
                          [code_id, CODE_TRIES, now - CODE_SECONDS]).affected_row_count:
        raise HTTPException(status_code=401, detail="That code no longer works. Please ask for a new one.")
    given = re.sub(r"\s", "", body.code).translate(str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789"))
    if not hmac.compare_digest(vault.tag("code", f"{code_id}:{given}"), code_hash):
        raise wrong
    if not client.execute("UPDATE codes SET live = 0 WHERE id = ? AND live = 1", [code_id]).affected_row_count:
        raise wrong
    return _start(request, response, email, body.shared)


# ---------- devices, signing out, leaving ----------

@router.get("/devices")
def devices(request: Request) -> Dict[str, Any]:
    user, here = need_user(request), _session(request)
    rows = vault.client().execute(
        "SELECT id, device, shared, created_at, seen_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY seen_at DESC",
        [user, int(time.time())]).rows
    return {"devices": [{"id": r[0], "device": r[1], "shared": bool(r[2]), "since": r[3], "seen": r[4], "here": r[0] == here["id"]}
                        for r in rows]}


@router.delete("/devices/{device}")
def sign_out_device(device: str, request: Request) -> Dict[str, Any]:
    """One other device by its id, or every other device with "others"."""
    user, here = need_user(request), _session(request)
    if device == "others":
        vault.client().execute("DELETE FROM sessions WHERE user_id = ? AND id <> ?", [user, here["id"]])
    else:
        vault.client().execute("DELETE FROM sessions WHERE user_id = ? AND id = ?", [user, device])
    return {"done": True}


@router.post("/sign-out")
def sign_out(request: Request, response: Response) -> Dict[str, Any]:
    _need_own_page(request)
    token = request.cookies.get(COOKIE)
    if token and vault.ready():
        vault.client().execute("DELETE FROM sessions WHERE token_hash = ?", [vault.tag("session", token)])
    response.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="strict")
    return {"done": True}


@router.get("/download")
def download_all(request: Request) -> Response:
    """Every map the person owns, in the same form as a single map's backup."""
    user = need_user(request)
    rows = vault.client().execute(
        "SELECT id, data_box FROM maps WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC", [user]).rows
    text = json.dumps({"maps": [json.loads(vault.unlock(r[1], f"map:{r[0]}:data")) for r in rows]}, ensure_ascii=False)
    return Response(text, media_type="application/json", headers={"Content-Disposition": 'attachment; filename="my-maps.json"'})


@router.delete("")
def delete_account(request: Request, response: Response) -> Dict[str, Any]:
    """Removes the person, their maps and every device at once. Nothing is kept to restore."""
    user, client = need_user(request), vault.client()
    client.execute("DELETE FROM versions WHERE map_id IN (SELECT id FROM maps WHERE user_id = ?)", [user])
    client.execute("DELETE FROM maps WHERE user_id = ?", [user])
    client.execute("DELETE FROM codes WHERE email_hash = (SELECT email_hash FROM users WHERE id = ?)", [user])
    client.execute("DELETE FROM sessions WHERE user_id = ?", [user])
    client.execute("DELETE FROM users WHERE id = ?", [user])
    response.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="strict")
    return {"deleted": True}
