"""Seller Stock Alert: read products.csv, write reorder_report.csv, most urgent first.

Run from the repository root: python -m mb1.stock_alert
The dashboard (mb1/dashboard.py) uses the same functions, so both always agree.
"""

import argparse
import csv
import math
import sys
from pathlib import Path

from stock import days_of_cover, needs_reorder

FOLDER = Path(__file__).resolve().parent
DEFAULT_INPUT = FOLDER / "products.csv"
DEFAULT_REPORT = FOLDER / "reorder_report.csv"

SAFETY_DAYS = 7   # extra days on top of the lead time
COVER_DAYS = 30   # how long an order should last once it has arrived
MAX_DAYS = 365
MAX_NUMBER = 1_000_000_000

INPUT_COLUMNS = ["sku", "name", "on_hand", "daily_units", "lead_time_days"]
REPORT_COLUMNS = INPUT_COLUMNS + ["days_of_cover", "status", "order_quantity"]


# ---------- Reading ----------

def parse_row(row):
    """Check one row. Return a product, or raise ValueError with the reason it is bad."""
    if None in row:  # csv puts values beyond the last column under the key None
        raise ValueError("too many values")

    product = {}
    for column in INPUT_COLUMNS:
        value = (row[column] or "").strip()  # a short row gives None
        if value == "":
            raise ValueError(f"{column} is missing")
        product[column] = value

    for column in ["on_hand", "daily_units", "lead_time_days"]:
        try:
            number = float(product[column])
        except ValueError:
            raise ValueError(f"{column} is not a valid number") from None
        if not math.isfinite(number):  # float() also accepts "nan" and "inf"
            raise ValueError(f"{column} is not a valid number")
        if number < 0:
            raise ValueError(f"{column} is negative")
        if number > MAX_NUMBER:
            raise ValueError(f"{column} is too large")
        if number.is_integer():
            number = int(number)  # so the report shows 5, not 5.0
        elif column != "daily_units":
            raise ValueError(f"{column} is not a whole number")
        product[column] = number
    return product


def read_products(file):
    """Return the valid products and the skipped rows of an open CSV file.

    Raise ValueError if the file has no usable header.
    """
    products = []
    skipped = []  # one {"line", "sku", "reason"} for each bad row
    seen = set()

    reader = csv.DictReader(file)
    if not reader.fieldnames:
        raise ValueError("The file is empty")
    missing = [column for column in INPUT_COLUMNS if column not in reader.fieldnames]
    if missing:
        raise ValueError("Missing column: " + ", ".join(missing))

    for row in reader:
        try:
            product = parse_row(row)
            if product["sku"] in seen:
                raise ValueError("repeated sku")
        except ValueError as reason:
            sku = (row["sku"] or "").strip() or "no sku"
            skipped.append({"line": reader.line_num, "sku": sku, "reason": str(reason)})
            continue
        seen.add(product["sku"])
        products.append(product)
    return products, skipped


# ---------- Rules ----------

def check_settings(safety_days, cover_days):
    """Raise ValueError if the two settings cannot be used together."""
    # Order cover is at least 1 day, and at least the safety days.
    # Otherwise a product could be marked REORDER with nothing to order
    for label, days, least in [("Safety days", safety_days, 0), ("Order cover", cover_days, 1)]:
        if not least <= days <= MAX_DAYS:
            raise ValueError(f"{label} must be between {least} and {MAX_DAYS}")
    if cover_days < safety_days:
        raise ValueError("Order cover cannot be shorter than safety days")


def stock_on_arrival(on_hand, daily_units, lead_time_days):
    """Units left when an order placed today arrives. Never below 0: a missed sale is lost."""
    return max(0, on_hand - daily_units * lead_time_days)


def order_quantity(on_hand, daily_units, lead_time_days, cover_days):
    """Units to order now, so that stock lasts cover_days more days after the order arrives."""
    needed = daily_units * cover_days - stock_on_arrival(on_hand, daily_units, lead_time_days)
    # round() first: 0.1 * 30 is 3.0000000000000004, which ceil() would turn into 4
    return max(0, math.ceil(round(needed, 6)))


def add_status(product, safety_days=SAFETY_DAYS, cover_days=COVER_DAYS):
    """Add days_of_cover, status and order_quantity to a product."""
    product["days_of_cover"] = None
    product["order_quantity"] = 0
    if product["daily_units"] == 0:  # checked first: days_of_cover does not accept 0
        product["status"] = "NO SALES"
        return

    numbers = product["on_hand"], product["daily_units"]
    lead_time = product["lead_time_days"]
    product["days_of_cover"] = days_of_cover(*numbers)
    if needs_reorder(*numbers, lead_time, safety_days):
        product["status"] = "REORDER"
        product["order_quantity"] = order_quantity(*numbers, lead_time, cover_days)
    else:
        product["status"] = "OK"


def add_outlook(product, safety_days=SAFETY_DAYS):
    """Add what the dashboard shows beside the status. The CSV report does not use these."""
    cover, lead_time = product["days_of_cover"], product["lead_time_days"]
    product["limit"] = lead_time + safety_days
    product["order_in_days"] = None  # whole days until the product reaches its limit
    product["missed_units"] = 0      # sales lost if the order is placed today
    left = stock_on_arrival(product["on_hand"], product["daily_units"], lead_time)
    product["on_arrival"] = round(left, 6)
    if cover is not None:
        product["order_in_days"] = max(0, math.floor(round(cover - product["limit"], 6)))
        shortage = lead_time * product["daily_units"] - product["on_hand"]
        product["missed_units"] = max(0, math.ceil(round(shortage, 6)))


def sort_key(product):
    """Fewest days of cover first, then sku. NO SALES goes last."""
    cover = product["days_of_cover"]
    if cover is None:
        return (1, 0, product["sku"])
    return (0, cover, product["sku"])


def build_report(file, safety_days=SAFETY_DAYS, cover_days=COVER_DAYS):
    """Read an open CSV file and apply every rule. Return the sorted products and skipped rows."""
    check_settings(safety_days, cover_days)
    products, skipped = read_products(file)
    for product in products:
        add_status(product, safety_days, cover_days)
    products.sort(key=sort_key)
    return products, skipped


# ---------- Writing ----------

def format_cover(cover):
    """Days of cover as text. This is the only place where cover is rounded."""
    return "" if cover is None else f"{cover:.1f}"


def write_report(products, file):
    """Write the report to an open file."""
    writer = csv.DictWriter(file, REPORT_COLUMNS, lineterminator="\n")
    writer.writeheader()
    for product in products:
        writer.writerow({**product, "days_of_cover": format_cover(product["days_of_cover"])})


def print_orders(products):
    """Print a short table of what to order."""
    orders = [product for product in products if product["status"] == "REORDER"]
    if not orders:
        print("\nNothing to reorder.")
        return
    sku_width = max(3, *(len(product["sku"]) for product in orders))
    name_width = max(7, *(len(product["name"]) for product in orders))
    print(f"\n{len(orders)} to reorder, most urgent first:\n")
    print(f"  {'SKU':<{sku_width}}  {'Product':<{name_width}}  {'Days left':>9}  {'Order':>7}")
    for product in orders:
        print(f"  {product['sku']:<{sku_width}}  {product['name']:<{name_width}}  "
              f"{format_cover(product['days_of_cover']):>9}  {product['order_quantity']:>7}")


# ---------- Command line ----------

def show_path(path):
    """A short path for messages: relative to the current folder when possible."""
    try:
        return path.resolve().relative_to(Path.cwd()).as_posix()
    except ValueError:
        return str(path)


def run(input_path=DEFAULT_INPUT, report_path=DEFAULT_REPORT,
        safety_days=SAFETY_DAYS, cover_days=COVER_DAYS):
    """Run every step and print the messages. Return 0 if a report was written, otherwise 1."""
    input_name, report_name = show_path(input_path), show_path(report_path)
    if input_path.resolve() == report_path.resolve():
        print("The report cannot replace the input file. No new report was written.")
        return 1

    try:
        # utf-8-sig also reads files saved by Excel, which start with a hidden mark
        with open(input_path, newline="", encoding="utf-8-sig") as file:
            products, skipped = build_report(file, safety_days, cover_days)
    except FileNotFoundError:
        print(f"Cannot find {input_name}. No new report was written.")
        return 1
    except (OSError, UnicodeDecodeError, csv.Error):
        print(f"Cannot read {input_name} as a CSV file. No new report was written.")
        return 1
    except ValueError as problem:
        print(f"Problem in {input_name}: {problem}. No new report was written.")
        return 1

    for row in skipped:
        print(f"Skipped line {row['line']} ({row['sku']}): {row['reason']}")
    if not products:
        print(f"No valid products in {input_name}. No new report was written.")
        return 1

    try:
        with open(report_path, "w", newline="", encoding="utf-8") as file:
            write_report(products, file)
    except OSError:
        print(f"Cannot write {report_name}. Check the folder exists and the file is not open "
              "in another program, then try again.")
        return 1
    print(f"Wrote {len(products)} products to {report_name}")
    print_orders(products)
    return 0


def main(argv=None):
    """Read the command line options, then run."""
    parser = argparse.ArgumentParser(
        prog="python -m mb1.stock_alert",
        description="Find the products to reorder before they run out.")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT, help="products CSV to read")
    parser.add_argument("--output", type=Path, default=DEFAULT_REPORT, help="report CSV to write")
    parser.add_argument("--safety-days", type=int, default=SAFETY_DAYS,
                        help="extra days added to the lead time (default: %(default)s)")
    parser.add_argument("--cover-days", type=int, default=COVER_DAYS,
                        help="days an order should last after it arrives (default: %(default)s)")
    options = parser.parse_args(argv)
    try:
        check_settings(options.safety_days, options.cover_days)
    except ValueError as problem:
        parser.error(str(problem))

    # Some Windows terminals cannot show every letter: print "?" instead of crashing
    sys.stdout.reconfigure(errors="replace")
    return run(options.input, options.output, options.safety_days, options.cover_days)


if __name__ == "__main__":
    sys.exit(main())
