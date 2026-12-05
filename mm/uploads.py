"""
Photo uploads for products.

The browser shrinks the photo and sends the raw image bytes. Here we check the
bytes really are a picture (never trusting the file name or the type the
browser claims), give the file a random name and store it in the uploads
folder. Only JPEG, PNG, WebP and GIF are accepted. SVG is refused on purpose:
an SVG can carry scripts.
"""

import os
import re
import secrets

import config
from .util import ApiError

NAME_PATTERN = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp|gif)$")

CONTENT_TYPES = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "gif": "image/gif",
}


def detect_type(data):
    """Return 'jpg', 'png', 'webp' or 'gif' from the first bytes, else None."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    return None


def save_image(data):
    """Store the image bytes. Returns the public URL, e.g. /uploads/ab12....jpg"""
    if not data:
        raise ApiError(400, "No photo was received.")
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise ApiError(413, "That photo is too large. Please choose one under %d MB." % (
            config.MAX_UPLOAD_BYTES // (1024 * 1024)))
    kind = detect_type(data)
    if kind is None:
        raise ApiError(400, "Please upload a JPEG, PNG, WebP or GIF photo.")

    os.makedirs(config.UPLOAD_DIR, exist_ok=True)
    name = "%s.%s" % (secrets.token_hex(16), kind)
    final_path = os.path.join(config.UPLOAD_DIR, name)
    temp_path = final_path + ".part"
    with open(temp_path, "wb") as handle:
        handle.write(data)
    os.replace(temp_path, final_path)          # a half-written file is never visible
    return "/uploads/" + name


def file_for(name):
    """The disk path for an uploaded file name, or None if the name is not valid."""
    if not NAME_PATTERN.match(name):
        return None
    path = os.path.join(config.UPLOAD_DIR, name)
    return path if os.path.isfile(path) else None


def delete_if_unused(conn, url):
    """Remove an uploaded photo once no product uses it any more."""
    if not url or not url.startswith("/uploads/"):
        return
    name = url[len("/uploads/"):]
    if not NAME_PATTERN.match(name):
        return
    if conn.execute("SELECT 1 FROM products WHERE image_url = ? LIMIT 1", (url,)).fetchone():
        return
    path = os.path.join(config.UPLOAD_DIR, name)
    try:
        os.remove(path)
    except OSError:
        pass
