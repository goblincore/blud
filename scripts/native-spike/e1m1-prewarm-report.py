"""Summarize paired PREWARM_FRAMES captures. Run with BASE PATCHED [BASE PATCHED ...]."""

import json
import math
import sys
from pathlib import Path
from statistics import mean, median


def builds(row):
    return [b for b in row['builds'] if b[0] == 'build']


def build_ms(row):
    return sum(b[-1] for b in builds(row))


def window(rows):
    times = sorted(row['wall'] for row in rows)
    costs = [build_ms(row) for row in rows]
    return dict(
        mean=round(mean(times), 2),
        p95=round(times[math.ceil(.95 * len(times)) - 1], 2),
        p99=round(times[math.ceil(.99 * len(times)) - 1], 2),
        maximum=round(times[-1], 2),
        over33=sum(t > 1000 / 30 for t in times),
        over50=sum(t > 50 for t in times),
        excessOver50=round(sum(max(t - 50, 0) for t in times), 2),
        buildMs=round(sum(costs), 2),
        maxBuildMs=round(max(costs), 2),
    )


def read(path):
    startup = json.loads((path / 'startup.json').read_text())
    trace = json.loads((path / 'trace.json').read_text())
    with (path / 'rows.jsonl').open() as source:
        rows = [json.loads(line) for line in source]
    if (len(rows) < 360 or len(trace['stateTrace']) != len(rows)
            or any(i != row['frame'] for i, row in enumerate(rows))):
        raise ValueError(f'{path} requires a contiguous replay of at least 360 ticks')
    run = dict(
        name=path.name, frames=len(rows), misses=trace['eventMisses'],
        firstDivergence=trace['firstDivergence'],
        ready=round(startup['ready'], 2), crowd=round(startup['crowd'], 2),
        warm=round(startup['warm']['ms'], 2),
        drawOnce=round(startup['warm']['phases']['drawOnce'], 2),
        levelDone=next((row['frame'] for row in rows if row['done'] is not None), None),
        start=window(rows[:10]), portals=window(rows[10:189]),
        opening=window(rows[:189]), first360=window(rows[:360]),
        ticks={i: dict(wall=round(rows[i]['wall'], 2), buildMs=round(build_ms(rows[i]), 2),
                       builds=[b[1] for b in builds(rows[i]) if b[-1] >= 2])
               for i in (0, 1, 5, 7, 43, 89, 90, 99, 142, 160, 161, 162, 192)},
    )
    if len(rows) >= 1786:
        run['combat'] = window(rows[189:1786])
    return run, trace['stateTrace'], [row['player'] for row in rows]


def compare(base, patched):
    a, hashes, poses = read(base)
    b, other_hashes, other_poses = read(patched)
    if hashes != other_hashes or poses != other_poses:
        raise ValueError(f'Mismatched gameplay in {base} and {patched}')
    return dict(base=a, patched=b, matchingTicks=len(hashes))


def medians(runs):
    # Only combine metrics for matching windows. Some pairs end at tick 359.
    result = {}
    for key in runs[0]:
        if not all(key in run for run in runs):
            continue
        values = [run[key] for run in runs]
        if all(isinstance(v, dict) for v in values):
            result[key] = medians(values)
        elif key != 'frames' and all(isinstance(v, (int, float)) for v in values):
            result[key] = round(median(values), 2)
    return result


if __name__ == '__main__':
    paths = list(map(Path, sys.argv[1:]))
    if not paths or len(paths) % 2:
        sys.exit('Expected BASE PATCHED [BASE PATCHED ...]')
    pairs = [compare(a, b) for a, b in zip(paths[::2], paths[1::2])]
    summary = {key: medians([p[key] for p in pairs]) for key in ('base', 'patched')}
    print(json.dumps(dict(medians=summary, pairs=pairs), indent=2))
