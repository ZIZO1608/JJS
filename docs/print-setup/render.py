# Render the print-setup guide to PDF (A4, 2 pages) plus a preview of each page.
#   python docs/print-setup/render.py
from pathlib import Path
from playwright.sync_api import sync_playwright

here = Path(__file__).resolve().parent
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 794, "height": 1123})
    pg.goto((here / "print-setup-guide.html").as_uri(), wait_until="networkidle")
    pg.evaluate("document.fonts.ready")
    pg.pdf(path=str(here / "JJs-print-setup-guide.pdf"), format="A4", print_background=True, prefer_css_page_size=True)
    for i in range(2):
        pg.screenshot(path=str(here / f"preview-{i + 1}.png"), clip={"x": 0, "y": i * 1123, "width": 794, "height": 1123}, full_page=True)
    b.close()
print("wrote", here / "JJs-print-setup-guide.pdf")
