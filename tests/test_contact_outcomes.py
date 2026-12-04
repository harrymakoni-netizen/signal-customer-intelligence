from datetime import date

from engine.contact_outcomes import measure


def test_return_window_uses_a_later_transaction_and_includes_day_thirty_only():
    contacts = [
        {"id": "same", "pid": "C-00001", "start": "2026-05-01"},
        {"id": "day30", "pid": "C-00002", "start": "2026-05-01"},
        {"id": "day31", "pid": "C-00003", "start": "2026-05-01"},
    ]
    index = {
        "observed_through": "2026-06-30",
        "byPid": {
            "C-00001": ["2026-05-01", "2026-06-01"],
            "C-00002": ["2026-05-01", "2026-05-31"],
            "C-00003": ["2026-06-01"],
        },
    }
    assert measure(index, date(2026, 6, 15), contacts)["outcomes"] == {
        "same": {"status": "not_returned", "returned_on": None},
        "day30": {"status": "returned", "returned_on": "2026-05-31"},
        "day31": {"status": "not_returned", "returned_on": None},
    }
    assert measure(index, date(2026, 5, 30), contacts)["outcomes"]["day30"] == {
        "status": "pending", "returned_on": None,
    }


def test_data_coverage_keeps_a_contact_pending_without_a_return():
    index = {"observed_through": "2026-05-15", "byPid": {"C-00001": ["2026-05-13"]}}
    contacts = [
        {"id": "a", "pid": "C-00001", "start": "2026-05-01"},
        {"id": "b", "pid": "C-00002", "start": "2026-05-01"},
    ]
    result = measure(index, date(2026, 9, 1), contacts)
    assert result["observed_through"] == "2026-05-15"
    assert result["outcomes"]["a"]["status"] == "returned"
    assert result["outcomes"]["b"]["status"] == "pending"


def test_activity_index_excludes_fees_interest_and_failed_attempts():
    import duckdb

    from engine.contact_outcomes import activity_index

    class FixtureStore:
        data_end = date(2026, 5, 10)

    store = FixtureStore()
    with duckdb.connect() as con:
        store.con = con
        con.execute("""
            CREATE TABLE canon AS SELECT * FROM (VALUES
                ('C-00001', DATE '2026-05-02', true, true, true),
                ('C-00001', DATE '2026-05-03', false, true, true),
                ('C-00001', DATE '2026-05-04', true, false, false),
                ('C-00001', DATE '2026-05-05', true, false, true),
                ('C-00001', DATE '2026-05-05', true, false, true)
            ) AS t(customer_id, txn_date, is_activity, is_bank_initiated, is_completed)
        """)
        index = activity_index(store)
    assert index["byPid"] == {"C-00001": ["2026-05-05"]}
