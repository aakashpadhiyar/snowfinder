#!/usr/bin/env python3
"""Snowfinder dev server — Python stdlib only (no npm, no pip).
Serves this folder and GET /api/ip: detects the caller's IP and returns its location, cached 1 h.
Run: python3 server.py   ->  http://localhost:8000"""
import json, sys, time, ipaddress, urllib.request
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

CACHE = {}  # ip -> (timestamp, place)
# ponytail: IP->location needs a geo database; we query free lookup services server-side (cached). Swap in a local DB-IP/MaxMind file here for fully offline.
SOURCES = [
    ("https://ipwho.is/{ip}", lambda r: r["success"] and dict(name=r["city"], admin1=r["region"], country=r["country"], country_code=r["country_code"], latitude=r["latitude"], longitude=r["longitude"])),
    ("https://get.geojs.io/v1/ip/geo/{ip}.json", lambda r: dict(name=r["city"], admin1=r["region"], country=r["country"], country_code=r["country_code"], latitude=float(r["latitude"]), longitude=float(r["longitude"]))),
]

def lookup(ip):
    hit = CACHE.get(ip)
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    for url, parse in SOURCES:
        try:
            with urllib.request.urlopen(url.format(ip=ip), timeout=4) as f:
                place = parse(json.load(f))
            if place:
                CACHE[ip] = (time.time(), place)
                return place
        except Exception:
            continue

class H(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] != "/api/ip":
            return super().do_GET()
        ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
        try:  # private/loopback = running locally, so the server's own public IP is the user's
            ip = "" if ipaddress.ip_address(ip).is_private else ip
        except ValueError:
            ip = ""
        place = lookup(ip)
        body = json.dumps(place or {"error": "lookup failed"}).encode()
        self.send_response(200 if place else 502)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "private, max-age=3600")
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a): pass

if __name__ == "__main__":
    host, port = ("0.0.0.0" if "--public" in sys.argv else "127.0.0.1"), 8000
    print(f"Snowfinder on http://{'localhost' if host == '127.0.0.1' else host}:{port}")
    ThreadingHTTPServer((host, port), H).serve_forever()
