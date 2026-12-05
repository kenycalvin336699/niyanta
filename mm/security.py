"""
Security helpers: password hashing, login sessions and slowing down guessers.

Nothing here knows about web pages. It only deals with passwords and sessions.
"""

import hashlib
import hmac
import secrets
import threading
import time

import config
from .util import days_ago_iso

PBKDF2_ITERATIONS = 200_000


# ---------------------------------------------------------------------------
# Passwords
# ---------------------------------------------------------------------------
def hash_password(password):
    """Turn a password into a salted hash that is safe to store.

    The result looks like:  pbkdf2_sha256$200000$<salt>$<hash>
    The real password is never stored anywhere.
    """
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), PBKDF2_ITERATIONS
    )
    return "pbkdf2_sha256$%d$%s$%s" % (PBKDF2_ITERATIONS, salt, digest.hex())


def verify_password(password, stored_hash):
    """True if `password` matches a hash made by hash_password()."""
    try:
        _algorithm, iterations, salt, expected = stored_hash.split("$")
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt.encode("utf-8"), int(iterations)
        )
    except (ValueError, AttributeError):
        return False
    return hmac.compare_digest(digest.hex(), expected)


# A hash of nothing in particular. Checking a wrong email against it takes as
# long as checking a wrong password, so timing does not reveal which emails exist.
DUMMY_HASH = hash_password(secrets.token_hex(8))


def new_password():
    """A readable temporary password, for example 'maple-river-4821'."""
    words = ["maple", "river", "stone", "cedar", "amber", "brick", "steel",
             "lotus", "tiger", "coral", "olive", "pearl", "cloud", "ember"]
    return "%s-%s-%04d" % (secrets.choice(words), secrets.choice(words),
                           secrets.randbelow(10000))


# ---------------------------------------------------------------------------
# Sessions (the "you are signed in" cookie)
# ---------------------------------------------------------------------------
def _digest(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(conn, user_id=None):
    """Create a session row. Returns (token, csrf_token).

    The token goes into the browser cookie. Only a hash of it is stored, so a
    leaked database cannot be used to take over sessions. The csrf_token must
    be sent back with every change, so other websites cannot act for the user.
    """
    token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, csrf_token) VALUES (?, ?, ?)",
        (_digest(token), user_id, csrf_token),
    )
    return token, csrf_token


def load_session(conn, token):
    """Find a still-valid session by its cookie token. Returns a dict or None."""
    row = conn.execute(
        "SELECT token_hash, user_id, csrf_token FROM sessions "
        "WHERE token_hash = ? AND created_at > ?",
        (_digest(token), days_ago_iso(config.SESSION_DAYS)),
    ).fetchone()
    return dict(row) if row else None


def delete_session(conn, token):
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_digest(token),))


def delete_user_sessions(conn, user_id, keep_token=None):
    """Sign a person out everywhere (optionally keeping one session)."""
    if keep_token:
        conn.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
                     (user_id, _digest(keep_token)))
    else:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))


def purge_old_sessions(conn):
    conn.execute("DELETE FROM sessions WHERE created_at <= ?",
                 (days_ago_iso(config.SESSION_DAYS),))


# ---------------------------------------------------------------------------
# Throttling (slows down people guessing passwords or spamming sign-ups)
# ---------------------------------------------------------------------------
class Throttle:
    """Remembers recent events per key, in memory (resets when the app restarts)."""

    def __init__(self, max_events, window_seconds):
        self.max_events = max_events
        self.window_seconds = window_seconds
        self._events = {}
        self._lock = threading.Lock()

    def _recent(self, key):
        cutoff = time.time() - self.window_seconds
        recent = [t for t in self._events.get(key, []) if t > cutoff]
        if recent:
            self._events[key] = recent
        else:
            self._events.pop(key, None)
        return recent

    def blocked(self, key):
        with self._lock:
            return len(self._recent(key)) >= self.max_events

    def record(self, key):
        with self._lock:
            recent = self._recent(key)
            recent.append(time.time())
            self._events[key] = recent

    def reset(self, key):
        with self._lock:
            self._events.pop(key, None)
