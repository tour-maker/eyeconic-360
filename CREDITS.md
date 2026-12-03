# Credits and licences (commercial use)

| Component | Licence | Used for |
|---|---|---|
| SAM 2.1 Hiera Tiny (Meta) | Apache 2.0 | Object masks (build time only) |
| React, React DOM | MIT | Visitor app |
| Zustand | MIT | App state |
| Vite, @vitejs/plugin-react, TypeScript | MIT / Apache 2.0 | Build |
| qrcode-generator | MIT | QR code on the take-home screen |
| Gambetta (Indian Type Foundry, Fontshare) | ITF Free Font License 2.0: free for commercial use, self-hosting allowed | Headline font, bundled with the site (`web/src/fonts`, files unmodified) |
| Switzer (Indian Type Foundry, Fontshare) | ITF Free Font License 2.0: free for commercial use, self-hosting allowed | UI and body font, bundled with the site (`web/src/fonts`, files unmodified) |
| pdf.js (pdfjs-dist) | Apache 2.0 | Shows brochure pages in the browser ("Use your own"); loaded only when a PDF is chosen |
| React Flow (@xyflow/react, @xyflow/system) | MIT | Admin node canvas |
| d3-zoom, d3-drag, d3-selection and related d3 modules | ISC | Used inside React Flow (admin only) |
| dagre (@dagrejs/dagre, @dagrejs/graphlib) | MIT | Admin auto-layout |
| potrace 1.16 | GPL 2 | Tracing the logo into SVG (build tool only, run once; not shipped) |
| Playwright | Apache 2.0 | Automated browser tests (dev only) |
| Lighthouse | Apache 2.0 | Speed and accessibility checks (dev only) |
| NumPy, SciPy, OpenCV, Pillow | BSD / Apache 2.0 / HPND | Room-pack build scripts |

Sample room photos are flat crops of Poly Haven panoramas (CC0): Lythwood Lounge https://polyhaven.com/a/lythwood_lounge, Relax Inn Seaview Suite https://polyhaven.com/a/relax_inn_seaview_suite, Kiara Interior https://polyhaven.com/a/kiara_interior. They are replaced by the real expo flat photos.

The 360Eye logo belongs to 360Eye. `brand/360eye-logo.svg` is a trace of the supplied PNG.
Colour names in `dataset.json` are common descriptive names, not paint-brand shade names.
Preview images: placeholders are drawn in the browser by our own code (`web/src/swatch.ts`), no third-party textures. AI previews (when `AI_IMAGE_KEY` is set) come from the OpenAI Images API; under OpenAI's terms the output belongs to us and can be used commercially. Uploaded previews must be images 360Eye owns or has licensed. The Floor previews (floor-previews.zip, 18 images) are computer-made material images supplied by the team; its README says no AI, no stock photos, free to use.

Font licence note: the ITF Free Font License forbids modifying the font files (no subsetting or conversion) and redistributing them, for example in a public repository or font library. The files are used as downloaded and only served by our own site. Keep this repository private, or remove `web/src/fonts` before making it public. Licence text: `web/src/fonts/ITF-Free-Font-License.txt`.

AI images made with Cloudflare Workers AI (`tools/generate_missing.py`, December 2026): model `@cf/black-forest-labs/flux-1-schnell`, FLUX.1 [schnell] by Black Forest Labs, released under the Apache 2.0 licence. The model card says: "Released under the apache-2.0 licence, the model can be used for personal, scientific, and commercial purposes." (https://huggingface.co/black-forest-labs/FLUX.1-schnell). Cloudflare lists the Black Forest Labs terms for the hosted model (https://bfl.ai/legal/terms-of-service) and zero data retention. Only Cloudflare's free daily allowance was used. These images are imported as not approved, so each one is reviewed in the admin before it counts as final. ChatGPT-made images supplied by the team are covered by OpenAI's terms (output belongs to us, commercial use allowed).
