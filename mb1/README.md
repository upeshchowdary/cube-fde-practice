# Seller Stock Alert

Tells an online seller which products to order again before they run out. It reads `products.csv` and writes `reorder_report.csv`, most urgent first. All data is made up.

The plan is in [requirements.md](../Design/requirements.md) and [design.md](../Design/design.md).

## How to run it

You need Python 3.10 or newer. Run this from the repository root, not from inside `mb1/`:

```
python -m mb1.stock_alert
```

You should see:

```
Skipped line 7 (E5): on_hand is negative
Skipped line 8 (F6): name is missing
Skipped line 9 (G7): daily_units is not a valid number
Skipped line 10 (A1): repeated sku
Wrote 5 products to mb1/reorder_report.csv
```

The four skipped rows are there on purpose, to show the checks working. To try your own numbers, edit `mb1/products.csv` and run it again.

## How a product gets its status

Days of cover is `on_hand` divided by `daily_units`. The limit is `lead_time_days` plus 7 safety days.

| Status | When |
|---|---|
| `REORDER` | Days of cover is below the limit |
| `OK` | Days of cover is at the limit or above |
| `NO SALES` | `daily_units` is 0, so days of cover is blank |

Example: 100 on hand, 5 sold a day and 14 days of lead time gives 20 days of cover. The limit is 21, so the status is `REORDER`.

## When something is wrong

- **A bad row** is skipped, and its line number, sku and reason are shown. The other rows still go in the report.
- **A file that is missing, empty, lacks a column or has no valid rows** shows a message. No report is written, and an older report stays as it was.

## How to test it

```
python -m pip install -r requirements.txt
python -m pytest mb1 tests
```

Name both folders. `pytest.ini` only looks in `tests/`, so plain `python -m pytest` misses the new tests.

## What I learned

- **Round only for display.** Product C3 has 20.96 days of cover, which the report shows as 21.0. Comparing the rounded number with the limit of 21 would mark it `OK`, when it should be `REORDER`.
- **Check for zero before dividing.** A product with no sales would otherwise crash the program.
- **Do not trust numbers in a file.** Python's `float()` accepts the text "nan", so the program has to reject it itself.
- **Write the report last.** A problem with the input then cannot damage the previous report.
