"""Bake calc-data.js for the Calculator page.

Source sheet: the price workbook used by the Team Dashboard 2.0 calculator.
  * formulas       -> the "TEST 2.0" tab (see app-calc.js header for the rules)
  * prices/lists   -> the "ProductList" tab

ProductList layout (1-based columns):
  A/B/C   main product name / price / shipping
  E/F     upsell item / price
  H/I     return item / price
  K/L     restocking fee label / price
  N       shipping fees
  Q       SF deduction amounts

Run hourly by .github/workflows/sync.yml, or by hand:
    python build_calc_data.py
"""
import json
import urllib.request

import openpyxl

SHEET_ID = "1fVeWPLmbsV7t9MTUbBBmqWlAyYwfO0We9UT-TL7eEpg"
OUT = "calc-data.js"


def _num(v):
    return float(v) if isinstance(v, (int, float)) else None


def _s(v):
    return str(v).strip() if v is not None else ""


def build():
    url = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=xlsx"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=300).read()
    tmp = "_calc_sheet.xlsx"
    with open(tmp, "wb") as f:
        f.write(raw)

    wb = openpyxl.load_workbook(tmp, data_only=True)
    ws = wb["ProductList"]

    main, upsell, ret, restock = [], [], [], []
    seen = set()
    fees, ded = set(), set()

    for r in range(2, ws.max_row + 1):
        n, price, ship = _s(ws.cell(r, 1).value), _num(ws.cell(r, 2).value), _num(ws.cell(r, 3).value)
        if n and price is not None and ("m", n, price) not in seen:
            seen.add(("m", n, price))
            main.append({"list": "main", "name": n, "price": round(price, 2),
                         "shipping": round(ship, 2) if ship is not None else None})

        un, up = _s(ws.cell(r, 5).value), _num(ws.cell(r, 6).value)
        if un and up is not None:
            upsell.append({"list": "upsell", "name": un, "price": round(up, 2)})

        rn, rp = _s(ws.cell(r, 8).value), _num(ws.cell(r, 9).value)
        if rn and rp is not None and ("r", rn, rp) not in seen:
            seen.add(("r", rn, rp))
            ret.append({"list": "return", "name": rn, "price": round(rp, 2)})

        lab, lp = _s(ws.cell(r, 11).value), _num(ws.cell(r, 12).value)
        if lab and lp is not None:
            restock.append({"label": lab, "price": round(lp, 2)})

        f = _num(ws.cell(r, 14).value)
        if f is not None:
            fees.add(round(f, 2))
        d = _num(ws.cell(r, 17).value)
        if d is not None:
            ded.add(round(d, 2))

    data = {
        "calcProducts": main + upsell + ret,
        "calcRefs": {
            "restocking": restock,
            "shippingFees": sorted(fees),
            "shippingDeductions": sorted(ded),
        },
    }

    js = (
        "/* Calculator price list - baked from the Google Sheet 'ProductList' tab.\n"
        f"   {len(main)} main items / {len(upsell)} upsell / {len(ret)} return. "
        "Regenerate with build_calc_data.py. */\n"
        "window.CALC_DATA = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    )
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(js)
    print(f"{OUT}: {len(main)} main / {len(upsell)} upsell / {len(ret)} return")


if __name__ == "__main__":
    build()
