"""
A small web server built only on Python's standard library.

How a request travels:

    browser -> Handler -> Request object -> your function in api_*.py -> JSON

To add an API endpoint, write a function and mark it with @route:

    @route("GET", "/api/hello")                          # anyone
    @route("POST", "/api/seller/thing", roles=("seller",))   # only sellers
    @route("POST", "/api/account/x", roles="login")      # any signed-in person

Every change (POST, PUT, PATCH, DELETE) must carry the session's CSRF token
and runs inside one database transaction: if the function raises an error,
nothing is saved.

Files for the website itself (HTML, CSS, JavaScript, fonts) are served from
the static/ folder, and product photos from the uploads folder.
"""

import hmac
import http.server
import json
import os
import re
import sys
import traceback
from html import escape as escape_html
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, unquote, urlsplit

import config
from . import db, security, settings, uploads
from .util import ApiError, parse_int

ROUTES = []
SESSION_COOKIE = "mm_session"
MAX_JSON_BYTES = 256 * 1024
STATIC_DIR = os.path.join(config.BASE_DIR, "static")
INDEX_FILE = os.path.join(STATIC_DIR, "index.html")

# Only these are allowed while a person still has to choose a new password.
PASSWORD_CHANGE_OK = ("/api/account/password", "/api/auth/logout")

# Spelled out on purpose: Windows can map .js to the wrong type, which makes
# browsers refuse to run the site's scripts.
MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".webmanifest": "application/manifest+json",
}

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; img-src 'self' https: data:; style-src 'self'; "
    "script-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; "
    "base-uri 'none'; object-src 'none'; frame-ancestors 'none'"
)


# ---------------------------------------------------------------------------
# Responses
# ---------------------------------------------------------------------------
class Response:
    def __init__(self, body=b"", status=200, content_type="application/json; charset=utf-8",
                 headers=None):
        self.body = body.encode("utf-8") if isinstance(body, str) else body
        self.status = status
        self.content_type = content_type
        self.headers = headers or []


def json_response(data, status=200, headers=None):
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return Response(body, status=status, headers=headers)


def error_response(error):
    payload = {"error": error.message}
    if error.code:
        payload["code"] = error.code
    payload.update(error.extra)
    return json_response(payload, status=error.status)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
class Route:
    def __init__(self, method, pattern, roles, function):
        self.method = method
        self.pattern = pattern
        self.roles = roles
        self.function = function
        self.int_names = re.findall(r"<int:(\w+)>", pattern)
        parts = []
        for piece in re.split(r"(<(?:int:)?\w+>)", pattern):
            token = re.fullmatch(r"<(int:)?(\w+)>", piece)
            if token:
                body = r"\d{1,12}" if token.group(1) else r"[^/]+"
                parts.append("(?P<%s>%s)" % (token.group(2), body))
            else:
                parts.append(re.escape(piece))      # "orders.csv" must not match "ordersXcsv"
        self.regex = re.compile("^" + "".join(parts) + "$")


def route(method, pattern, roles=None):
    """Register an API function.

    roles=None        anyone, signed in or not
    roles="login"     any signed-in person
    roles=("admin",)  only the listed roles
    """
    def decorator(function):
        ROUTES.append(Route(method, pattern, roles, function))
        return function
    return decorator


# ---------------------------------------------------------------------------
# The Request object handed to every API function
# ---------------------------------------------------------------------------
class Request:
    def __init__(self, handler, method, path, query, conn):
        self.handler = handler
        self.method = method
        self.path = path
        self.query = query
        self.db = conn
        self.params = {}
        self.account_role = "buyer" if "NiyantaBuyer/1" in handler.headers.get("User-Agent", "").split() else None
        self.cookies = _read_cookies(handler.headers.get("Cookie", ""))
        self.client_ip = _client_ip(handler)
        self.user = None            # dict of the signed-in person, or None
        self.session = None         # dict, or None when the visitor has no session
        self.token = None           # the raw cookie token of this session
        self.cookie_action = None   # ("set", token) or ("clear", None)
        self._cfg = None

    # -- shop settings -------------------------------------------------------
    @property
    def cfg(self):
        if self._cfg is None:
            self._cfg = settings.load(self.db)
        return self._cfg

    def reload_cfg(self):
        self._cfg = None
        return self.cfg

    # -- reading the request body -------------------------------------------
    def body_bytes(self, limit):
        length = self.handler.body_length
        if length > limit:
            raise ApiError(413, "That request is too large.")
        data = self.handler.rfile.read(length) if length else b""
        self.handler.body_read = length
        return data

    def json(self):
        content_type = self.handler.headers.get("Content-Type", "")
        if not content_type.lower().startswith("application/json"):
            raise ApiError(415, "Requests must be sent as JSON.")
        raw = self.body_bytes(MAX_JSON_BYTES)
        if not raw.strip():
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "The request could not be read.")
        if not isinstance(data, dict):
            raise ApiError(400, "The request could not be read.")
        return data

    # -- sessions -------------------------------------------------------------
    def load_session(self):
        token = self.cookies.get(SESSION_COOKIE)
        if not token:
            return
        session = security.load_session(self.db, token)
        if session is None:
            return
        self.session = session
        self.token = token
        if session["user_id"]:
            row = self.db.execute(
                "SELECT * FROM users WHERE id = ? AND is_active = 1",
                (session["user_id"],)).fetchone()
            if row and (self.account_role is None or row["role"] == self.account_role):
                self.user = dict(row)

    def ensure_session(self):
        """Give the visitor a session if they do not have one yet."""
        if self.session is None:
            token, csrf = security.create_session(self.db, None)
            self.session = {"user_id": None, "csrf_token": csrf}
            self.token = token
            self.cookie_action = ("set", token)
        return self.session

    def login(self, user_id):
        """Sign in. A brand-new session is issued, which blocks session fixation."""
        if self.token:
            security.delete_session(self.db, self.token)
        token, csrf = security.create_session(self.db, user_id)
        self.session = {"user_id": user_id, "csrf_token": csrf}
        self.token = token
        self.cookie_action = ("set", token)

    def logout(self):
        if self.token:
            security.delete_session(self.db, self.token)
        self.user = None
        self.session = None
        self.token = None
        self.ensure_session()

    @property
    def csrf_token(self):
        return self.ensure_session()["csrf_token"]


def _read_cookies(header):
    try:
        jar = SimpleCookie()
        jar.load(header)
        return {name: morsel.value for name, morsel in jar.items()}
    except Exception:
        return {}


def _client_ip(handler):
    if config.TRUST_PROXY:
        forwarded = handler.headers.get("X-Forwarded-For", "")
        if forwarded:
            # The LAST entry was added by our own proxy. Earlier ones can be faked.
            return forwarded.split(",")[-1].strip()[:45]
    return handler.client_address[0]


# ---------------------------------------------------------------------------
# Running one API request
# ---------------------------------------------------------------------------
def dispatch(req):
    """Find the right function, check permissions, run it. Returns a Response."""
    candidates = []
    for entry in ROUTES:
        match = entry.regex.match(req.path)
        if match:
            candidates.append((entry, match))
    if not candidates:
        raise ApiError(404, "Unknown API endpoint.")
    chosen = None
    for entry, match in candidates:
        if entry.method == req.method:
            chosen = (entry, match)
            break
    if chosen is None:
        allowed = ", ".join(sorted({entry.method for entry, _m in candidates}))
        raise ApiError(405, "That request type is not allowed here.", allow=allowed)
    entry, match = chosen

    req.params = {}
    for name, value in match.groupdict().items():
        req.params[name] = int(value) if name in entry.int_names else value

    req.load_session()

    if entry.roles is not None:
        if req.user is None:
            raise ApiError(401, "Please sign in to continue.", code="login_required")
        if entry.roles != "login" and req.user["role"] not in entry.roles:
            raise ApiError(403, "Your account is not allowed to do that.", code="forbidden")
        if req.user["must_change_password"] and entry.pattern not in PASSWORD_CHANGE_OK:
            raise ApiError(403, "Please choose a new password first.",
                           code="password_change_required")

    if req.method == "GET":
        return _as_response(entry.function(req))

    expected = req.session["csrf_token"] if req.session else ""
    sent = req.handler.headers.get("X-CSRF-Token", "")
    if not expected or not hmac.compare_digest(sent, expected):
        raise ApiError(400, "Your session expired. Please try again.", code="csrf")

    req.db.execute("BEGIN IMMEDIATE")
    try:
        response = _as_response(entry.function(req))
        req.db.execute("COMMIT")
        return response
    except BaseException:
        req.db.execute("ROLLBACK")
        req.cookie_action = None       # the session row was rolled back too
        raise


def _as_response(result):
    if isinstance(result, Response):
        return result
    if result is None:
        return json_response({"ok": True})
    if isinstance(result, tuple):
        status, data = result
        return json_response(data, status=status)
    return json_response(result)


# ---------------------------------------------------------------------------
# The HTTP server
# ---------------------------------------------------------------------------
class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "Niyanta/2.0"
    timeout = 30                      # drop slow or idle connections

    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("HEAD")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    # -- entry point -----------------------------------------------------------
    def _handle(self, method):
        self.body_length = max(0, parse_int(self.headers.get("Content-Length"), 0) or 0)
        self.body_read = 0
        parsed = urlsplit(self.path)
        path = unquote(parsed.path)

        try:
            if "\x00" in path:
                raise ApiError(400, "Bad address.")
            if path.startswith("/api/") or path == "/api":
                self._api(method, path, parsed.query)
            elif method in ("GET", "HEAD"):
                self._site(method, path)
            else:
                self._send(json_response({"error": "That request type is not allowed here."}, 405))
        except ApiError as error:
            self._send(error_response(error))
        except Exception:
            traceback.print_exc()
            self._send(json_response({"error": "Something went wrong on the server."}, 500))
        finally:
            self._drain()

    def _api(self, method, path, raw_query):
        query = {key: values[0] for key, values in
                 parse_qs(raw_query, keep_blank_values=True).items()}
        conn = db.connect()
        try:
            req = Request(self, method, path, query, conn)
            try:
                response = dispatch(req)
            except ApiError as error:
                response = error_response(error)
                if error.extra.get("allow"):
                    response.headers.append(("Allow", error.extra["allow"]))
            except Exception:
                traceback.print_exc()
                response = json_response({"error": "Something went wrong on the server."}, 500)
            self._send(response, req)
        finally:
            conn.close()

    # -- the website itself ----------------------------------------------------
    def _site(self, method, path):
        if path.startswith("/uploads/"):
            file_path = uploads.file_for(path[len("/uploads/"):])
            if file_path is None:
                raise ApiError(404, "Not found.")
            self._send_file(file_path, method, "public, max-age=31536000, immutable",
                            extra=[("Content-Security-Policy", "default-src 'none'; sandbox")])
        elif path.startswith("/static/"):
            file_path = _safe_file(STATIC_DIR, path[len("/static/"):])
            if file_path is None:
                raise ApiError(404, "Not found.")
            cache = "public, max-age=604800" if path.startswith("/static/fonts/") else "no-cache"
            self._send_file(file_path, method, cache)
        elif path.rstrip("/") in ("/owner", "/delivery", "/seller"):
            self._send(Response(status=302, headers=[("Location", "/#" + path.rstrip("/"))]),
                       head_only=(method == "HEAD"))
        elif path == "/favicon.ico":
            self._send_file(os.path.join(STATIC_DIR, "favicon.svg"), method, "public, max-age=86400")
        elif "." not in os.path.basename(path) and not any(part.startswith(".") for part in path.split("/")):
            # Any page address (/, /admin, /orders...) opens the app, which then
            # shows the right screen. Old bookmarks keep working this way.
            # Hidden folders such as /.git/config are never a page.
            self._send_index(method)
        else:
            raise ApiError(404, "Not found.")

    def _send_index(self, method):
        """The app's single page, with the shop's name filled into the title."""
        try:
            with open(INDEX_FILE, "r", encoding="utf-8") as handle:
                page = handle.read()
        except OSError:
            raise ApiError(404, "Not found.")
        conn = db.connect()
        try:
            cfg = settings.load(conn)
        finally:
            conn.close()
        page = (page.replace("{{site_name}}", escape_html(cfg["site_name"]))
                    .replace("{{tagline}}", escape_html(cfg["tagline"] or cfg["delivery_promise"])))
        self._send(Response(page.encode("utf-8"), 200, MIME_TYPES[".html"],
                            [("Cache-Control", "no-cache")]), head_only=(method == "HEAD"))

    def _send_file(self, file_path, method, cache_control, extra=None):
        try:
            stat = os.stat(file_path)
            with open(file_path, "rb") as handle:
                data = handle.read()
        except OSError:
            raise ApiError(404, "Not found.")
        etag = 'W/"%x-%x"' % (stat.st_size, stat.st_mtime_ns)
        extension = os.path.splitext(file_path)[1].lower()
        headers = [("Cache-Control", cache_control), ("ETag", etag)] + (extra or [])
        if self.headers.get("If-None-Match") == etag:
            self._send(Response(b"", 304, MIME_TYPES.get(extension, "application/octet-stream"),
                                headers), head_only=True)
            return
        self._send(Response(data, 200, MIME_TYPES.get(extension, "application/octet-stream"),
                            headers), head_only=(method == "HEAD"))

    # -- sending --------------------------------------------------------------
    def _send(self, response, req=None, head_only=False):
        self.send_response(response.status)
        self.send_header("Content-Type", response.content_type)
        self.send_header("Content-Length", str(len(response.body)))
        for name, value in response.headers:
            self.send_header(name, value)
        if not any(name == "Cache-Control" for name, _v in response.headers):
            self.send_header("Cache-Control", "no-store")

        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        if not any(name == "Content-Security-Policy" for name, _v in response.headers):
            self.send_header("Content-Security-Policy", CONTENT_SECURITY_POLICY)

        if req is not None and req.cookie_action:
            action, token = req.cookie_action
            secure = "; Secure" if config.SECURE_COOKIES else ""
            if action == "set":
                self.send_header(
                    "Set-Cookie",
                    "%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d%s"
                    % (SESSION_COOKIE, token, config.SESSION_DAYS * 86400, secure))
        self.end_headers()
        if not head_only:
            try:
                self.wfile.write(response.body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _drain(self):
        """Read and ignore an unread request body, so the browser always gets our answer."""
        remaining = self.body_length - self.body_read
        if 0 < remaining <= 16 * 1024 * 1024:
            try:
                while remaining > 0:
                    chunk = self.rfile.read(min(65536, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
            except OSError:
                pass

    def log_request(self, code="-", size="-"):
        # Quiet console: only show changes and problems, never page and file loads.
        path = self.path.split("?")[0]
        if path.startswith("/api/") and (self.command != "GET" or str(code).startswith(("4", "5"))):
            sys.stderr.write("%s %s %s -> %s\n" % (self.address_string(), self.command, path, code))

    def log_message(self, format, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), format % args))


def _safe_file(base, relative):
    """The real path of a file inside `base`, or None (blocks ../ tricks)."""
    if not relative or "\x00" in relative:
        return None
    base_real = os.path.realpath(base)
    full = os.path.realpath(os.path.join(base_real, relative))
    if not full.startswith(base_real + os.sep):
        return None
    return full if os.path.isfile(full) else None


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


def make_server(host, port):
    return Server((host, port), Handler)
