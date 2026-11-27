#!/usr/bin/env python3
"""audit_report.html 시각 검증: Playwright(Chromium)로 열어 콘솔/페이지 오류·외부 요청 0건 확인 + 스크린샷.

사용: python3 tools/screenshot_report.py output_demo/audit_report.html [--cluster C-0001]
출력: 같은 폴더에 preview_overview.png, preview_detail.png
"""
import argparse
import json
import os
import sys

from playwright.sync_api import sync_playwright


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("html")
    ap.add_argument("--cluster", default=None, help="상세 화면으로 열 클러스터 ID (기본: 목록 첫 항목)")
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    a = ap.parse_args()
    path = os.path.abspath(a.html)
    out_dir = os.path.dirname(path)
    errors, external = [], []
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": a.width, "height": a.height}, device_scale_factor=1)
        pg.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        pg.on("request", lambda r: external.append(r.url) if not r.url.startswith(("file:", "data:", "blob:")) else None)
        pg.goto("file://" + path)
        pg.wait_for_function("window.__auditReady === true", timeout=10000)
        pg.wait_for_timeout(400)
        ov = os.path.join(out_dir, "preview_overview.png")
        pg.screenshot(path=ov)
        sel = f'.item[data-id="{a.cluster}"]' if a.cluster else ".item"
        pg.locator(sel).first.click()
        pg.wait_for_timeout(500)
        # 지도 위 필지 hover 툴팁도 확인
        box = pg.locator("#map").bounding_box()
        pg.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        pg.wait_for_timeout(250)
        tip = pg.evaluate("() => { const t = document.getElementById('tip'); return t.style.display === 'block' ? t.innerText : null; }")
        pg.mouse.move(box["x"] + box["width"] + 50, box["y"] - 30)  # 툴팁이 스크린샷을 가리지 않도록 포인터 이동
        pg.wait_for_timeout(200)
        dt = os.path.join(out_dir, "preview_detail.png")
        pg.screenshot(path=dt)
        info = pg.evaluate("""() => ({
            title: document.title,
            demoBanner: !document.getElementById('demo').hidden,
            kpis: [...document.querySelectorAll('.kpi .v')].map(e => e.textContent),
            items: document.querySelectorAll('.item').length,
            selected: document.querySelector('.item.sel')?.dataset.id || null,
            detailHead: document.querySelector('#detail h2')?.textContent || null,
            evidence: [...document.querySelectorAll('#detail .ev .h')].map(e => e.textContent.trim()),
            font: getComputedStyle(document.body).fontFamily,
        })""")
        b.close()
    info["hover_tooltip"] = tip
    info["errors"] = errors
    info["external_requests"] = external
    info["screenshots"] = [ov, dt]
    print(json.dumps(info, ensure_ascii=False, indent=1))
    return 1 if errors or external else 0


if __name__ == "__main__":
    sys.exit(main())
