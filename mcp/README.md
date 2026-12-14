# youwatch-notes (local MCP server)

Read-only MCP server (stdio, no dependencies, Node 18+) that lets local AI agents read YouWatch notes.
It reads the extension's data folder (default `~/Documents/Youwatch`, override with `YOUWATCH_DIR`):
`youwatch-data.json` (`notes`, `pad:<videoId>`) and `frames/<id>.json` (frame notes with images).
The extension's folder sync (backup-core.js) already writes everything it needs, so the extension itself is unchanged.
This folder sits outside `youwatch/`, so neither store/build.py build includes it.

Tools: list_videos_with_notes, search_notes, get_video_notes, get_frame_note (returns the drawn-on thumbnail as an image).

Add it to any MCP client as a stdio server: `node mcp/youwatch-notes.mjs`.
