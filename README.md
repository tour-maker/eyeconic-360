# Agneya Interior Studio (tap-and-change)

A fast static website: tap a gold dot on a real room photo, pick one of 3 options or a colour/finish, compare before/after, and share the design on WhatsApp. No server.

## Run locally
```sh
cd web && npm install && npm run build && npx vite preview   # http://localhost:4173
```

## Deploy (Vercel)
The Vercel project's root is `web/` (`web/vercel.json`: build `npm run build`, output `dist`, all paths fall back to `index.html` so design links work).
```sh
cd web && npx vercel --prod
```
Set `VITE_SITE_URL` in `web/.env.production` to the live domain; it is used for the WhatsApp link-preview image.

## Design links
Every choice lives in the URL, e.g. `/living?sofa=emerald-velvet&wall=sage&curtains=green-velvet.blush&bedroom.ac=matte-black`.
Path = room on screen; keys = objects (other rooms prefixed `bedroom.`); values = product short name, finish id, or `product.finish`. Opening the link restores the exact design. Drawn shapes are not included in links.

## Room data
- Source data: `studio/` (catalogue, room.json, photo.jpg, 8-bit PNG masks, PNG patches).
- Rebuild masks and placeholder patches: `~/.cache/agneya/sam2-venv/bin/python tools/build_rooms.py` (boxes in `tools/rooms_config.py`).
- Copy to the website, compressed (WebP photos and patches, PNG masks): `../.venv-ai/bin/python tools/export_web.py`.
- Link-preview image: `../.venv-ai/bin/python tools/make_og.py`.
- Rooms shown are listed in `studio/rooms/index.json` (a kitchen pack exists but is hidden).

## Tests
With the site running: `node tests/site.mjs [url]` (desktop 1440, iPad 1024, phone 390: taps, pixel compare outside objects = 0, design link restore in a fresh browser, WhatsApp/Web Share, QR; screenshots in `screenshots/`) and `node tests/speed4g.mjs [url]`.
