"""YADUVEER QUANT OS — Native PyWebView Desktop Launcher.

Starts the FastAPI backend (`backend/mock_server.py`) on 127.0.0.1:8000 if not
already listening, waits for `/api/os/status`, opens `/dashboard/os` inside a
1440x900 native PyWebView window (title: YADUVEER QUANT OS), and shuts down
cleanly. Falls back gracefully to the system default browser if `pywebview` is
not installed.
"""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"

API_HOST = "127.0.0.1"
API_PORT = int(os.getenv("QUANT_OS_API_PORT", "8000"))
UI_PORT = int(os.getenv("QUANT_OS_UI_PORT", "3000"))
STATUS_URL = f"http://{API_HOST}:{API_PORT}/api/os/status"
UI_URL = os.getenv("QUANT_OS_UI_URL", f"http://{API_HOST}:{UI_PORT}/dashboard/os")
WINDOW_TITLE = "YADUVEER QUANT OS"
WINDOW_WIDTH = 1440
WINDOW_HEIGHT = 900


def _is_port_open(host: str, port: int, timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _wait_for_http(url: str, timeout_sec: float = 25.0) -> bool:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2.0) as resp:
                if 200 <= resp.status < 400:
                    return True
        except (urllib.error.URLError, OSError, ValueError):
            time.sleep(0.4)
    return False


def _start_backend_thread() -> tuple[object | None, threading.Thread | None]:
    if _is_port_open(API_HOST, API_PORT):
        print(f"[launcher] Backend already running on http://{API_HOST}:{API_PORT}")
        return None, None

    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))

    import uvicorn
    import mock_server

    config = uvicorn.Config(
        mock_server.app,
        host=API_HOST,
        port=API_PORT,
        log_level="warning",
        lifespan="on",
    )
    server = uvicorn.Server(config)

    def _run() -> None:
        server.run()

    thread = threading.Thread(target=_run, name="quant-os-fastapi", daemon=True)
    thread.start()
    print(f"[launcher] Starting FastAPI backend on http://{API_HOST}:{API_PORT} ...")
    return server, thread


def _start_frontend_if_needed() -> subprocess.Popen | None:
    if _is_port_open(API_HOST, UI_PORT):
        print(f"[launcher] Frontend already running on http://{API_HOST}:{UI_PORT}")
        return None

    if not (FRONTEND_DIR / "package.json").exists():
        print(f"[launcher] Warning: frontend/package.json not found; serving API docs URL.")
        return None

    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
    print(f"[launcher] Starting Next.js frontend on http://{API_HOST}:{UI_PORT} ...")
    creationflags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    return subprocess.Popen(
        [npm_cmd, "run", "dev", "--", "-p", str(UI_PORT)],
        cwd=str(FRONTEND_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )


def _shutdown(server: object | None, frontend_proc: subprocess.Popen | None) -> None:
    if server is not None:
        try:
            setattr(server, "should_exit", True)
        except Exception:
            pass
    if frontend_proc is not None and frontend_proc.poll() is None:
        try:
            frontend_proc.terminate()
            frontend_proc.wait(timeout=3.0)
        except Exception:
            try:
                frontend_proc.kill()
            except Exception:
                pass


def main() -> int:
    server = None
    frontend_proc = None
    try:
        server, _ = _start_backend_thread()
        if not _wait_for_http(STATUS_URL, timeout_sec=25.0):
            print(f"[launcher] Warning: {STATUS_URL} did not respond within 25s; continuing.")
        else:
            print(f"[launcher] Backend healthy: {STATUS_URL}")

        frontend_proc = _start_frontend_if_needed()
        target_url = UI_URL
        if frontend_proc is not None:
            if not _wait_for_http(f"http://{API_HOST}:{UI_PORT}", timeout_sec=35.0):
                print("[launcher] Warning: Frontend did not respond in 35s; falling back to /docs.")
                target_url = f"http://{API_HOST}:{API_PORT}/docs"

        try:
            import webview  # type: ignore[import-not-found]
        except ImportError:
            print("[launcher] pywebview is not installed; opening default browser instead.")
            print("[launcher] Install native shell with: pip install -r backend/requirements-desktop.txt")
            webbrowser.open(target_url)
            print("[launcher] Running headless server. Press Ctrl+C to exit.")
            while True:
                time.sleep(1.0)
            return 0

        print(f"[launcher] Opening PyWebView ({WINDOW_WIDTH}x{WINDOW_HEIGHT}): {target_url}")
        webview.create_window(
            WINDOW_TITLE,
            target_url,
            width=WINDOW_WIDTH,
            height=WINDOW_HEIGHT,
            min_size=(1100, 720),
            background_color="#0a0c11",
        )
        webview.start(debug=False)
        return 0
    except KeyboardInterrupt:
        print("\n[launcher] Interrupted — shutting down cleanly.")
        return 0
    finally:
        _shutdown(server, frontend_proc)


if __name__ == "__main__":
    raise SystemExit(main())
