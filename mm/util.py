"""
Small helpers shared by every part of the server: the error type that becomes
a JSON error message, text/number cleaning, and time stamps.

Rule used everywhere: data from the browser is never trusted. It is cleaned
and checked here before it reaches the database.
"""

import re
from datetime import datetime, timedelta, timezone

ISO_FORMAT = "%Y-%m-%dT%H:%M:%SZ"

_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class ApiError(Exception):
    """Raise this anywhere to answer the browser with an error message.

    status   HTTP status (400 bad input, 401 not signed in, 403 not allowed...)
    message  Plain-English text that is safe to show to the person
    code     Short machine word the front end can react to (optional)
    """

    def __init__(self, status, message, code=None, **extra):
        Exception.__init__(self, message)
        self.status = status
        self.message = message
        self.code = code
        self.extra = extra


# ---------------------------------------------------------------------------
# Time
# ---------------------------------------------------------------------------
def now():
    return datetime.now(timezone.utc)


def to_iso(moment):
    return moment.astimezone(timezone.utc).strftime(ISO_FORMAT)


def now_iso():
    return to_iso(now())


def parse_iso(text):
    return datetime.strptime(text, ISO_FORMAT).replace(tzinfo=timezone.utc)


def days_ago_iso(days):
    return to_iso(now() - timedelta(days=days))


# ---------------------------------------------------------------------------
# Cleaning text
# ---------------------------------------------------------------------------
def clean_text(value, multiline=False):
    """Remove control characters and tidy white space."""
    if value is None:
        return ""
    text = _CONTROL_CHARS.sub("", str(value))
    if multiline:
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        text = "\n".join(line.rstrip() for line in text.split("\n"))
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()
    return " ".join(text.split())


def text_field(data, key, label, min_len=0, max_len=100, multiline=False, default=""):
    """Read a text value from a JSON object and check its length."""
    value = data.get(key, default)
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ApiError(400, "%s must be text." % label)
    value = clean_text(value, multiline=multiline)
    if len(value) < min_len:
        if min_len == 1:
            raise ApiError(400, "%s is required." % label)
        raise ApiError(400, "%s must be at least %d characters." % (label, min_len))
    if len(value) > max_len:
        raise ApiError(400, "%s must be at most %d characters." % (label, max_len))
    return value


def int_field(data, key, label, minimum=None, maximum=None, default=None):
    """Read a whole number. Accepts 5 or "5", never 5.5, True or "abc"."""
    value = data.get(key, default)
    if value is None:
        raise ApiError(400, "%s is required." % label)
    if isinstance(value, bool):
        raise ApiError(400, "%s must be a whole number." % label)
    if isinstance(value, str):
        text = value.strip()
        if not re.fullmatch(r"-?\d{1,15}", text):
            raise ApiError(400, "%s must be a whole number." % label)
        value = int(text)
    elif isinstance(value, float):
        if value != int(value):
            raise ApiError(400, "%s must be a whole number." % label)
        value = int(value)
    elif not isinstance(value, int):
        raise ApiError(400, "%s must be a whole number." % label)
    if minimum is not None and value < minimum:
        raise ApiError(400, "%s must be %d or more." % (label, minimum))
    if maximum is not None and value > maximum:
        raise ApiError(400, "%s must be %d or less." % (label, maximum))
    return value


def bool_field(data, key, default=None):
    value = data.get(key, default)
    if isinstance(value, bool):
        return value
    if value in (0, 1):
        return bool(value)
    raise ApiError(400, "%s must be true or false." % key)


def parse_int(value, default=None):
    """int(value) or `default` when it is not a whole number (for query strings)."""
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
PHONE_PATTERN = re.compile(r"^[0-9+\-\s()]{7,18}$")


def check_phone(phone, label="Phone number"):
    if not PHONE_PATTERN.match(phone) or sum(ch.isdigit() for ch in phone) < 7:
        raise ApiError(400, "%s looks wrong. Use digits only, for example 98765 43210." % label)
    return phone


# ---------------------------------------------------------------------------
# Money for text outputs (CSV, logs). The browser has its own copy of this.
# ---------------------------------------------------------------------------
def indian_grouping(number):
    """12500000 -> '1,25,00,000' (lakh / crore style)."""
    digits = str(number)
    if len(digits) <= 3:
        return digits
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ",".join(groups + [tail])


def format_rupees(paise):
    """1250000 -> '\u20b912,500' for messages shown in the website."""
    return format_money(paise).replace("Rs ", "\u20b9").replace("Rs", "\u20b9")


def like_pattern(text):
    """Make user text safe for a LIKE search (so % and _ are literal).

    Use it with:  ... LIKE ? ESCAPE '\\'
    """
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return "%" + escaped + "%"


def format_money(paise):
    """1250000 -> 'Rs 12,500'   12550 -> 'Rs 125.50' (ASCII, safe for any console)."""
    sign = "-" if paise < 0 else ""
    rupees, rest = divmod(abs(paise), 100)
    text = indian_grouping(rupees)
    if rest:
        text += ".%02d" % rest
    return "%sRs %s" % (sign, text)
