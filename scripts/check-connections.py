"""Smoke-test every visible pin pair in Chrome and inspect each route join."""
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright

url = sys.argv[1] if len(sys.argv)>1 else Path(__file__).resolve().parents[1].joinpath('index.html').as_uri()
with sync_playwright() as browser:
    page = browser.chromium.launch(channel='chrome').new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda message: errors.append(message.text) if 'Google Maps JavaScript API error' in message.text else None)
    response = page.goto(url, wait_until='domcontentloaded')
    if url.startswith('http'):
        assert response.status == 200
        with page.expect_response('**/api/itinerary', timeout=18000) as sync:
            page.locator('#sync').click()
        assert sync.value.status == 200
        page.wait_for_function("document.querySelector('#status').textContent.includes('13 tanggal tersinkron')")
    page.wait_for_function('typeof map!=="undefined" && !!map && lines.length>0')
    page.locator('#map img[src*="google"]').first.wait_for(state='visible')
    assert page.locator('#dates button').count() == 13
    day_totals = []
    for index in range(13):
        page.locator('#dates button').nth(index).click()
        audit = page.evaluate('''() => {
          const distance = (a,b) => Math.hypot((a[0]-b[0])*111000,(a[1]-b[1])*111000*Math.cos(a[0]*Math.PI/180));
          const {iso,entries,geometry,count,total}=activeDay;
          const pins=entries.filter(e=>e.position), issues=[];
          let previous=pins[0], maxGap=0;
          for (const entry of pins.slice(1)) {
            if (entry.activity.startsWith('Opsi bandara:')) {
              const option=geometry.find(p=>p.entry===entry);
              if (!option?.alternative || option.from.id!==195 || distance(option.from.position,option.path[0])>130) issues.push(`airport ${entry.name}`);
              continue;
            }
            if (distance(previous.position,entry.position)>1) {
              const parts=geometry.filter(p=>p.entry===entry && p.from===previous);
              if (!parts.length) issues.push(`${previous.id}→${entry.id}: missing`);
              let end=previous.position;
              for (const part of parts) {
                const gap=distance(end,part.path[0]); maxGap=Math.max(maxGap,gap);
                if (gap>135) issues.push(`${previous.id}→${entry.id}: join ${Math.round(gap)}m before ${part.kind}`);
                if (!part.schematic && (!part.source || part.path.length<2)) issues.push(`${entry.id}: invalid ${part.kind}`);
                end=part.path.at(-1);
              }
              if (parts.length) {
                const gap=distance(end,entry.position); maxGap=Math.max(maxGap,gap);
                if (gap>135) issues.push(`${entry.id}: end ${Math.round(gap)}m`);
              }
            }
            previous=entry;
          }
          return {iso,count,total,issues,maxGap:Math.round(maxGap), mapLines:lines.length, parts:geometry.length,
            airports:entries.filter(e=>e.activity.startsWith('Opsi bandara:')).length};
        }''')
        print(audit, flush=True)
        day_totals.append(audit)
    assert all(d['count']==d['total'] and not d['issues'] and d['mapLines']==d['parts'] for d in day_totals), day_totals
    assert day_totals[-1]['airports']==2
    assert not errors, errors
    print(f"Verified {sum(d['count'] for d in day_totals)} consecutive pin links and both airport options.")
