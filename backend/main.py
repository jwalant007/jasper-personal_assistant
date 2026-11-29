"""
J.A.S.P.E.R. OS - High-Performance Backend Entrypoint
Powered by FastAPI, WebSockets, and Asynchronous Event Bus.
"""

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pathlib import Path
import os
import uvicorn

from backend.config import config_manager
from backend.api.routes import router as api_router
from core.event_bus.bus import event_bus

app = FastAPI(
    title="J.A.S.P.E.R. OS Core",
    description="Intelligent Personal AI Operating Environment Backend",
    version="2.0.0"
)

# CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount REST API
app.include_router(api_router, prefix="/api")


# WebSocket Endpoint for Real-time Streaming & Telemetry
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    event_bus.register_ws(websocket)
    try:
        # Send initial handshake
        await websocket.send_json({
            "topic": "system:connected",
            "source": "jasper_core",
            "data": {
                "message": "Connected to J.A.S.P.E.R. OS Event Bus",
                "version": config_manager.config.system.version
            }
        })
        while True:
            # Keep connection open and receive client pings
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        event_bus.unregister_ws(websocket)
    except Exception as e:
        event_bus.unregister_ws(websocket)


# Mount Frontend Static Assets if built
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "client" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="static")


if __name__ == "__main__":
    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", 8000))
    print(f"[*] Starting J.A.S.P.E.R. OS Core Server on http://{host}:{port}")
    uvicorn.run("backend.main:app", host=host, port=port, reload=False)
