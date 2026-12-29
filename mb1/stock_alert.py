"""Seller Stock Alert: read products.csv, write reorder_report.csv, most urgent first.

Run from the repository root: python -m mb1.stock_alert
"""

import csv
import math
import sys
from pathlib import Path

from stock import days_of_cover, needs_reorder

FOLDER = Path(__file__).parent
INPUT_COLUMNS = ["sku", "name", "on_hand", "daily_units", "lead_time_days"]
REPORT_COLUMNS = INPUT_COLUMNS + ["days_of_cover", "status"]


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
        if number.is_integer():
            number = int(number)  # so the report shows 5, not 5.0
        elif column != "daily_units":
            raise ValueError(f"{column} is not a whole number")
        product[column] = number
    return product


def read_products(path):
    """Return the valid products and the skipped rows. Raise ValueError if the file is unusable."""
    products = []
    skipped = []  # (line number, sku, reason)
    seen = set()
    # utf-8-sig also reads files saved by Excel, which start with a hidden mark
    with open(path, newline="", encoding="utf-8-sig") as file:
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
                skipped.append((reader.line_num, sku, str(reason)))
                continue
            seen.add(product["sku"])
            products.append(product)
    return products, skipped


def add_status(product):
    """Add days_of_cover and status to a product."""
    if product["daily_units"] == 0:  # checked first: days_of_cover does not accept 0
        product["days_of_cover"] = None
        product["status"] = "NO SALES"
        return
    on_hand, daily_units = product["on_hand"], product["daily_units"]
    product["days_of_cover"] = days_of_cover(on_hand, daily_units)
    # needs_reorder adds the 7 safety days itself
    reorder = needs_reorder(on_hand, daily_units, product["lead_time_days"])
    product["status"] = "REORDER" if reorder else "OK"


def sort_key(product):
    """Fewest days of cover first, then sku. NO SALES goes last."""
    cover = product["days_of_cover"]
    if cover is None:
        return (1, 0, product["sku"])
    return (0, cover, product["sku"])


def write_report(products, path):
    """Write the report. This is the only place where cover is rounded."""
    with open(path, "w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, REPORT_COLUMNS, lineterminator="\n")
        writer.writeheader()
        for product in products:
            cover = product["days_of_cover"]
            writer.writerow({**product, "days_of_cover": "" if cover is None else f"{cover:.1f}"})


def main(input_path=FOLDER / "products.csv", report_path=FOLDER / "reorder_report.csv"):
    """Run every step and print the messages. Return 0 if a report was written, otherwise 1."""
    input_name = f"{input_path.parent.name}/{input_path.name}"
    report_name = f"{report_path.parent.name}/{report_path.name}"

    try:
        products, skipped = read_products(input_path)
    except FileNotFoundError:
        print(f"Cannot find {input_name}. No new report was written.")
        return 1
    except (OSError, UnicodeDecodeError, csv.Error):
        print(f"Cannot read {input_name} as a CSV file. No new report was written.")
        return 1
    except ValueError as problem:
        print(f"Problem in {input_name}: {problem}. No new report was written.")
        return 1

    for line, sku, reason in skipped:
        print(f"Skipped line {line} ({sku}): {reason}")

    if not products:
        print(f"No valid products in {input_name}. No new report was written.")
        return 1

    for product in products:
        add_status(product)
    products.sort(key=sort_key)

    try:
        write_report(products, report_path)
    except PermissionError:
        print(f"Cannot write {report_name}. Close it if it is open in another program, then try again.")
        return 1
    print(f"Wrote {len(products)} products to {report_name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
