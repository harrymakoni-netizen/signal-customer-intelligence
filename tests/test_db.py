"""engine.db: DuckDB limits come from the environment, a bad value never reaches a SET statement."""

from engine import db


def test_defaults_are_the_small_instance_limits(monkeypatch):
    for k in ("SIGNAL_ENGINE_MEM", "SIGNAL_ENGINE_THREADS", "SIGNAL_DATA_DIR"):
        monkeypatch.delenv(k, raising=False)
    s = db.engine_settings()
    assert s["memory_limit"] == "300MB" and s["threads"] == 1
    assert str(s["temp_directory"]).replace("\\", "/").endswith("data/tmp/duckdb")


def test_environment_overrides_and_bad_values_fall_back(monkeypatch, tmp_path):
    monkeypatch.setenv("SIGNAL_ENGINE_MEM", "1.5GB")
    monkeypatch.setenv("SIGNAL_ENGINE_THREADS", "3")
    monkeypatch.setenv("SIGNAL_DATA_DIR", str(tmp_path))
    s = db.engine_settings()
    assert s["memory_limit"] == "1.5GB" and s["threads"] == 3 and str(s["temp_directory"]).startswith(str(tmp_path))
    monkeypatch.setenv("SIGNAL_ENGINE_MEM", "1GB'; DROP TABLE x; --")
    monkeypatch.setenv("SIGNAL_ENGINE_THREADS", "many")
    s = db.engine_settings()
    assert s["memory_limit"] == "300MB" and s["threads"] == 1


def test_connection_applies_the_settings(monkeypatch, tmp_path):
    monkeypatch.setenv("SIGNAL_ENGINE_MEM", "256MB")
    monkeypatch.setenv("SIGNAL_ENGINE_THREADS", "2")
    monkeypatch.setenv("SIGNAL_DATA_DIR", str(tmp_path))
    con = db.connect()
    assert con.execute("SELECT current_setting('threads')").fetchone()[0] == 2
    assert "MiB" in str(con.execute("SELECT current_setting('memory_limit')").fetchone()[0])
    assert (tmp_path / "tmp" / "duckdb").is_dir()
