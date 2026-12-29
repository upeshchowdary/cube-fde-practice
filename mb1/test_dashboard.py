import json
import threading
from http.client import HTTPConnection

import pytest

from mb1.dashboard import MAX_UPLOAD, Handler, Server, make_answer
from mb1.stock_alert import run
from mb1.test_stock_alert import EXPECTED, HEADER, SAMPLE


@pytest.fixture(scope="module")
def ask():
    """Start the real server on a free port. Return a function that sends one request."""
    server = Server(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def send(method, path, body=None, headers={}):
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        connection.request(method, path, body, headers)
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response.status, data

    yield send
    server.shutdown()
    server.server_close()


def test_dashboard_and_command_line_write_the_same_report(tmp_path):
    source, report = tmp_path / "products.csv", tmp_path / "report.csv"
    source.write_text(SAMPLE)
    run(source, report)
    assert make_answer(SAMPLE.encode())["report_csv"] == report.read_text() == EXPECTED


def test_answer_has_what_the_page_shows():
    answer = make_answer(SAMPLE.encode(), safety_days=7, cover_days=30)
    mug = answer["products"][0]
    assert (mug["sku"], mug["cover_text"], mug["limit"]) == ("A1", "20.0", 21)
    assert answer["skipped"][0] == {"line": 7, "sku": "E5", "reason": "on_hand is negative"}


@pytest.mark.parametrize("data, message", [
    (b"", "The file is empty"),
    (b"\xff\xfe\x00\x81", "This is not a CSV file that can be read"),
    (HEADER.encode(), "The file has no valid products"),
    ((HEADER + "A1,Mug,-1,5,14\n").encode(),
     "The file has no valid products. Line 2: on_hand is negative"),
])
def test_bad_file_gives_a_clear_message(data, message):
    with pytest.raises(ValueError) as error:
        make_answer(data)
    assert str(error.value) == message


@pytest.mark.parametrize("path", ["/", "/style.css", "/app.js", "/charts.js", "/forecast.js",
                                  "/archivo.woff2", "/api/report"])
def test_every_page_opens(ask, path):
    status, data = ask("GET", path)
    assert status == 200
    assert data


@pytest.mark.parametrize("path", ["/stock_alert.py", "/../stock_alert.py", "/%2e%2e/stock.py"])
def test_other_files_cannot_be_opened(ask, path):
    assert ask("GET", path)[0] == 404


def test_upload_uses_the_settings(ask):
    status, data = ask("POST", "/api/report?safety_days=0&cover_days=10", SAMPLE.encode())
    assert status == 200
    assert {product["status"] for product in json.loads(data)["products"]} == {"OK", "NO SALES"}


@pytest.mark.parametrize("query, message", [
    ("safety_days=x", "Settings must be whole numbers"),
    ("safety_days=-1", "Safety days must be between 0 and 365"),
    ("safety_days=31", "Order cover cannot be shorter than safety days"),
])
def test_wrong_settings_show_a_message(ask, query, message):
    status, data = ask("GET", f"/api/report?{query}")
    assert status == 400
    assert json.loads(data)["error"] == message


def test_file_that_is_too_large_is_refused(ask):
    status, _ = ask("POST", "/api/report", headers={"Content-Length": str(MAX_UPLOAD + 1)})
    assert status == 413
