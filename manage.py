"""
Maintenance commands. Stop the website first for `reset`; the others are safe
to run while it is running.

    python manage.py info                    what is in the shop right now
    python manage.py backup                  save a copy of all your data (a .zip)
    python manage.py reset-owner-password    choose a new owner password
    python manage.py reset                   erase everything and start fresh
"""

import getpass
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from datetime import datetime

import config
from mm import db, security


def need_database():
    if not os.path.exists(config.DATABASE_PATH):
        print("There is no shop data yet at %s" % config.DATABASE_PATH)
        print("Start the site once with:  python app.py")
        return False
    return True


def cmd_info():
    if not need_database():
        return 1
    conn = db.connect()
    try:
        def count(sql):
            return conn.execute(sql).fetchone()[0]
        print("Data file:   %s" % config.DATABASE_PATH)
        print("Photos:      %s" % config.UPLOAD_DIR)
        print("Buyers:      %d" % count("SELECT COUNT(*) FROM users WHERE role = 'buyer'"))
        print("Sellers:     %d" % count("SELECT COUNT(*) FROM users WHERE role = 'seller'"))
        print("Items:       %d" % count("SELECT COUNT(*) FROM products"))
        print("Orders:      %d" % count("SELECT COUNT(*) FROM orders"))
        owner = conn.execute("SELECT email FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        print("Owner login: %s" % (owner["email"] if owner else "(none)"))
    finally:
        conn.close()
    return 0


def cmd_backup():
    if not need_database():
        return 1
    folder = os.path.join(config.BASE_DIR, "backups")
    os.makedirs(folder, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    target = os.path.join(folder, "shop-backup-%s.zip" % stamp)

    # SQLite's own copy command gives a consistent snapshot even while the site is busy.
    temp_dir = tempfile.mkdtemp()
    try:
        snapshot = os.path.join(temp_dir, "store.db")
        source = sqlite3.connect(config.DATABASE_PATH)
        copy = sqlite3.connect(snapshot)
        with copy:
            source.backup(copy)
        copy.close()
        source.close()

        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(snapshot, "store.db")
            if os.path.isdir(config.UPLOAD_DIR):
                for name in sorted(os.listdir(config.UPLOAD_DIR)):
                    path = os.path.join(config.UPLOAD_DIR, name)
                    if os.path.isfile(path) and not name.endswith(".part"):
                        archive.write(path, "uploads/" + name)
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
    print("Backup saved: %s" % target)
    print("To restore: stop the site, then put store.db and the uploads folder")
    print("from this zip into %s" % config.DATA_DIR)
    return 0


def cmd_reset_owner_password():
    if not need_database():
        return 1
    conn = db.connect()
    try:
        owner = conn.execute("SELECT id, email FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        if owner is None:
            print("There is no owner account.")
            return 1
        print("Choosing a new password for %s" % owner["email"])
        first = getpass.getpass("New password (at least 8 characters): ")
        if len(first) < 8:
            print("That password is too short. Nothing was changed.")
            return 1
        if getpass.getpass("Type it again: ") != first:
            print("The two passwords did not match. Nothing was changed.")
            return 1
        conn.execute("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?",
                     (security.hash_password(first), owner["id"]))
        security.delete_user_sessions(conn, owner["id"])
        print("Done. You can now sign in with the new password.")
    finally:
        conn.close()
    return 0


def cmd_reset():
    print("This ERASES the whole shop: accounts, items, orders and photos.")
    print("Data folder: %s" % config.DATA_DIR)
    print("Tip: run  python manage.py backup  first if you might need anything back.")
    if input("Type ERASE to continue: ").strip() != "ERASE":
        print("Cancelled. Nothing was changed.")
        return 1
    for path in (config.DATABASE_PATH, config.DATABASE_PATH + "-wal", config.DATABASE_PATH + "-shm"):
        if os.path.exists(path):
            os.remove(path)
    shutil.rmtree(config.UPLOAD_DIR, ignore_errors=True)
    print("Done. Start the site again with  python app.py  to set up a fresh shop.")
    return 0


COMMANDS = {
    "info": cmd_info,
    "backup": cmd_backup,
    "reset-owner-password": cmd_reset_owner_password,
    "reset": cmd_reset,
}


def main(argv):
    if len(argv) != 2 or argv[1] not in COMMANDS:
        print(__doc__)
        return 2
    return COMMANDS[argv[1]]()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
