# 1065 Park 13AB — living room 3D mock-up

Directional design tool for the 13AB living room: swap wall finishes, floor, fireplace surround,
fabrics and lighting; drag furniture; add real products from links; save shared versions.

- `index.html` — the whole app (three.js from CDN)
- `api/data.js` — shared saved versions + items (Vercel Blob, private store, `BLOB_READ_WRITE_TOKEN`)
- `api/meta.js` — reads a product link (title, photo, price, dimensions where published)
- `api/img.js` — image proxy so product photos can be used as textures

Deploy: import this repo in Vercel (framework: Other), then Storage → Create → Blob (private) and connect it to the project. Redeploy once.

Photoreal renders: `api/render.js` sends a capture of the current 3D view to Replicate (`google/nano-banana-pro`) and saves results to Blob (`lr13ab/files/r<id>.jpg`, listed in `data.json` → `renders`). Needs `REPLICATE_API_TOKEN` (Settings → Environment Variables; mark it Sensitive). Optional `RENDER_DAILY_CAP` (default 30/day, ~$0.15 each).

Primary bath tile views: `bath.html` (linked from the living room view bar as "🛁 Primary bath") is a 3D model of the primary bath seen from the door, with swappable tiles for the Pearl walls (shower + door wall) and the accent wall (toilet + vanity). `api/bath.js` renders it photoreal with the same Replicate model and token, and can re-render an earlier result with only one tile changed ("Swap") so options compare in the same photo. Renders are saved to Blob (`lr13ab/files/b<id>.jpg`, listed in `data.json` → `bathRenders`) and count toward the same daily cap.

Powder room: `powder.html` is the same tool for the powder room (de Gournay Phuljhari mural wall, Patagonia Azul stone fixture wall, checkerboard floor size). It posts to `api/bath.js` with `room: 'powder'`; renders carry a `room` field.

Kitchen: `kitchen.html` (linked from the living room view bar as "🍳 Kitchen") is a 3D kitchen and pantry model built from the v20 sheet, IKD REV2 and later markups. Swap cabinet paint/wood, door style, counters, backsplash, floor, hardware and upholstery; drag cabinets; paste a product link or upload a sample photo to use as a surface; client-side path-traced photoreal render (three-gpu-pathtracer). State and named schemes live in Blob at `lr13ab/kitchen.json` via `api/kitchen.js`; the chat box posts to `api/kitchen-ai.js` (same AI auth as `api/ai.js`). Uploads reuse `api/upload.js` / `api/file.js`; link photos reuse `api/meta.js` / `api/img.js`.

Kitchen finishes: each cabinet group (perimeter, pantry, island/fridge/bench) has its own door style, an optional door-style photo (uploaded, then matched to the closest modeled style by `api/kitchen-ai.js`), and a paint lookup. `api/paint.js` resolves Benjamin Moore and Sherwin-Williams names or codes to the exact color published on the maker's color page (names are mapped to a code by Claude first); other brands return Claude's estimate flagged `exact:false`. The range is an AGA Elise 36" induction with its Classic and Soho colors (approximate; AGA publishes no color values) and knob/handle finishes; cabinets can match the range color. The floor defaults to Floor & Decor Louie Herringbone (101457992), loaded at runtime through `api/img.js`, with a drawn herringbone fallback.
Countertops default to Daltile Taj Mahal quartzite (Q801), polished/honed/leathered, from Daltile's slab photo via `api/img.js`, mirror-repeated past one slab (~126").

Crown molding: `/crown` (crown.html, linked from the living room view bar) compares four stepped crown profiles in the same ceiling corner. Renders are static files in `crown/`: `profile-N.png` are install-orientation cross-sections drawn from the vendor drawings, `base-N.png` are exact three.js corners built from those sections, and `render-N.jpg` are Nano Banana Pro (google/gemini-3-pro-image via AI Gateway) photoreal passes made through `api/crown.js` (POST {prompt, refs}). The page never generates on load.
