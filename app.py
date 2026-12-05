"""
Start the website.

    python app.py                run the site
    python app.py --demo         first add sample sellers, items and orders
    python app.py --open         also open your web browser
    python app.py --profile grocery     a grocery shop instead of building materials
                                        (only matters the very first time)

Then open  http://127.0.0.1:8000  in your browser.
Press Ctrl+C to stop.
"""

import argparse
import os
import socket
import sys
import threading
import webbrowser

import config
from mm import db, profiles, seed, server, settings

# Importing these files registers their pages with the web server.
from mm import api_admin, api_buyer, api_delivery, api_public, api_seller   # noqa: F401


def parse_args(argv):
    parser = argparse.ArgumentParser(description="Run the shop website.")
    parser.add_argument("--demo", action="store_true",
                        help="add sample sellers, items and orders (only if the shop has no sellers yet)")
    parser.add_argument("--no-demo", action="store_true", help="do not ask about sample data")
    parser.add_argument("--profile", choices=sorted(profiles.PROFILES),
                        help="what the shop sells (used only on the very first run)")
    parser.add_argument("--host", help="address to listen on (default 127.0.0.1)")
    parser.add_argument("--port", type=int, help="port to listen on (default 8000)")
    parser.add_argument("--open", action="store_true", help="open the site in your browser")
    return parser.parse_args(argv)


def is_interactive():
    try:
        return bool(sys.stdin and sys.stdin.isatty() and sys.stdout.isatty())
    except Exception:
        return False


def ask(question, default):
    try:
        answer = input(question).strip()
    except (EOFError, KeyboardInterrupt):
        print()
        return default
    return answer or default


def ask_profile():
    print("\nFirst run: setting up your shop.\n")
    print("  What will you sell?")
    print("    1. Building materials  (Niyanta)")
    print("    2. Groceries           (QuickMart)")
    return "grocery" if ask("  Choose 1 or 2 [1]: ", "1") == "2" else "materials"


def ask_demo():
    answer = ask("  Add sample sellers, items and orders so you can look around? [Y/n]: ", "y")
    return answer.lower().startswith("y")


def lan_address():
    """This computer's address on the local network, or None."""
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.connect(("10.255.255.255", 1))        # nothing is actually sent
        address = probe.getsockname()[0]
        probe.close()
        return address
    except OSError:
        return None


def main(argv=None):
    args = parse_args(argv)
    host = args.host or config.HOST
    port = args.port or config.PORT

    first_run = not os.path.exists(config.DATABASE_PATH)
    interactive = is_interactive()

    profile = args.profile
    if profile is None:
        if first_run and interactive and "MM_PROFILE" not in os.environ:
            profile = ask_profile()
        else:
            profile = config.PROFILE

    conn = db.connect()
    try:
        db.init_db(conn, profile)
        want_demo = args.demo
        if first_run and interactive and not args.demo and not args.no_demo:
            want_demo = ask_demo()
        if want_demo:
            if seed.add_demo_data(conn):
                print("Sample data added.")
            else:
                print("Sample data skipped: this shop already has sellers.")

        seed.ensure_demo_delivery(conn)
        cfg = settings.load(conn)
        owner = conn.execute(
            "SELECT email, must_change_password FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        has_demo = conn.execute(
            "SELECT 1 FROM settings WHERE key = 'demo_data'").fetchone() is not None
    finally:
        conn.close()

    try:
        httpd = server.make_server(host, port)
    except OSError as problem:
        print("Could not start on port %d: %s" % (port, problem))
        print("Another program may be using that port. Try a different one, for example:")
        print("    python app.py --port 9000")
        return 1

    url_host = "127.0.0.1" if host in ("0.0.0.0", "") else host
    print("")
    print("%s is running" % cfg["site_name"])
    print("  Open on this computer:  http://%s:%d" % (url_host, port))
    if host in ("0.0.0.0", ""):
        lan = lan_address()
        if lan:
            print("  Open on your phone:     http://%s:%d   (same Wi-Fi)" % (lan, port))
    print("")
    if owner:
        print("  Owner login:   %s" % owner["email"])
        if owner["must_change_password"]:
            print("  Password:      %s   (you will be asked to choose a new one)"
                  % config.DEFAULT_ADMIN_PASSWORD)
    if has_demo:
        print("  Demo logins:   seller1@demo.local, buyer@demo.local, %s   password: %s"
              % (seed.DEMO_DELIVERY_EMAIL, seed.DEMO_PASSWORD))
        print("  Demo accounts are for trying the site only. Start fresh before going live:")
        print("      python manage.py reset")
    print("")
    print("Press Ctrl+C to stop.")

    if args.open:
        threading.Timer(0.8, webbrowser.open, ["http://%s:%d" % (url_host, port)]).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
