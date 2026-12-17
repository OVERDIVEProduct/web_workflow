"""Use the dedicated loopback stack only. No live board IDs, credentials or URLs."""
import json
import pathlib
import subprocess

BASE = "http://127.0.0.1:5198"


def db(*args):
    script = pathlib.Path(__file__).with_name("board-lock-db.mjs")
    return json.loads(subprocess.check_output(["node", script, *args]))
