# Seller Stock Alert: design

This says how the program in `requirements.md` will be built.

## Language and libraries

- Python 3.10 or newer, standard library only. The main parts are `csv` for the files, `argparse` for the command line options and `http.server` for the dashboard.
- Plain HTML, CSS and JavaScript for the page. There is nothing to install or build.
- `stock.py` from this repository, for `days_of_cover` and `needs_reorder`. It is not changed.
- `pytest`, for the tests only.

## Folder structure

```
cube-fde-practice/
  stock.py                    already here, not changed
  mb1/
    README.md                 what the program does, how to run it and test it
    __init__.py               empty, marks mb1 as a Python package
    stock_alert.py            all the rules, and the command
    dashboard.py              a small web server for the page
    web/
      index.html              the page
      style.css               how it looks
      app.js                  loads the report, shows it and handles the buttons
      charts.js               the five charts above the product list
      forecast.js             how much stock is left on any future day
      archivo.woff2           the font, stored here so the page needs no internet
      archivo-license.txt     the open licence of the font
    test_stock_alert.py       tests for the rules and the command
    test_dashboard.py         tests for the server
    products.csv              made-up input
    reorder_report.csv        written by the program
    screenshot.png            the dashboard, for the README
    screenshot-products.png   the product calendar, for the README
  tests/
    test_stock.py             already here, not changed
  pytest.ini                  already here, not changed
```

Everything new is inside `mb1/`. `pytest.ini` tells pytest to look only in `tests/`, so name both folders when you run the tests. Plain `python -m pytest` would miss the new ones.

## Functions in `stock_alert.py`

| Function | What it does |
|---|---|
| `parse_row(row)` | Checks one row. Returns a product, or raises `ValueError` with the reason the row is bad |
| `read_products(file)` | Checks the columns, and calls `parse_row` on each row. Also catches repeated skus. Returns the valid products and the skipped rows |
| `check_settings(safety_days, cover_days)` | Raises `ValueError` if the two settings cannot be used |
| `stock_on_arrival(...)` | Units left when an order placed today arrives |
| `order_quantity(...)` | Works out how many units to order |
| `add_status(product, safety_days, cover_days)` | Adds `days_of_cover`, `status` and `order_quantity`. Checks for 0 sales first, because `days_of_cover` in `stock.py` does not accept 0 |
| `sort_key(product)` | Gives the sort order: fewest days of cover first, then sku, with `NO SALES` last |
| `build_report(file, safety_days, cover_days)` | Reads, applies the rules and sorts. The command and the dashboard both call this |
| `add_outlook(product, safety_days)` | Adds the limit, days until ordering, stock on arrival and missed sales, for the dashboard only |
| `format_cover(cover)` | Rounds cover to one decimal. Nothing else rounds it |
| `write_report(products, file)` | Writes the report |
| `run(input_path, report_path, ...)` | Runs the steps in order and prints the messages |
| `main(argv)` | Reads the command line options and calls `run` |

A product is a plain dictionary with one entry per column.

## Dashboard

The status, the order quantities and the report all come from Python. The page sends a file and the two settings, and shows the answer. `forecast.js` only moves those numbers forward in time, for the drawings.

```
  Browser (web/app.js)                    Python (dashboard.py)

  Page opens        -- GET  /api/report -->   read mb1/products.csv
  CSV file opened   -- POST /api/report -->   read the file that was sent
  Slider moved      -- the same again   -->            |
                                                 build_report()
  Show the products <-- JSON answer ------   products, skipped rows, report
  Show the message  <-- JSON error -------   if the file or settings are wrong
```

| Choice | Reason |
|---|---|
| Rules only in Python | The command and the page can never disagree |
| Server listens on `127.0.0.1` only | Other computers cannot reach it |
| A fixed list of page files | A request cannot open other files on the computer |
| Details open beside the list, not inside it | Products can still be compared while one is open |
| Blue is stock, amber is an order, red is no stock | Every chart uses the same three meanings, so the page is learned once. The colours stay apart for colour-blind readers, and words or stripes back them up |
| Charts drawn by hand as SVG, no library | The page needs no internet and nothing to install |
| Groups instead of a status on every row | The heading says what to do once |
| Table rows are kept and moved, not made again | They can glide to a new place, so the seller sees what a setting changed |
| Uploads up to 2 MB, kept in memory | The seller's file is never saved or changed |
| Text from the file is added as text, not HTML | A product name cannot run code in the page |

## Flow of the command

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
  Add cover, status, quantity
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
Wrote 5 products to check_report.csv

2 to reorder, most urgent first:

  SKU  Product  Days left    Order
  A1   Mug           20.0      120
  C3   Bag           21.0      576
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
| Order quantity | The README example, rounding up, never below 0, and missed sales not ordered again |
| Settings | Changed safety days change the status. Settings that cannot be used show a message |
| Outlook | Days until ordering and missed sales, including exactly at the limit |
| Output file | Never replaces the input. A missing folder shows a message |
| Dashboard | Same report as the command, clear errors, uploads, size limit, and no other files can be opened |

Run them from the repository root, together with the five tests already there, which must still pass:

```
python -m pytest mb1 tests
```

## Build order

1. `parse_row` and `read_products`, with the bad-row tests.
2. `add_status` and `sort_key`, with the limit, no-sales and order tests.
3. `write_report` and `main`, with the remaining tests.
4. Add the sample `products.csv`, run the program, and compare the report by eye.
5. Add the order quantity, the settings and the command line options.
6. Build `dashboard.py` with its tests, then the page.
7. Check the page in the browser: wide and phone-size screens, keyboard only, and reduced motion.
8. Write `README.md`.
