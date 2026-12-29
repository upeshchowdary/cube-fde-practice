# Seller Stock Alert: design

This says how the program in `requirements.md` will be built.

## Language and libraries

- Python 3, standard library only: `csv` to read and write the files, `math` to reject odd numbers such as "nan", and `pathlib` for file paths.
- `stock.py` from this repository, for `days_of_cover` and `needs_reorder`. It is not changed.
- `pytest`, for the tests only.

## Folder structure

```
cube-fde-practice/
  stock.py                    already here, not changed
  mb1/
    README.md                 what the program does, how to run it and test it
    __init__.py               empty, marks mb1 as a Python package
    stock_alert.py            the whole program
    test_stock_alert.py       the new tests
    products.csv              made-up input
    reorder_report.csv        written by the program
  tests/
    test_stock.py             already here, not changed
  pytest.ini                  already here, not changed
```

Everything new is inside `mb1/`. `pytest.ini` tells pytest to look only in `tests/`, so name both folders when you run the tests. Plain `python -m pytest` would miss the new ones.

## Functions in `stock_alert.py`

| Function | What it does |
|---|---|
| `parse_row(row)` | Checks one row. Returns a product, or raises `ValueError` with the reason the row is bad |
| `read_products(path)` | Opens the file, checks the columns, and calls `parse_row` on each row. Also catches repeated skus. Returns the valid products and the skipped rows |
| `add_status(product)` | Adds `days_of_cover` and `status`. Checks for 0 sales first, because `days_of_cover` in `stock.py` does not accept 0 |
| `sort_key(product)` | Gives the sort order: fewest days of cover first, then sku, with `NO SALES` last |
| `write_report(products, path)` | Writes the report, rounding cover to one decimal here and nowhere else |
| `main(input_path, report_path)` | Runs the steps in order and prints the messages. The paths default to the two files in `mb1/`, and tests can pass their own |

A product is a plain dictionary with one entry per column.

## Flow

```
        products.csv
             |
             v
   File and columns fine? ---- no ----> Show message, stop.
             |                          Old report untouched.
            yes
             |
             v
      Check each row -------- bad ----> Add to skipped list
             |                          (line, sku, reason)
            good
             |
             v
      Show skipped rows
             |
             v
     Any valid products? ----- no ----> Show message, stop.
             |                          Old report untouched.
            yes
             |
             v
     Add cover and status
             |
             v
            Sort
             |
             v
     reorder_report.csv
```

The report is opened only at the last step, so an earlier problem cannot damage an older report.

## What the screen shows

For the sample in `requirements.md`:

```
Skipped line 7 (E5): on_hand is negative
Skipped line 8 (F6): name is missing
Skipped line 9 (G7): daily_units is not a valid number
Skipped line 10 (A1): repeated sku
Wrote 5 products to mb1/reorder_report.csv
```

If the file is missing:

```
Cannot find mb1/products.csv. No new report was written.
```

## Test plan

Each test uses pytest's temporary folder (`tmp_path`), so tests never touch the real files in `mb1/`.

| Test | Checks |
|---|---|
| Full sample | The report matches the one in `requirements.md` exactly |
| Limit | Cover of 20 and 20.96 are `REORDER`, and 21 is `OK`, when the limit is 21 |
| No sales | `daily_units` of 0 gives `NO SALES` and a blank cover |
| Order | Equal cover goes in sku order, and `NO SALES` goes last |
| Bad rows | Missing, negative, not a number and repeated sku each give the right line and reason |
| Repeated sku after a bad row | If the first row is bad, the next good one is kept |
| Nothing to report | Missing file, empty file, missing column and no valid rows each show a message, and an old report stays the same |
| Same report | Two runs give identical files |

Run them from the repository root, together with the five tests already there, which must still pass:

```
python -m pytest mb1 tests
```

## Build order

1. `parse_row` and `read_products`, with the bad-row tests.
2. `add_status` and `sort_key`, with the limit, no-sales and order tests.
3. `write_report` and `main`, with the remaining tests.
4. Add the sample `products.csv`, run the program, and compare the report by eye.
5. Write `README.md`.
