# Seller Stock Alert: requirements

## Goal

Tell an online seller which products to order again before they run out. The program reads a list of products and writes a report, most urgent first. All data is made up.

## Features

- Reads `mb1/products.csv`.
- Works out how many days the stock of each product will last.
- Marks each product `REORDER`, `OK` or `NO SALES`.
- Skips bad rows and shows the reason for each one on screen.
- Writes `mb1/reorder_report.csv`.

Run it from the repository root:

```
python -m mb1.stock_alert
```

It uses only the Python standard library, plus pytest for the tests. It reuses `days_of_cover` and `needs_reorder` from `stock.py`, and does not change that file.

## Input

`products.csv` has these columns: `sku`, `name`, `on_hand`, `daily_units`, `lead_time_days`.

`on_hand` and `lead_time_days` are whole numbers. `daily_units` may have decimals, such as 2.5.

## Rules

1. **Days of cover** = `on_hand` divided by `daily_units`.
2. **Limit** = `lead_time_days` + 7.
3. **Status:** cover below the limit is `REORDER`. Cover equal to or above the limit is `OK`.
4. **No sales:** if `daily_units` is 0, the status is `NO SALES` and days of cover is blank.
5. **Report contents:** every valid product, with the five input columns, then `days_of_cover` and `status`.
6. **Order:** fewest days of cover first. Products with equal cover go in `sku` order. `NO SALES` products go last, also in `sku` order.
7. **Rounding:** the report shows one decimal. The status and the order use the unrounded number.
8. **Same input, same report:** running twice on the same file gives an identical report.

## Error cases

**One bad row:** skip it, show its line number, sku and reason, and carry on. The header is line 1.

| Problem | Example |
|---|---|
| Missing value, including a blank name | `name` is empty |
| Negative number | `on_hand` is -3 |
| Not a valid number | `daily_units` is "five" |
| Repeated sku | Keep the first valid row, skip later ones |

**Nothing to report:** show a clear message, write nothing, and leave any older report untouched. The message says that no new report was written. This happens when:

- `products.csv` is missing
- `products.csv` is empty
- a column is missing (the message names it)
- there are no valid rows

## How I will check each rule

Put this in `mb1/products.csv` and run the program:

```
sku,name,on_hand,daily_units,lead_time_days
D4,Clock,40,0,10
B2,Lamp,105,5,14
A2,Cup,60,3,10
C3,Bag,524,25,14
A1,Mug,100,5,14
E5,Pen,-3,2,5
F6,,10,1,5
G7,Hat,10,five,5
A1,Mug again,50,5,14
```

`mb1/reorder_report.csv` should be exactly:

```
sku,name,on_hand,daily_units,lead_time_days,days_of_cover,status
A1,Mug,100,5,14,20.0,REORDER
A2,Cup,60,3,10,20.0,OK
C3,Bag,524,25,14,21.0,REORDER
B2,Lamp,105,5,14,21.0,OK
D4,Clock,40,0,10,,NO SALES
```

| Rule | What to look for |
|---|---|
| 1. Days of cover | A1 shows 20.0, because 100 / 5 = 20 |
| 2 and 3. Limit and status | A1 is `REORDER` (20 is below 21). B2 is `OK` (21 equals 21) |
| 4. No sales | D4 is `NO SALES`, its cover is blank, and nothing crashes |
| 5. Report contents | Five products and seven columns |
| 6. Order | A1 comes before A2 (equal cover). D4 is last |
| 7. Rounding | C3 shows 21.0 but is `REORDER`, because its real cover is 20.96 |
| 8. Same report | Run twice, keeping a copy of the first report. The two files are identical |
| Bad rows | The screen lists line 7 (negative), 8 (missing name), 9 (not a number) and 10 (repeated sku) |
| Nothing to report | Try each of the four cases above. Each shows its message, and the old report does not change |

Each check will also be a pytest test, in `mb1/test_stock_alert.py`. Run the new tests and the existing ones together, from the repository root:

```
python -m pytest mb1 tests
```

## Not included

How much to order, several warehouses, emails or alerts, and a web page.
