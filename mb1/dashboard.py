"""The dashboard: a small web server that runs only on this computer.

Run from the repository root: python -m mb1.dashboard
It has no stock rules of its own. Every number comes from stock_alert.py.
"""

import argparse
import csv
import io
import json
import os
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from mb1.stock_alert import (COVER_DAYS, DEFAULT_INPUT, FOLDER, SAFETY_DAYS, add_outlook,
                             build_report, format_cover, write_report)

MAX_UPLOAD = 2_000_000  # bytes

# Only these files can be opened, so no request can reach the rest of the computer
PAGES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/charts.js": ("charts.js", "text/javascript; charset=utf-8"),
    "/forecast.js": ("forecast.js", "text/javascript; charset=utf-8"),
    "/archivo.woff2": ("archivo.woff2", "font/woff2"),
}


def make_answer(data, safety_days=SAFETY_DAYS, cover_days=COVER_DAYS):
    """Turn the bytes of a CSV file into the answer the page shows. Raise ValueError if it cannot."""
    try:
        text = data.decode("utf-8-sig")
        products, skipped = build_report(io.StringIO(text, newline=""), safety_days, cover_days)
    except (UnicodeDecodeError, csv.Error):
        raise ValueError("This is not a CSV file that can be read") from None
    if not products:
        first = f". Line {skipped[0]['line']}: {skipped[0]['reason']}" if skipped else ""
        raise ValueError("The file has no valid products" + first)

    report = io.StringIO()
    write_report(products, report)
    for product in products:
        add_outlook(product, safety_days)
        product["cover_text"] = format_cover(product["days_of_cover"])
    return {
        "products": products,
        "skipped": skipped,
        "safety_days": safety_days,
        "cover_days": cover_days,
        "report_csv": report.getvalue(),
    }


def read_settings(query):
    """Get the two settings from the address, such as ?safety_days=10&cover_days=30."""
    values = parse_qs(query)
    try:
        return (int(values.get("safety_days", [SAFETY_DAYS])[0]),
                int(values.get("cover_days", [COVER_DAYS])[0]))
    except ValueError:
        raise ValueError("Settings must be whole numbers") from None


class Handler(BaseHTTPRequestHandler):
    """GET /api/report uses mb1/products.csv. POST /api/report uses the file that was sent."""

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/report":
            try:
                data = DEFAULT_INPUT.read_bytes()
            except OSError:
                self.send_json(404, {"error": "Cannot find mb1/products.csv"})
                return
            self.send_report(data)
        elif path in PAGES:
            name, content_type = PAGES[path]
            self.send(200, content_type, (FOLDER / "web" / name).read_bytes())
        else:
            self.send_json(404, {"error": "Page not found"})

    def do_POST(self):
        if urlsplit(self.path).path != "/api/report":
            self.send_json(404, {"error": "Page not found"})
            return
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal():
            self.send_json(411, {"error": "The file size is missing"})
        elif int(length) > MAX_UPLOAD:
            self.send_json(413, {"error": "The file is larger than 2 MB"})
        else:
            self.send_report(self.rfile.read(int(length)))

    def send_report(self, data):
        try:
            answer = make_answer(data, *read_settings(urlsplit(self.path).query))
        except ValueError as problem:
            self.send_json(400, {"error": str(problem)})
        else:
            self.send_json(200, answer)

    def send_json(self, status, answer):
        self.send(status, "application/json; charset=utf-8", json.dumps(answer).encode())

    def send(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        """Keep the terminal quiet."""


class Server(ThreadingHTTPServer):
    # On Windows, reusing an address lets two programs share one port by mistake
    allow_reuse_address = os.name != "nt"


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m mb1.dashboard",
                                     description="Open the stock dashboard in your browser.")
    parser.add_argument("--port", type=int, default=8000, help="default: %(default)s")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    options = parser.parse_args(argv)

    try:
        server = Server(("127.0.0.1", options.port), Handler)  # this computer only
    except (OSError, OverflowError):
        print(f"Cannot use port {options.port}. Try another: "
              "python -m mb1.dashboard --port 8080")
        return 1

    address = f"http://127.0.0.1:{server.server_port}"
    print(f"Dashboard: {address}\nPress Ctrl+C to stop.", flush=True)
    if not options.no_browser:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
