"""Smoke-test every visible pin pair in Chrome and inspect each route join."""
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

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
        page.wait_for_function("document.querySelectorAll('.map-pin').length === activeDay.entries.length && [...document.querySelectorAll('.map-pin')].every(pin=>pin.style.left)")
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
          const labels=[...document.querySelectorAll('.map-pin')];
          const points=labels.map(pin=>[parseFloat(pin.style.left),parseFloat(pin.style.top)]);
          for (const [i,pin] of labels.entries()) {
            if (pin.textContent!==String(i+1) || !pinPosition(entries[i])) issues.push(`pin ${i+1}: missing or out of order`);
            if (points.slice(0,i).some(([x,y])=>Math.hypot(x-points[i][0],y-points[i][1])<26.9)) issues.push(`pin ${i+1}: overlaps`);
          }
          if (iso==='2027-03-31') {
            const [castle,lunch,transfer,park]=entries.slice(3,7);
            const distanceToLunch=distance(castle.position,pinPosition(lunch));
            if (lunch.id!==107 || !lunch.approx || distanceToLunch<25 || distanceToLunch>250) issues.push('Osaka lunch pin');
            if (transfer.id!==108 || distance(pinPosition(transfer),park.position)>135) issues.push('Kema transfer pin');
          }
          return {iso,count,total,issues,maxGap:Math.round(maxGap), mapLines:lines.length, parts:geometry.length, pins:labels.length,
            airports:entries.filter(e=>e.activity.startsWith('Opsi bandara:')).length};
        }''')
        print(audit, flush=True)
        day_totals.append(audit)
        if audit['iso']=='2027-03-31':
            for number, title in [(5,'Makan siang'), (6,'Perjalanan ke Kema Sakuranomiya Park')]:
                page.locator(f'.map-pin[data-number="{number}"]').click()
                assert page.locator('#detail h3').inner_text()==title
                expect(page.locator('.popup strong')).to_have_text(f'{number}. {title}')
                page.locator('button.gm-ui-hover-effect').click()
    assert all(d['count']==d['total'] and not d['issues'] and d['mapLines']==d['parts'] for d in day_totals), day_totals
    assert day_totals[-1]['airports']==2
    assert not errors, errors
    print(f"Verified {sum(d['pins'] for d in day_totals)} numbered pins, {sum(d['count'] for d in day_totals)} consecutive route links, and both airport options.")
