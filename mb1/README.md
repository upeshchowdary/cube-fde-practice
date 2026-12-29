# Seller Stock Alert

Tells an online seller which products to order again before they run out, and how many to order. All data is made up.

![The dashboard: key numbers and charts](screenshot.png)

![The product calendar, with the forecast for one product](screenshot-products.png)

The plan is in [requirements.md](../Design/requirements.md) and [design.md](../Design/design.md).

## How to run it

You need Python 3.10 or newer, and nothing else. Run both from the repository root, not from inside `mb1/`.

**The dashboard** opens in your browser:

```
python -m mb1.dashboard
```

**The command** reads `mb1/products.csv` and writes `mb1/reorder_report.csv`:

```
python -m mb1.stock_alert
```

You should see four skipped rows, `Wrote 22 products to mb1/reorder_report.csv`, and a list of 11 products to reorder. The skipped rows are there on purpose, to show the checks working.

| Option | What it does | Default |
|---|---|---|
| `--input FILE` | Reads another CSV file | `mb1/products.csv` |
| `--output FILE` | Writes the report somewhere else | `mb1/reorder_report.csv` |
| `--safety-days N` | Extra days in case a delivery is late | 7 |
| `--cover-days N` | Days an order should last after it arrives | 30 |

If port 8000 is busy, use `python -m mb1.dashboard --port 8080`.

## What the dashboard does

- **Key numbers** along the top: what needs ordering, what is out of stock, and how many sales are at risk.
- **Missed sales:** ordering nothing against ordering on time.
- **Stock status:** choose a status to filter the list.
- **Products running out** in each of the next weeks.
- **Stock left against delivery time:** drag the amber line to change the safety days.
- **What to order today,** largest first.
- **Every product on one calendar.** Choose one for its forecast and the sum behind the decision.

You can open your own CSV file, by button or by dropping it on the page. The file stays on your computer. The page also searches, sorts, copies the order list and downloads the report.

Blue is stock you have, amber is an order, and red is no stock, everywhere on the page.

## The rules

| Status | When |
|---|---|
| `REORDER` | Days of cover is below the limit |
| `OK` | Days of cover is at the limit or above |
| `NO SALES` | `daily_units` is 0, so days of cover is blank |

- **Days of cover** is `on_hand` ÷ `daily_units`.
- **The limit** is `lead_time_days` + safety days.
- **The order** is `daily_units` × order cover − the stock left when the order arrives, rounded up.

Example: 100 on hand, 5 sold a day and 14 days of lead time gives 20 days of cover. The limit is 21, so the status is `REORDER`. During the 14 days 70 more are sold, so 30 are left when the order arrives. The order is 5 × 30 − 30 = 120.

## When something is wrong

- **A bad row** is skipped, and its line number, sku and reason are shown. The other rows still go in the report.
- **A file that is missing, empty, lacks a column or has no valid rows** shows a message. The last good report stays as it was.

## Font

The page uses [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License. The licence is in [web/archivo-license.txt](web/archivo-license.txt).

## How to test it

```
python -m pip install -r requirements.txt
python -m pytest mb1 tests
```

Name both folders. `pytest.ini` only looks in `tests/`, so plain `python -m pytest` misses the new tests.

## What I learned

- **Round only for display.** The canvas tote bag has 20.96 days of cover, which the report shows as 21.0. Comparing the rounded number with the limit of 21 would mark it `OK`, when it should be `REORDER`.
- **Keep the rules in one place.** The status and the order quantities always come from Python, so the page can never disagree with the command.
- **Computers are not exact with decimals.** In Python, `0.1 * 30` is slightly more than 3, so rounding up gave 4. The program rounds away the tiny error first.
- **Drawing the result finds mistakes.** The first order formula also replaced sales that were already missed, so an empty product got 44 days of stock instead of 30. The forecast chart made that easy to see.
- **Simple is better for a tool.** I also tried a dark version with a 3D stockroom. It looked impressive, but the numbers were harder to find, so I chose one light page with the key numbers first.
- **Do not trust a file.** Python's `float()` accepts the text "nan", and a product name could contain HTML. The program rejects the first and shows the second as plain text.
