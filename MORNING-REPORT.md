# Morning report: 3 December 2026

Everything you asked for last night is done, tested, committed to `main` and live at **https://eyeconic360.vercel.app** (admin: **/admin**). The old address still redirects.

## What's done

**1. Dataset ready for the ChatGPT zips**
- Name matching now ignores the differences between "&" and "and" and between "×" and "x", plus hyphens, spaces and plural "s". It also drops finish words in front of a size, so "Glossy-800x1600" matches 800 × 1600 and "Matt-600x600" matches 600 × 600.
- Every type, variant and colour on your list is in. Nothing was deleted, and nothing had to be archived, because every type on the list already existed.
- 12 new variants and 71 colour entries were added, all with hex codes.
- Some names on your list matched variants that already exist, so I used those instead of making near-duplicates:

  | Your name | Existing variant used |
  |---|---|
  | Fluted wood | Fluted |
  | Moulding | Moulded |
  | Vase | Vases |
  | Handle-less | Handleless |

- A fake zip with your exact folder names gave **123 matched, 0 unmatched** (`tests/chatgpt-zip-dryrun.txt`).

**2. Admin canvas as a moodboard**
- Each category is its own column, side by side from Floor to Decor, with exactly 120 px between columns.
- Inside a column the tree runs top to bottom: Category → Types → each type's Variants in a row → each variant's Colours box directly underneath.
- Each column has a faint tint and its name pinned at the top while you scroll. Category chips in the top bar jump to a column.
- The arrows still collapse and expand Category and Type boxes. A collapsed category becomes a narrow column and the rest move left.
- The mouse wheel now scrolls the board; pinch or Ctrl + wheel zooms.
- It opens with Floor and Wall side by side. The test checked 148 variant boxes and 148 Colours boxes: no overlaps, correct order and rows, and all edges present.

**3. Floor zip (RoomStudio_Floor_Images.zip)**
- First I added the 6 tile colours (hex codes chosen by me):

  | Variant | Colours added |
  |---|---|
  | 800 × 1600 | Glossy white #F4F3EF, Ivory beige #E4D9C4, Light grey #C9C9C6 |
  | 600 × 600 | Grey #9B9C9C, Beige #D8C8AE, Charcoal #444647 |

- Dry run: **33 matched, 0 unmatched** (full table below), so I applied all 33.
- They're saved as 512 × 512 WebP and marked Approved.
- Your zip file in Downloads was only read, never changed.

## Dry-run table

```
FILE                                                   RESULT                          TARGET / REASON
Floor/Granite/Polished/black-galaxy.jpg                match                           Floor › Granite › Polished › Black galaxy · replaces approved image
Floor/Granite/Polished/kashmir-white.jpg               match                           Floor › Granite › Polished › Kashmir white
Floor/Granite/Polished/steel-grey.jpg                  match                           Floor › Granite › Polished › Steel grey · replaces approved image
Floor/Granite/Polished/tan-brown.jpg                   match                           Floor › Granite › Polished › Tan brown · replaces approved image
Floor/Marble/Book-matched/calacatta-gold.jpg           match                           Floor › Marble › Book-matched › Calacatta gold
Floor/Marble/Book-matched/nero-black.jpg               match                           Floor › Marble › Book-matched › Nero black
Floor/Marble/Book-matched/statuario-white.jpg          match                           Floor › Marble › Book-matched › Statuario white
Floor/Marble/European/botticino-beige.jpg              match                           Floor › Marble › European › Botticino beige
Floor/Marble/European/carrara-white.jpg                match                           Floor › Marble › European › Carrara white
Floor/Marble/European/emperador-brown.jpg              match                           Floor › Marble › European › Emperador brown
Floor/Marble/Indian/ambaji-white.jpg                   match                           Floor › Marble › Indian › Ambaji white
Floor/Marble/Indian/katni-beige.jpg                    match                           Floor › Marble › Indian › Katni beige
Floor/Marble/Indian/makrana-white.jpg                  match                           Floor › Marble › Indian › Makrana white
Floor/Marble/Indian/udaipur-green.jpg                  match                           Floor › Marble › Indian › Udaipur green
Floor/Marble/Italian/calacatta-gold.jpg                match                           Floor › Marble › Italian › Calacatta gold
Floor/Marble/Italian/carrara-grey.jpg                  match                           Floor › Marble › Italian › Carrara grey
Floor/Marble/Italian/statuario-white.jpg               match                           Floor › Marble › Italian › Statuario white
Floor/Vitrified-tile/Glossy-800x1600/glossy-white.jpg  match (exact, variant alias)    Floor › Vitrified tile › 800 x 1600 › Glossy white
Floor/Vitrified-tile/Glossy-800x1600/ivory-beige.jpg   match (exact, variant alias)    Floor › Vitrified tile › 800 x 1600 › Ivory beige
Floor/Vitrified-tile/Glossy-800x1600/light-grey.jpg    match (exact, variant alias)    Floor › Vitrified tile › 800 x 1600 › Light grey
Floor/Vitrified-tile/Matt-600x600/beige.jpg            match (exact, variant alias)    Floor › Vitrified tile › 600 x 600 › Beige
Floor/Vitrified-tile/Matt-600x600/charcoal.jpg         match (exact, variant alias)    Floor › Vitrified tile › 600 x 600 › Charcoal
Floor/Vitrified-tile/Matt-600x600/grey.jpg             match (exact, variant alias)    Floor › Vitrified tile › 600 x 600 › Grey
Floor/Vitrified-tile/Wood-look-plank/natural-oak.jpg   match                           Floor › Vitrified tile › Wood-look plank › Natural oak
Floor/Vitrified-tile/Wood-look-plank/walnut.jpg        match                           Floor › Vitrified tile › Wood-look plank › Walnut
Floor/Wooden-flooring/Engineered/oak.jpg               match                           Floor › Wooden flooring › Engineered › Natural oak
Floor/Wooden-flooring/Engineered/teak.jpg              match                           Floor › Wooden flooring › Engineered › Teak
Floor/Wooden-flooring/Engineered/walnut.jpg            match                           Floor › Wooden flooring › Engineered › Walnut
Floor/Wooden-flooring/Herringbone/natural-oak.jpg      match                           Floor › Wooden flooring › Herringbone › Natural oak
Floor/Wooden-flooring/Herringbone/walnut.jpg           match                           Floor › Wooden flooring › Herringbone › Walnut
Floor/Wooden-flooring/Laminate/light-ash.jpg           match                           Floor › Wooden flooring › Laminate › Light ash
Floor/Wooden-flooring/Laminate/natural-oak.jpg         match                           Floor › Wooden flooring › Laminate › Natural oak
Floor/Wooden-flooring/Laminate/smoked-oak.jpg          match                           Floor › Wooden flooring › Laminate › Smoked oak

33 matched, 0 unmatched or skipped.
```

## Contact sheets

| Sheet | What it shows |
|---|---|
| ![](screenshots/floor-contact-previews.png) | **All 33 images**, labelled Type › Variant › Colour, with each colour's hex chip (`screenshots/floor-contact-previews.png`) |
| ![](screenshots/floor-contact-admin.png) | **Admin Colours side panel** for all 11 Floor variants that have images. Green dot = Approved, orange dot = still a placeholder (`screenshots/floor-contact-admin.png`) |
| ![](screenshots/floor-contact-visitor.png) | **Visitor colour swatches** for the same 11 variants (`screenshots/floor-contact-visitor.png`) |

About the visitor sheet: the demo rooms have no marble, tile, wood or granite floor (the living-room floor is carpet). The test pointed the living-room floor at each Floor type inside the browser only. No data was changed for it.

Moodboard screenshots are `screenshots/admin-21` to `admin-26` (opening view, scrolled view, Kitchen chip, Marble in its column, Floor collapsed, Colours panel).

## Tests (all passing, also against the live site)

- **Admin:** moodboard layout, Floor previews, colour previews, preview generate/upload/save, and "Generate missing" (bulk, with free mock AI).
- **Floor contact sheets:** all 33 images Approved and loading, in the admin and in the visitor swatches.
- **Visitor:** 1440, 1024, 768 and 390 px; 0 pixels changed outside selections; links, share and QR; "Use your own" photo and brochure.

Two failures happened during the run, and both were fixed in the tests themselves; no data was changed to make anything pass:
1. Old tests still expected the previous layout.
2. On the live site, one check looked before the images had finished downloading. It now waits for them.

Some tests write test images and data. Each time, I restored the committed dataset from git and removed only the test-made files. Your 33 images were committed before any test ran.

## Needs you

1. **The images are room scenes, not close-ups.** In the visitor's small round swatches you mostly see the room, so the floor itself is hard to read. I can either zoom the swatch into the lower part of the image (where the floor is), or you can make the next zips as close-ups. Tell me which.
2. **Three granite images were replaced.** Granite › Polished: Black galaxy, Tan brown and Steel grey now use your new images. The earlier ones from floor-previews.zip are still in git history if you want them back.
3. **Engineered "oak.jpg" was placed on "Natural oak".** That variant's colour called Oak is named "Natural oak". Rename the file or the colour if you meant a different oak.
4. **Tile colour lists are long.** 600 × 600 and 800 × 1600 still also contain the 12 stone colours from the start (15 in total). I didn't remove anything; remove the old ones in the Colours panel if you want only your 3 tile colours.
5. **Floor variants still without images** (they show placeholders):

   | Type | Variants |
   |---|---|
   | Vitrified tile | 800 × 800, 600 × 1200, and most of Wood-look plank's colours |
   | Wooden flooring | Solid wood, plus several colours of Laminate, Engineered and Herringbone |
   | Granite | Flamed, Leather |

   All other categories have no images yet.
6. **The live admin is still read-only.** Add `GITHUB_TOKEN` in Vercel so saving works from the live site. AI previews need `AI_IMAGE_KEY`.
7. **"Wall" vs "Walls".** The category is named "Wall"; "Walls" also matches it for imports. Rename it in the admin if you prefer.
8. **caffeinate** kept the Mac awake overnight. I stopped it when everything was finished.

## Commits (all on main)

- `fcb13aa` Dataset ready for the ChatGPT zips (aliases, name matching, new variants and colours)
- `44afd9b` Moodboard canvas
- `bd336d5` 33 Floor colour previews, Approved
- `f47527b` Floor contact sheets and test updates
- the last commit holds this report and the contact sheets rebuilt from the live site
