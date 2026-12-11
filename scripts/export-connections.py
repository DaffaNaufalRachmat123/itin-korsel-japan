"""Export the original pin and rail inputs for build-connections.py (Playwright + Chrome)."""
import json
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

with sync_playwright() as browser:
    page = browser.chromium.launch(channel='chrome').new_page()
    page.route('https://maps.googleapis.com/**', lambda route: route.abort())
    page.goto(Path(__file__).resolve().parents[1].joinpath('index.html').as_uri())
    data = page.evaluate('''() => [...baseline].map(([date, rows]) => {
      const {entries,geometry}=enrich(date,rows,{original:true});
      return {date,entries:entries.map(({id,position})=>({id,position})),
        geometry:geometry.map(({entry,path,kind,source,alternative,rel})=>({id:entry.id,path,kind,source,alternative,rel}))};
    })''')
Path(sys.argv[1]).write_text(json.dumps(data))
