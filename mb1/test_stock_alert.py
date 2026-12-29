import pytest

from mb1.stock_alert import (add_outlook, add_status, main, order_quantity, parse_row, run,
                             sort_key)

HEADER = "sku,name,on_hand,daily_units,lead_time_days\n"

SAMPLE = HEADER + """\
D4,Clock,40,0,10
B2,Lamp,105,5,14
A2,Cup,60,3,10
C3,Bag,524,25,14
A1,Mug,100,5,14
E5,Pen,-3,2,5
F6,,10,1,5
G7,Hat,10,five,5
A1,Mug again,50,5,14
"""

EXPECTED = """\
sku,name,on_hand,daily_units,lead_time_days,days_of_cover,status,order_quantity
A1,Mug,100,5,14,20.0,REORDER,120
A2,Cup,60,3,10,20.0,OK,0
C3,Bag,524,25,14,21.0,REORDER,576
B2,Lamp,105,5,14,21.0,OK,0
D4,Clock,40,0,10,,NO SALES,0
"""


@pytest.fixture
def files(tmp_path):
    """Paths for the input and the report, in a temporary folder."""
    return tmp_path / "products.csv", tmp_path / "reorder_report.csv"


def make_product(sku="A1", on_hand=100, daily_units=5, lead_time_days=14):
    product = {"sku": sku, "name": "Mug", "on_hand": on_hand,
               "daily_units": daily_units, "lead_time_days": lead_time_days}
    add_status(product)
    return product


def make_row(changes):
    row = {"sku": "A1", "name": "Mug", "on_hand": "100", "daily_units": "5", "lead_time_days": "14"}
    return {**row, **changes}


def test_full_sample_gives_the_exact_report_and_messages(files, capsys):
    products, report = files
    products.write_text(SAMPLE)
    assert run(products, report) == 0
    assert report.read_text() == EXPECTED
    lines = capsys.readouterr().out.splitlines()
    assert lines[:4] == [
        "Skipped line 7 (E5): on_hand is negative",
        "Skipped line 8 (F6): name is missing",
        "Skipped line 9 (G7): daily_units is not a valid number",
        "Skipped line 10 (A1): repeated sku",
    ]
    assert lines[4].startswith("Wrote 5 products")


@pytest.mark.parametrize("on_hand, daily_units, status", [
    (100, 5, "REORDER"),   # 20 days, limit 21
    (524, 25, "REORDER"),  # 20.96 days: shown as 21.0, but still below 21
    (105, 5, "OK"),        # exactly 21 days
])
def test_status_at_the_limit(on_hand, daily_units, status):
    assert make_product(on_hand=on_hand, daily_units=daily_units)["status"] == status


def test_zero_daily_units_is_no_sales_with_blank_cover():
    product = make_product(daily_units=0)
    assert product["status"] == "NO SALES"
    assert product["days_of_cover"] is None


def test_order_is_cover_then_sku_then_no_sales():
    products = [make_product("Z", daily_units=0), make_product("Y", daily_units=0),
                make_product("C", 50), make_product("B", 100), make_product("A", 100)]
    assert [p["sku"] for p in sorted(products, key=sort_key)] == ["C", "A", "B", "Y", "Z"]


@pytest.mark.parametrize("changes, reason", [
    ({"sku": ""}, "sku is missing"),
    ({"name": "  "}, "name is missing"),
    ({"lead_time_days": None}, "lead_time_days is missing"),  # the row stops early
    ({"on_hand": "-3"}, "on_hand is negative"),
    ({"daily_units": "-0.5"}, "daily_units is negative"),
    ({"lead_time_days": "-1"}, "lead_time_days is negative"),
    ({"daily_units": "five"}, "daily_units is not a valid number"),
    ({"daily_units": "nan"}, "daily_units is not a valid number"),
    ({"on_hand": "9" * 400}, "on_hand is not a valid number"),
    ({"on_hand": "2000000000"}, "on_hand is too large"),
    ({"on_hand": "2.5"}, "on_hand is not a whole number"),
    ({None: ["extra"]}, "too many values"),
])
def test_bad_row_gives_the_reason(changes, reason):
    with pytest.raises(ValueError) as error:
        parse_row(make_row(changes))
    assert str(error.value) == reason


def test_daily_units_can_have_decimals():
    assert parse_row(make_row({"daily_units": "2.5"}))["daily_units"] == 2.5


def test_good_row_is_kept_after_a_bad_row_with_the_same_sku(files):
    products, report = files
    products.write_text(HEADER + "A1,Mug,-1,5,14\nA1,Mug,100,5,14\n")
    assert run(products, report) == 0
    assert "A1,Mug,100,5,14,20.0,REORDER" in report.read_text()


@pytest.mark.parametrize("content, message", [
    (None, "Cannot find"),
    ("", "The file is empty"),
    ("sku,name,on_hand,daily_units\nA1,Mug,100,5\n", "Missing column: lead_time_days"),
    (HEADER, "No valid products"),
    (HEADER + "A1,Mug,-1,5,14\n", "No valid products"),
])
def test_nothing_to_report_shows_a_message_and_keeps_the_old_report(files, capsys, content, message):
    products, report = files
    report.write_text("old report")
    if content is not None:
        products.write_text(content)
    assert run(products, report) == 1
    output = capsys.readouterr().out
    assert message in output
    assert "No new report was written." in output
    assert report.read_text() == "old report"


def test_file_that_is_not_text_shows_a_message(files, capsys):
    products, report = files
    products.write_bytes(b"\xff\xfe\x00\x81")
    assert run(products, report) == 1
    assert "Cannot read" in capsys.readouterr().out


def test_file_saved_by_excel_is_read(files):
    products, report = files
    products.write_text(SAMPLE, encoding="utf-8-sig")
    assert run(products, report) == 0
    assert report.read_text() == EXPECTED


def test_same_input_gives_the_same_report(files):
    products, report = files
    products.write_text(SAMPLE)
    run(products, report)
    first = report.read_bytes()
    run(products, report)
    assert report.read_bytes() == first


@pytest.mark.parametrize("on_hand, daily_units, lead_time_days, cover_days, quantity", [
    (100, 5, 14, 30, 120),   # the example in the main README
    (0, 0.1, 0, 30, 3),      # 0.1 * 30 is slightly above 3 in Python, but must not become 4
    (22, 1.5, 20, 30, 45),   # exactly 45: the 22 are sold before the delivery
    (10, 0.7, 14, 7, 5),     # 4.7 is rounded up
    (999, 1, 5, 30, 0),      # never below 0
    (0, 3, 14, 30, 90),      # sales missed before the delivery are not ordered again
])
def test_order_quantity(on_hand, daily_units, lead_time_days, cover_days, quantity):
    assert order_quantity(on_hand, daily_units, lead_time_days, cover_days) == quantity


def test_safety_days_change_the_status():
    product = make_product()  # 20 days of cover
    add_status(product, safety_days=6)  # limit 20
    assert product["status"] == "OK"
    assert product["order_quantity"] == 0


@pytest.mark.parametrize("on_hand, order_in_days, missed_units, on_arrival", [
    (50, 0, 20, 0),    # lasts 10 of the 14 days until delivery
    (70, 0, 0, 0),     # runs out on the day of the delivery
    (105, 0, 0, 35),   # exactly at the limit of 21
    (134, 5, 0, 64),   # 26.8 days, so 5 full days above the limit
])
def test_outlook(on_hand, order_in_days, missed_units, on_arrival):
    product = make_product(on_hand=on_hand)
    add_outlook(product)
    assert product["order_in_days"] == order_in_days
    assert product["missed_units"] == missed_units
    assert product["on_arrival"] == on_arrival


def test_no_sales_has_no_order_date():
    product = make_product(daily_units=0)
    add_outlook(product)
    assert product["order_in_days"] is None
    assert product["missed_units"] == 0


def test_command_line_options(files, capsys):
    products, report = files
    products.write_text(SAMPLE)
    options = ["--input", str(products), "--output", str(report)]
    assert main([*options, "--safety-days", "0", "--cover-days", "10"]) == 0
    assert "A1,Mug,100,5,14,20.0,OK,0" in report.read_text()
    assert "Nothing to reorder." in capsys.readouterr().out


@pytest.mark.parametrize("options, message", [
    (["--safety-days", "-1"], "Safety days must be between 0 and 365"),
    (["--safety-days", "0", "--cover-days", "0"], "Order cover must be between 1 and 365"),
    (["--safety-days", "31"], "Order cover cannot be shorter than safety days"),
    (["--cover-days", "ten"], "invalid int value"),
])
def test_wrong_options_show_a_message(options, message, capsys):
    with pytest.raises(SystemExit):
        main(options)
    assert message in capsys.readouterr().err


def test_report_never_replaces_the_input(files, capsys):
    products, _ = files
    products.write_text(SAMPLE)
    assert run(products, products) == 1
    assert products.read_text() == SAMPLE
    assert "cannot replace the input" in capsys.readouterr().out


def test_report_folder_that_does_not_exist_shows_a_message(files, capsys):
    products, report = files
    products.write_text(SAMPLE)
    assert run(products, report.parent / "missing" / "report.csv") == 1
    assert "Cannot write" in capsys.readouterr().out
