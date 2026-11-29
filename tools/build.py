#!/usr/bin/env python3
"""Bundle HA Buddy into one self-contained file: dist/ha-buddy.html (no external files needed)."""
import base64, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text()
font = base64.b64encode((root / 'vendor/mdi/materialdesignicons-webfont.woff2').read_bytes()).decode()
html = html.replace('url(vendor/mdi/materialdesignicons-webfont.woff2)', f'url(data:font/woff2;base64,{font})')
def inline(m):
    src = (root / m.group(1)).read_text().replace('</script', '<\\/script')
    return f'<script>\n{src}\n</script>'
html = re.sub(r'<script src="([^"]+)"></script>', inline, html)
out = root / 'dist' / 'ha-buddy.html'
out.parent.mkdir(exist_ok=True)
out.write_text(html)
print(f'wrote {out} ({out.stat().st_size // 1024} KB)')
