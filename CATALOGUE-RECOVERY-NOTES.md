# Catalogue data loss — what happened, what's fake, what to fix

Written 2026-12-10, after the incident on 2026-12-09. Read this before you touch the
`veneer`, `door`, `wall`, or `lighting` categories again.

## What actually went wrong

1. You asked to update the **Bathroom** catalogue from 4 supplier PDFs. I built that
   correctly and pushed it to Supabase — that part was fine.
2. The push used `saveDataset()`, which diffs the file I hand it against **whatever is
   live in the DB right now** and deletes anything live that isn't in my file.
3. My file (`studio/catalogue/dataset.json`, tracked in git) only ever had thin
   "Sample" placeholder data for 7 categories. But the **live Supabase DB** had a real,
   much bigger catalogue in those same categories — veneer, laminate, lighting, doors,
   wall art — added directly through the admin UI on 2026-12-08/09, never pulled back
   into git.
4. I didn't check the live DB state before pushing. The sync deleted all of that real
   data: variants, colours, variant_options for 7 brands (**Florenza, Welmica/BookMica,
   Philips, Doors India, WallMantra, Decoraids, AesthEdge**), roughly 1000+ products'
   worth of metadata.
5. **The photos were never deleted.** They live on S3 (`img.360eye.tech`) and there is
   no delete code path in this project's S3 client — only the database rows (names,
   codes, prices, which product belonged to which brand/type) were lost.
6. No recovery via Supabase backups: PITR is not available on the Free plan. No
   recovery via git: every commit, including unreachable ones, was checked — the real
   catalogue was never committed anywhere. No recovery via VPS backups: the only VPS
   backup job covers visitor room photos, not the catalogue DB.

**Bottom line: the DB metadata for 7 brands is permanently gone. Only the photos survived.**

## What I rebuilt from your 4 supplier PDFs (2026-12-10)

You gave me: `florenza-veener.pdf`, `9_4 SHAHID KAPOOR WITH BOOKMICA 5.0.pdf`
(Welmica/BookMica), the Philips Home Decorative Collection PDF, and the Doors India
catalog PDF. I matched each brand's surviving S3 photos back to real product
names/codes/prices extracted from these PDFs (OCR where the PDF was scanned), and
pushed **684 products across 4 categories** back into Supabase (rev 23 → 24, 0 rows
deleted). Confidence varies a lot by brand — this is the part to re-check once you have
the *real* original catalogue export:

| Category | Brand | Types | Products | How sure am I |
|---|---|---|---|---|
| Door | Doors India | 4 | 58 | **Exact.** S3 filenames are literally the product codes (`a1`, `e23`...) — no guessing. |
| Wall | Welmica/BookMica (laminate) | 1 | 180 | **Exact.** Every one matched a real design/colour name by numeric code in the catalogue text. |
| Wall | Welmica/BookMica (laminate-PVC) | 1 | 55 | **Fake names.** This PVC line isn't in the BookMica PDF at all — names are just the filename, title-cased (e.g. "3D 001"). No real product name behind these. |
| Veneer | Florenza | 13 (all but Handcrafted) | 167 | **Approximate.** OCR'd names from the catalogue pages, assigned in page order to photos in folder order. Right family/texture, but the exact photo↔name pairing within a section is not guaranteed. ~12 of 62 "Natural" names could not be read from the OCR at all — those got a generic "(unidentified swatch)" label. |
| Veneer | Florenza (Handcrafted) | 1 | 43 | **Exact codes.** `VHC1001`–`VHC1043`, confirmed sequential and printed in the catalogue, but I never got a genuine finish name for these — just "Handcrafted veneer VHC100X". |
| Lighting | Philips | 9 | 181 | **Fake pairing.** I have real codes/names/MRP prices from the catalogue's price list, but the S3 photo filenames (`cha-108`, `wal-2651`...) are just an old upload sequence number, not a Philips SKU — confirmed by checking: they run 42→2675 continuously across all light types with no relation to any catalogue code. So photos are paired to real catalogue entries **by position only** (Nth photo in a type = Nth price-list entry of that type). The name/price text is real; whether it's *that specific* fixture in the photo is not. |

Every uncertain entry above has `fields._approx: true` set on it in the JSON, so you can
query for exactly which ones to distrust — `approx` counts match the table above
(167 in Florenza non-handcrafted sections, 55 in laminate-PVC, 181 in all Philips types).

**One correction still pending:** the laminate-PVC `_approx` flag was wrongly left `false`
when I first pushed (rev 24) — fixed locally in both `dataset.json` files just now, but
**not yet pushed to Supabase** (needs your go-ahead, same as any other push from here on).

## Still completely orphaned — no source material at all

These 3 brands' photos are untouched in S3, with zero metadata, because no catalogue was
ever supplied for them:

| Brand | Photos | Why nothing's been done |
|---|---|---|
| WallMantra | 72 (paintings) | No public catalogue/SKU list exists anywhere online. Filenames are just `wm-001`...`wm-072` — no info in them. |
| Decoraids | 336 | No public catalogue either. Filenames (`art-deco/104-a`, `104-b`...) look like real product codes but nothing online ties them to names. |
| Asian Paints (wall texture) | 616 | **Different from the other two — this one IS recoverable.** Filenames (`txt1001cmb1001`...) are real Asian Paints texture+colour-combo codes, and Asian Paints publishes one public page per combo on their own site (confirmed real, e.g. `asianpaints.com/interior-textures/canvas-txt1010cmb1044.html`). Recovering all 616 would mean fetching ~616 individual web pages — you said skip it for now, but it's there whenever you want it done. |

## What to do tomorrow, once you have the real catalogue

For each brand above marked "approximate" or "fake names/pairing":
1. Get the real catalogue (PDF, Excel, whatever the supplier gives you) — ideally with
   product codes that match the S3 filenames, like Doors India's did.
2. Tell me the brand + where the real file is. I'll re-match every photo to its real
   code/name/price and replace the approximate entries — the S3 photos don't need to be
   touched, only the dataset rows.
3. Before any push, I'll show you the exact insert/update/delete diff against the then-
   current live DB first — that's now a hard rule after this incident, not optional.

## Rule now in place for every future catalogue push

Never run `saveDataset()` against a local file without first reading the live DB and
diffing non-target categories against it, and without showing you insert/update/delete
counts per table before committing. This incident happened because that check was
skipped once.
