// Live tuning for an effect's numbers, renderer-free: merge a partial set into the live one, refusing what is out of range.

/** A bad value is refused and listed, never clamped; `reset: true` restores the defaults first. `ranges` are [min, max] inclusive. */
export function applyTuning<T extends Record<string, number>>(
  partial: Record<string, unknown>, live: T, defaults: Readonly<T>, ranges: Readonly<Record<keyof T, readonly [number, number]>>,
): { tuning: T; rejected: string[] } {
  const rejected: string[] = [];
  if (partial.reset === true) Object.assign(live, defaults);
  for (const [k, v] of Object.entries(partial)) {
    if (k === 'reset') continue;
    const range = Object.hasOwn(ranges, k) ? ranges[k as keyof T] : null;
    if (!range) rejected.push(`${k}: unknown`);
    else if (typeof v !== 'number' || !(v >= range[0] && v <= range[1])) rejected.push(`${k}: ${String(v)} outside [${range[0]}, ${range[1]}]`);
    else (live as Record<string, number>)[k] = v;
  }
  return { tuning: { ...live }, rejected };
}
