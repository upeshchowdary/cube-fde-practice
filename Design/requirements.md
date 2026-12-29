# Seller Stock Alert: requirements

## Goal

Tell an online seller which products to order again before they run out. The program reads a list of products and writes a report, most urgent first. All data is made up.

## Features

- Reads `mb1/products.csv`.
- Works out how many days the stock of each product will last.
- Marks each product `REORDER`, `OK` or `NO SALES`.
- Suggests how many units to order.
- Skips bad rows and shows the reason for each one on screen.
- Writes `mb1/reorder_report.csv`.
- Lets the seller change the safety days, and how long an order should last.
- Shows the same results in a dashboard in the browser.

Run either one from the repository root:

```
python -m mb1.stock_alert
python -m mb1.dashboard
```

It uses only the Python standard library, plus pytest for the tests. The page is plain HTML, CSS and JavaScript. It reuses `days_of_cover` and `needs_reorder` from `stock.py`, and does not change that file.

## Input

`products.csv` has these columns: `sku`, `name`, `on_hand`, `daily_units`, `lead_time_days`.

`on_hand` and `lead_time_days` are whole numbers. `daily_units` may have decimals, such as 2.5.

## Rules

1. **Days of cover** = `on_hand` divided by `daily_units`.
2. **Limit** = `lead_time_days` + safety days. Safety days are 7 unless the seller changes them.
3. **Status:** cover below the limit is `REORDER`. Cover equal to or above the limit is `OK`.
4. **No sales:** if `daily_units` is 0, the status is `NO SALES` and days of cover is blank.
5. **Report contents:** every valid product, with the five input columns, then `days_of_cover`, `status` and `order_quantity`.
6. **Order:** fewest days of cover first. Products with equal cover go in `sku` order. `NO SALES` products go last, also in `sku` order.
7. **Rounding:** the report shows one decimal. The status and the order use the unrounded number.
8. **Same input, same report:** running twice on the same file gives an identical report.
9. **Order quantity:** for `REORDER`, `daily_units` × order cover − the stock left when the order arrives, rounded up. Order cover is 30 days unless the seller changes it. The stock left is `on_hand` − `daily_units` × `lead_time_days`, and never below 0, because a missed sale is lost and is not ordered again. For every other status the quantity is 0.
10. **Settings:** both are whole numbers. Safety days can be 0 to 365, and order cover 1 to 365. Order cover cannot be shorter than safety days, because a product could then be `REORDER` with nothing to order.

## Dashboard

One light, simple page with the key numbers first, then the charts, then every product.

- It uses the same Python functions as the command, so the two always agree.
- It opens `mb1/products.csv` first. The seller can open or drop in another CSV file. That file is checked in memory and never saved.
- **Key numbers:** products that need ordering, units to order, products out of stock now, products that sell out before a delivery, sales that will be missed, and products that are not selling.
- **Missed sales:** ordering nothing against ordering on time. "On time" means ordering today where needed, and always on time after that.
- **Stock status:** how many products are already late, to order today, to order later, or not selling. Choosing one filters the list.
- **Products running out:** how many in each week, if nothing is ordered.
- **Stock left against delivery time:** one circle for each product. The seller can drag the line to change the safety days.
- **What to order today:** the largest orders first.
- **Product list:** grouped by what to do, on one calendar with real dates. Choosing a product shows what to do, a forecast of its stock, and the sum behind its status.
- For a product that will run out before a delivery can arrive, it shows the missed sales: `daily_units` × `lead_time_days` − `on_hand`, rounded up. For an `OK` product, it shows the last date to order before it drops below the limit.
- The seller can sort, filter, search, see the skipped rows, copy the order list and download the report.
- A bad file shows a message, and the last good report stays on the page.
- Movement is short and shows what changed. It is switched off for people who ask their computer for less motion.
- Everything also works from the keyboard.
- It runs only on the seller's own computer and works on a phone-size screen.

Dates and missed sales are not in the CSV report. A date depends on the day, which would break rule 8.

## Error cases

**One bad row:** skip it, show its line number, sku and reason, and carry on. The header is line 1.

| Problem | Example |
|---|---|
| Missing value, including a blank name | `name` is empty |
| Negative number | `on_hand` is -3 |
| Not a valid number | `daily_units` is "five" |
| Part of a unit or day | `on_hand` is 2.5 |
| Too large | `on_hand` is over 1,000,000,000 |
| Repeated sku | Keep the first valid row, skip later ones |

**Nothing to report:** show a clear message, write nothing, and leave any older report untouched. The message says that no new report was written. This happens when:

- `products.csv` is missing
- `products.csv` is empty
- a column is missing (the message names it)
- there are no valid rows

## How I will check each rule

Save this as `check.csv` in the repository root:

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

Run this:

```
python -m mb1.stock_alert --input check.csv --output check_report.csv
```

`check_report.csv` should be exactly:

```
sku,name,on_hand,daily_units,lead_time_days,days_of_cover,status,order_quantity
A1,Mug,100,5,14,20.0,REORDER,120
A2,Cup,60,3,10,20.0,OK,0
C3,Bag,524,25,14,21.0,REORDER,576
B2,Lamp,105,5,14,21.0,OK,0
D4,Clock,40,0,10,,NO SALES,0
```

| Rule | What to look for |
|---|---|
| 1. Days of cover | A1 shows 20.0, because 100 / 5 = 20 |
| 2 and 3. Limit and status | A1 is `REORDER` (20 is below 21). B2 is `OK` (21 equals 21) |
| 4. No sales | D4 is `NO SALES`, its cover is blank, and nothing crashes |
| 5. Report contents | Five products and eight columns |
| 6. Order | A1 comes before A2 (equal cover). D4 is last |
| 7. Rounding | C3 shows 21.0 but is `REORDER`, because its real cover is 20.96 |
| 8. Same report | Run twice, keeping a copy of the first report. The two files are identical |
| 9. Order quantity | A1 is 120, because 100 − 5 × 14 = 30 are left when it arrives, and 5 × 30 − 30 = 120 |
| 10. Settings | Add `--safety-days 6`: A1 becomes `OK`. Add `--safety-days 31`: a message, and no report |
| Dashboard | Open `check.csv` in it. It shows the same numbers, and the downloaded report is the same |
| Bad rows | The screen lists line 7 (negative), 8 (missing name), 9 (not a number) and 10 (repeated sku) |
| Nothing to report | Try each of the four cases above. Each shows its message, and the old report does not change |

The rules are also pytest tests, in `mb1/test_stock_alert.py` and `mb1/test_dashboard.py`. The page itself is checked by hand in the browser. Run the new tests and the existing ones together, from the repository root:

```
python -m pytest mb1 tests
```

## Not included

Several warehouses, emails or alerts, prices, changes in the rate of sale, user accounts, and putting the dashboard on the internet.
