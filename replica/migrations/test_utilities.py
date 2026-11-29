#!/usr/bin/env python3
"""Behaviour tests for migration 0003 (Utilities), run on local SQLite like test_schema.py.

    python test_utilities.py
"""
import json, os, sqlite3, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
SA = "Saudi Arabia"
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
for f in ("0001_init.sql", "0002_seed.sql", "0003_utilities.sql"):
    with open(os.path.join(HERE, f), encoding="utf-8") as fh:
        db.executescript(fh.read())
x = db.execute
results = {"ok": 0, "fail": 0}
u = lambda: uuid.uuid4().hex


def check(name, fn, expect_error=None):
    try:
        r = fn()
    except Exception as e:  # noqa: BLE001
        if expect_error and expect_error in str(e):
            print(f"ok   {name}: refused ({e})"); results["ok"] += 1
        else:
            print(f"FAIL {name}: {e}"); results["fail"] += 1
        return
    if expect_error:
        print(f"FAIL {name}: expected '{expect_error}', got {r}"); results["fail"] += 1
    else:
        print(f"ok   {name}: {r}"); results["ok"] += 1


check("seed counts (components, wire specs, utilities permissions)", lambda: x(
    "select (select count(*) from toolstring_components),(select count(*) from wire_specs),"
    "(select count(*) from role_permissions where menu_key='utilities')").fetchone())
check("every role that can view jobs can view utilities", lambda: x(
    "select count(*) from role_permissions j where j.menu_key='jobs' and j.can_view=1 and not exists "
    "(select 1 from role_permissions u where u.menu_key='utilities' and u.role=j.role and u.can_view=1)").fetchone()[0] == 0)

# components and strings
C = u()
check("component", lambda: x("insert into toolstring_components (id,country,name,category,od_in,length_ft,weight_lb) values (?,?,?,?,?,?,?)",
                             (C, SA, "Stem 2.5in x 5ft", "stem", 2.5, 5, 95)).rowcount)
check("duplicate component name per country", lambda: x("insert into toolstring_components (id,country,name,category,od_in,length_ft,weight_lb) values (?,?,?,?,?,?,?)",
                                                        (u(), SA, "Stem 2.5in x 5ft", "stem", 2.5, 5, 95)), "UNIQUE")
check("bad category", lambda: x("insert into toolstring_components (id,country,name,category,od_in,length_ft,weight_lb) values (?,?,?,?,?,?,?)",
                                (u(), SA, "X", "widget", 1, 1, 1)), "CHECK")
check("zero OD refused", lambda: x("insert into toolstring_components (id,country,name,od_in,length_ft,weight_lb) values (?,?,?,?,?,?)",
                                   (u(), SA, "Y", 0, 1, 1)), "CHECK")
items = [{"component": "Rope socket 1.5in", "od_in": 1.5, "length_ft": 0.8, "weight_lb": 5.5},
         {"component": "Stem 2.5in x 5ft", "component_id": C, "od_in": 2.5, "length_ft": 5, "weight_lb": 95}]
T = u()
check("toolstring", lambda: x("insert into toolstrings (id,country,name,items,total_length_ft,total_weight_lb,max_od_in) values (?,?,?,?,?,?,?)",
                              (T, SA, "Drift 2.5in", json.dumps(items), 5.8, 100.5, 2.5)).rowcount)
check("toolstring items must be json", lambda: x("insert into toolstrings (id,country,name,items) values (?,?,?,?)", (u(), SA, "Bad", "{not json")), "CHECK")

# wells
W = u()
survey = [{"md_ft": 0, "inc_deg": 0, "azi_deg": 0}, {"md_ft": 10000, "inc_deg": 35, "azi_deg": 340}]
check("well", lambda: x("insert into wells (id,country,name,survey,geometry,sections,td_ft,source) values (?,?,?,?,?,?,?,?)",
                        (W, SA, "HRDH-1", json.dumps(survey), "[]", "[]", 10000, "manual")).rowcount)
check("well name unique per country, case-insensitive", lambda: x("insert into wells (id,country,name) values (?,?,?)", (u(), SA, "hrdh-1")), "UNIQUE")
check("same well name in another country is fine", lambda: x("insert into wells (id,country,name) values (?,?,?)", (u(), "Bahrain", "HRDH-1")).rowcount)
check("bad depth_ref", lambda: x("insert into wells (id,country,name,depth_ref) values (?,?,?,?)", (u(), SA, "Z", "middle")), "CHECK")

# wire specs
check("wire spec unique per grade+size", lambda: x("insert into wire_specs (id,grade,size_in) values (?,?,?)", (u(), "gd31mo", 0.108)), "UNIQUE")
check("max tension pct range", lambda: x("insert into wire_specs (id,grade,size_in,max_tension_pct) values (?,?,?,?)", (u(), "New", 0.092, 95)), "CHECK")

# predictions
x("insert into wg_units values ('SL-50',?,2022,1,'t')", (SA,))
J = u()
x("insert into jobs (id,country,ticket_no,unit_number,start_date,end_date,well,toolstring) values (?,?,?,?,?,?,?,?)",
  (J, SA, "S-2001", "SL-50", "2026-11-29", "2026-11-30", "HRDH-1", json.dumps(items)))
P = u()
check("prediction linked to job, well and string", lambda: x(
    "insert into run_predictions (id,country,job_id,well_id,toolstring_id,wire_serial_number,inputs,results,max_pooh_lb,engine_version) values (?,?,?,?,?,?,?,?,?,?)",
    (P, SA, J, W, T, "W-001", "{}", "{}", 812.5, "0.9.1")).rowcount)
check("prediction results immutable", lambda: x("update run_predictions set results='{\"x\":1}' where id=?", (P,)), "immutable")
check("prediction keys (rpr, report) may be filled later", lambda: x("update run_predictions set rpr_key='rpr/x.rpr' where id=?", (P,)).rowcount)
check("deleting the string keeps the prediction", lambda: (x("delete from toolstrings where id=?", (T,)), x("select toolstring_id from run_predictions where id=?", (P,)).fetchone())[1])
check("prediction inputs must be json", lambda: x("insert into run_predictions (id,country,inputs,results,engine_version) values (?,?,?,?,?)", (u(), SA, "nope", "{}", "1")), "CHECK")

print(f"\n{results['ok']} ok, {results['fail']} failed")
raise SystemExit(1 if results["fail"] else 0)
