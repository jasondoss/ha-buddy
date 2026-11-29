# HA Buddy 🧹🐇

A fast, keyboard-friendly cleanup bench for Home Assistant **automations, scripts and scenes**.
Paste in your YAML, then rename, describe, categorize, label and delete things in one long list that never loses your place. When you're done, take the results back to HA.

Every uncategorized item is a **dust bunny** 🐇. Sweep them all and you get a parade.

## Why

HA's built-in editor makes cleanup slow: lots of clicks per rename, a full page load per item, and the list forgets your scroll position. HA Buddy puts everything on one screen:

- Inline rename and description editing. **Enter** saves and jumps to the next row.
- **Speed mode:** click a row, then press `1`–`9` to set its category and move to the next one.
- Bulk actions: set a category, add or remove labels, find & replace in names (regex works), mark for delete.
- Filters: uncategorized, no description, stale (not run in 90+ days), problems (duplicate names, no `id`), changed, to-delete.
- **Icons:** the same Material Design Icons HA uses, with a searchable picker that suggests icons from the item's name (press `i` on a row), plus a 🎲 button for the indecisive.
- Peek at any item's YAML without leaving the list.
- Your work is saved in the browser (localStorage), so you can stop halfway and come back later.

## Run it

It's a static page with no build step and no server.

- **Easiest:** download `dist/ha-buddy.html` and open it. It's one self-contained file with everything built in.
- Or open `index.html` from a full checkout. It needs the `vendor/` folder next to it.
- **From HA itself:** copy the folder to `/config/www/ha-buddy/`, then open `http://<ha>:8123/local/ha-buddy/index.html`. (Anything in `/config/www` can be reached without logging in. That's fine here, because the page holds no data. Your data stays in your own browser.)
- **Any web server** (Caddy, nginx, an LXC) works too. Just serve the folder.

## Workflow

1. **Import from HA:** paste a read-only snippet into the browser console (F12) on your HA page. It copies your automations, scripts and scenes plus their categories, labels, icons, on/off state and last-run times to the clipboard. Paste that into HA Buddy. *(Or paste `automations.yaml` / `scripts.yaml` / `scenes.yaml` by hand.)*
2. **Tidy up.**
3. **Export / Apply.** The default is **one snippet that does everything** through HA's own APIs: the config API (the same one the UI editor uses) for names, descriptions, script/scene icons and deletes, and the registry websocket for categories, labels and automation icons. HA writes the files and reloads by itself.

   Prefer files? Switch to "I'll paste YAML files myself":
   - **YAML:** copy the patched file(s) back over `/config/*.yaml`, then Developer tools → YAML → reload. Only the lines you edited change; comments and formatting stay as they were.
   - **Icons:** script and scene icons go into their YAML (`icon:`). Automation icons can only be set in the HA registry, so they go through the console snippet. So does any script or scene icon HA has already overridden there.
- **Categories & labels:** these don't live in YAML. HA keeps them in its entity registry. HA Buddy writes a small console snippet that uses HA's own websocket API (`hass.callWS`) to create any missing categories and labels and assign them. Paste it into the console on your HA page.
4. Click **"I applied it"** to reset the baseline.

Make a backup before you replace YAML files.

## Notes / limits

- Your HA can stay behind your firewall. HA Buddy never connects to HA. The snippets run in *your* browser tab on your HA page, and data moves through your clipboard.
- The API route can only edit what HA's UI can edit (`automations.yaml`, `scripts.yaml`, `scenes.yaml`). Anything defined in packages is reported as skipped.

- Items without an `id:` can't have categories or labels. HA needs a unique id to store them, and HA Buddy flags those items.
- Deleting an item from YAML leaves its old entity in the registry. Clean those up in Settings → Entities if they show up as unavailable.
- Renaming the `alias` doesn't change the `entity_id`.
- Label edits are applied as a diff (adds/removes), so labels that HA Buddy doesn't know about are never wiped.
- Category renames in the sidebar (double-click a category) are applied as real renames in HA when the old category exists there.

## Files

- `dist/ha-buddy.html`: single-file build. Regenerate it with `python3 tools/build.py` after changing anything.

- `index.html`: markup + styles
- `app.js`: everything else
- `vendor/js-yaml.min.js`: [js-yaml](https://github.com/nodeca/js-yaml) 4.1.0 (MIT)
- `vendor/mdi/`: [Material Design Icons](https://pictogrammers.com/library/mdi/) 7.4.47 webfont (Apache-2.0) + a generated search index (`icons.js`)
