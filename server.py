import argparse
import json
import sqlite3
from contextlib import closing
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DB = ROOT / "points.sqlite3"
PAGES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/zones.html": "zones.html",
    "/add.html": "add.html",
    "/style.css": "style.css",
    "/site.js": "site.js",
    "/antenna.gif": "antenna.gif",
}
TYPES = {
    ".html": "text/html; charset=windows-1251",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".gif": "image/gif",
}


INITIAL_POINTS = [
    (54.9995, 82.8665, "102", "Дорожное радио"),
    (55.0135, 82.8752, "102", "Дорожное радио"),
    (55.0323, 82.9083, "102", "Дорожное радио"),
    (54.9884, 82.9194, "102", "Дорожное радио"),
    (55.0042, 82.9240, "102", "Дорожное радио"),
    (55.0317, 82.9097, "103.2", "Европа Плюс"),
    (55.0464, 82.8990, "103.2", "Европа Плюс"),
    (55.0685, 82.9301, "103.2", "Европа Плюс"),
    (55.0505, 82.9775, "103.2", "Европа Плюс"),
    (55.0179, 82.9573, "103.2", "Европа Плюс"),
]


SCHEMA = "(id INTEGER PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, mhz TEXT NOT NULL, station TEXT NOT NULL DEFAULT '')"


def init_db():
    with closing(sqlite3.connect(DB)) as db, db:
        db.execute("PRAGMA secure_delete = ON")
        db.execute("BEGIN IMMEDIATE")
        if db.execute("PRAGMA user_version").fetchone()[0] >= 3:
            return
        cols = {row[1] for row in db.execute("PRAGMA table_info(points)")}
        already_populated = db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'site_meta'").fetchone()
        if cols and "station" not in cols:
            db.execute("ALTER TABLE points RENAME TO old_points")
            db.execute("CREATE TABLE points " + SCHEMA)
            db.execute("INSERT INTO points (id, lat, lon, mhz) SELECT id, lat, lon, mhz FROM old_points")
            for freq, station in dict((point[2], point[3]) for point in INITIAL_POINTS).items():
                db.execute("UPDATE points SET station = ? WHERE mhz = ?", (station, freq))
            db.execute("DROP TABLE old_points")
        db.execute("CREATE TABLE IF NOT EXISTS points " + SCHEMA)
        if not already_populated:
            db.executemany(
                "INSERT INTO points (lat, lon, mhz, station) VALUES (?, ?, ?, ?)",
                INITIAL_POINTS,
            )
        db.execute("DROP TABLE IF EXISTS site_meta")
        db.execute("PRAGMA user_version = 3")


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, kind, body):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        if kind.startswith("application/json"):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def json(self, code, data):
        self.reply(code, "application/json; charset=utf-8", json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/points":
            with closing(sqlite3.connect(DB)) as db:
                rows = db.execute("SELECT lat, lon, mhz, station FROM points ORDER BY mhz, id").fetchall()
            self.json(200, rows)
            return
        if path not in PAGES:
            self.send_error(404)
            return
        file = ROOT / PAGES[path]
        self.reply(200, TYPES[file.suffix], file.read_bytes())

    def do_POST(self):
        if urlsplit(self.path).path != "/api/points":
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 2048:
                raise ValueError
            raw = json.loads(self.rfile.read(size))
            lat, lon, mhz = [Decimal(str(raw[key]).strip().replace(",", ".")) for key in ("lat", "lon", "mhz")]
            if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 < mhz <= 1000000):
                raise ValueError
            mhz = format(mhz.quantize(Decimal("0.000001")), "f").rstrip("0").rstrip(".")
            if mhz == "0":
                raise ValueError
        except (InvalidOperation, ValueError, KeyError, TypeError):
            self.json(400, {"message": "Проверьте координаты и частоту в МГц."})
            return
        station = raw.get("station", "")
        if not isinstance(station, str) or len(station.strip()) > 100:
            self.json(400, {"message": "Название станции должно быть не длиннее 100 символов."})
            return
        with closing(sqlite3.connect(DB)) as db, db:
            db.execute(
                "INSERT INTO points (lat, lon, mhz, station) VALUES (?, ?, ?, ?)",
                (float(lat), float(lon), mhz, station.strip()),
            )
        self.json(201, {"message": "Точка добавлена."})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    init_db()
    with ThreadingHTTPServer((args.host, args.port), Handler) as server:
        print(f"http://{args.host}:{server.server_port}", flush=True)
        server.serve_forever()

