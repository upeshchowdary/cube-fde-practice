import pytest

from mb1.stock_alert import add_status, main, parse_row, sort_key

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
sku,name,on_hand,daily_units,lead_time_days,days_of_cover,status
A1,Mug,100,5,14,20.0,REORDER
A2,Cup,60,3,10,20.0,OK
C3,Bag,524,25,14,21.0,REORDER
B2,Lamp,105,5,14,21.0,OK
D4,Clock,40,0,10,,NO SALES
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
    assert main(products, report) == 0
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
    assert main(products, report) == 0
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
    assert main(products, report) == 1
    output = capsys.readouterr().out
    assert message in output
    assert "No new report was written." in output
    assert report.read_text() == "old report"


def test_file_that_is_not_text_shows_a_message(files, capsys):
    products, report = files
    products.write_bytes(b"\xff\xfe\x00\x81")
    assert main(products, report) == 1
    assert "Cannot read" in capsys.readouterr().out


def test_file_saved_by_excel_is_read(files):
    products, report = files
    products.write_text(SAMPLE, encoding="utf-8-sig")
    assert main(products, report) == 0
    assert report.read_text() == EXPECTED


def test_same_input_gives_the_same_report(files):
    products, report = files
    products.write_text(SAMPLE)
    main(products, report)
    first = report.read_bytes()
    main(products, report)
    assert report.read_bytes() == first
