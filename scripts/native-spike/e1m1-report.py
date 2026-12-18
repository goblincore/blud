"""Summarize E1M1 replay timings. Run with python3 e1m1-report.py CAPTURE_DIR."""

import hashlib
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, median


def read(path):
    return [json.loads(line) for line in path.open()]


def group(k):
    if k in ("sdf:polys", "sdf:shell-hull", "sdf:occluder"):
        return "scene"
    if k.startswith("sdf:upscale"):
        return "upscale"
    if k.startswith("compute:sdf-") or k == "sdf:march":
        return "march"
    if k == "compute:probe-gather":
        return "probe"
    if k.startswith("post:"):
        return "post"
    if k.startswith("gib:"):
        return "gib"
    if k.startswith(("goo:", "shutter:", "effects", "sdf:late-fx")):
        return "fx"
    if k in (
        "compute:tile-bin",
        "sdf:last-blit",
        "sdf:accum",
        "sdf:composite",
        "sdf:march-chunks",
        "sdf:march-far",
    ):
        return "otherSDF"
    return "other"


def costs(row):
    a = sorted(row["samples"], key=lambda s: s[2])
    # Attribute elapsed time by completion order. Exclude periods with no
    # outstanding measured pass, even if timestamps overlap out of order.
    starts = [None] * len(a)
    earliest = math.inf
    for i in reversed(range(len(a))):
        earliest = min(earliest, a[i][1])
        starts[i] = earliest
    prev = earliest
    m = Counter()
    for i, (k, start, end) in enumerate(a):
        gap = max(0, starts[i] - prev)
        m["gap"] += gap
        m[group(k)] += end - prev - gap
        prev = end
    m["gpu"] = prev - earliest
    m["char"] = m["march"] + m["otherSDF"] + m["upscale"]
    m["effects"] = m["gib"] + m["fx"] + m["post"]
    m["busy"] = m["gpu"] - m["gap"]
    m["wall"] = row["wall"]
    m["draw"] = row["drawMs"]
    m["tick"] = row.get("tickMs", 0)
    m["cpu"] = m["tick"] + m["draw"]
    m["vis"] = len(row.get("vis", []))
    m["wounds"] = row.get("wounds", 0)
    m["frame"] = row["frame"]
    m["builds"] = len(row.get("builds", []))
    m["before"] = row.get("before", 0)
    m.update(row.get("phases", {}))
    return m


fields = [
    "wall",
    "cpu",
    "tick",
    "draw",
    "gpu",
    "gap",
    "busy",
    "scene",
    "probe",
    "char",
    "march",
    "upscale",
    "otherSDF",
    "effects",
    "gib",
    "fx",
    "post",
    "other",
    "vis",
    "wounds",
]


def summary(r, fn=mean):
    return {k: round(fn(x[k] for x in r), 3) for k in fields}


def pct(r, p):
    a = sorted(r)
    return a[math.ceil(len(a) * p) - 1]


def analyze(folder, limit=None):
    raw = read(folder / "rows.jsonl")
    trace = json.loads((folder / "trace.json").read_text())
    assert [x["frame"] for x in raw] == list(range(trace["frames"]))
    assert all(x["samples"] for x in raw)
    assert [x["hash"] for x in raw] == trace["stateTrace"]
    raw = raw[:limit]
    r = [costs(x) for x in raw]
    stable = [x for x in r if x["wall"] < 100]
    slow = sorted(stable, key=lambda x: -x["wall"])[: math.ceil(0.1 * len(stable))]
    windows = [r[i : i + 60] for i in range(0, len(r) - 59, 60)]
    windows = sorted(windows, key=lambda a: -median(x["wall"] for x in a))
    ans = {k: trace[k] for k in ("frames", "firstDivergence", "eventMisses")}
    ans["frames"] = len(raw)
    if limit and limit < trace["frames"]:
        ans["fullReplayMisses"] = ans.pop("eventMisses")
    ans.update(
        median=summary(r, median),
        p95=summary(r, lambda a: pct(a, 0.95)),
        stableCount=len(stable),
        mean=summary(stable),
        slowCount=len(slow),
        slow=summary(slow),
        windows=[dict(start=a[0]["frame"], **summary(a, median)) for a in windows[:8]],
        spikes=[
            {
                k: round(x[k], 2)
                for k in ("frame", "wall", "before", "cpu", "gpu", "gap", "builds")
            }
            for x in r
            if x["wall"] >= 100
        ],
    )
    if (folder / "poses.jsonl").exists():
        poses = defaultdict(lambda: defaultdict(dict))
        for row in read(folder / "poses.jsonl"):
            poses[row["frame"]][row["round"]][row["mode"]] = costs(row)
        ans["deltas"] = {}
        for key, left, right in [
            ("dispatch", "cached", "reuse"),
            ("direct", "cached", "unlit"),
            ("material", "unlit", "flat"),
            ("geometry", "flat", "hidden"),
            ("sector", "cached", "hidden"),
            ("shadows", "lit", "cached"),
            ("blur", "lit", "sharp"),
        ]:
            ds = {
                f: [
                    Counter({k: a[left][k] - a[right][k] for k in fields})
                    for a in reps.values()
                    if right in a
                ]
                for f, reps in poses.items()
            }
            ds = {f: a for f, a in ds.items() if a}
            if not ds:
                continue
            ans["deltas"][key] = {
                k: round(median(median(x[k] for x in a) for a in ds.values()), 3)
                for k in ("busy", "draw", "gpu", "wall", "scene", "gib")
            }
            ans["deltas"][key]["pairs"] = sum(map(len, ds.values()))
            ans["deltas"][key]["byFrame"] = {
                f: round(median(x["busy"] for x in a), 3) for f, a in ds.items()
            }
    return ans


def paired(base, diag):
    r = read(base / "rows.jsonl")
    b = read(diag / "rows.jsonl")
    r = r[: len(b)]
    assert len(r) == len(b) and all(
        x["hash"] and x["hash"] == y["hash"] and x["player"] == y["player"]
        for x, y in zip(r, b)
    )
    a = analyze(base, len(b))
    aux = analyze(diag)
    a["deltas"] = aux["deltas"]
    a["replay"] = {
        "trace": hashlib.sha256(
            json.dumps([x["hash"] for x in r]).encode()
        ).hexdigest(),
        "matchedTicks": len(r),
        "instrumentedMisses": aux["eventMisses"],
    }
    a["diagnosticSpikes"] = aux["spikes"]
    a["buildsAndStalls"] = []
    for row in b:
        builds = [q for q in row["builds"] if q[0] == "build"]
        ms = sum(q[3] for q in builds)
        if ms >= 10 or row["wall"] >= 45:
            f = row["frame"]
            a["buildsAndStalls"].append(
                {
                    "frame": f,
                    "zone": row["zone"],
                    "baseline": round(r[f]["wall"], 2),
                    "repeat": round(row["wall"], 2),
                    "before": round(row["before"], 2),
                    "tick": round(row["tickMs"], 2),
                    "draw": round(row["drawMs"], 2),
                    "build": round(ms, 2),
                    "count": len(builds),
                    "targets": [q[1] or q[2] for q in builds],
                    "kitPhase": round(
                        row["phases"].get("tick:burn-kit-viewtime", 0), 2
                    ),
                }
            )
    p = read(diag / "poses.jsonl")
    a["shadows"] = dict(
        Counter(
            (x["mode"] + "-" + str(sum(k == "sdf:polys" for k, l, h in x["samples"])))
            for x in p
        )
    )
    rs = [costs(row) for row in r]
    di = [costs(row) for row in b]
    s = [x for x in rs if x["wall"] < 100]
    slow = sorted(s, key=lambda x: -x["wall"])[: a["slowCount"]]

    def attribution(samples):
        m = [di[x["frame"]] for x in samples]
        cols = [
            "tick:ai-separation",
            "body-step",
            "blood-simulation-and-sync",
            "tick:occluder-hull",
            "cpu:sdf:polys",
            "cpu:sdf:shell-hull",
            "cpu:gib:selected",
            "cpu:gib:resolve",
            "tick",
            "draw",
            "cpu",
        ]
        return {k: round(mean(x[k] for x in m), 3) for k in cols}

    a["cpuInstrumentation"] = {"steady": attribution(s), "slow": attribution(slow)}
    a["focus"] = {}
    for i in sorted({max(0, x["frame"] - 7) for x in p}):
        if i + 15 > len(r):
            continue
        z = rs[i : i + 15]
        a["focus"][i] = {
            "zone": b[i]["zone"],
            "medianWall": median(x["wall"] for x in z),
            **summary(z),
        }
    for k in a["deltas"].values():
        k["byFrame"] = {
            f: {"busy": v, "zone": b[f]["zone"]} for f, v in k["byFrame"].items()
        }
    return a


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    data = paired(folder, Path(sys.argv[2])) if len(sys.argv) > 2 else analyze(folder)
    if len(sys.argv) > 3:
        demo = json.loads(Path(sys.argv[3]).read_text())
        trace = json.loads((folder / "trace.json").read_text())
        assert trace["frames"] == len(demo["frames"])
        dt = [x["dt"] * 1000 for x in demo["frames"]]
        data["recording"] = {
            "file": Path(sys.argv[3]).name,
            "frames": len(dt),
            "median": round(median(dt), 2),
            "p95": round(pct(dt, 0.95), 2),
            "p99": round(pct(dt, 0.99), 2),
            "over40": sum(t > 40 for t in dt),
            "clamped": [i for i, t in enumerate(dt) if t >= 50],
        }
    print(json.dumps(data, indent=2))
