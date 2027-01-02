// src/lab/sdf-zombie/webgpu/encounter-director.ts
//
// Encounter director: line-of-sight and fire-lane tests, plus the per-agent orders (idle, combat, pursue, search, return, yield).

import type { Vec3 } from '../types';
import type { FiringSpots } from '../soldier-temperament';
import type { BrainPlayer } from '../brain';
import type { Aabb } from './game-level';
import type { EncounterNavigation } from './encounter-navigation';
import type { RoomReach } from './room-reach';
export interface EncounterAgent {
    id: number;
    pos: Vec3;
    yaw: number;
    home: Vec3;
    room: number;
    soldier: boolean;
    /** Has a usable firearm; identity remains Soldier when false. */
    ranged?: boolean;
    disabled: boolean;
    /** Where he waits for a firing lane, by temperament; absent = FIRING_SPOTS. */
    spots?: FiringSpots;
    /** It opens up from this far (m) and keeps its own turn instead of waiting for the one lane other gunners share: a
     *  floater, whose every shot is announced. */
    fireRange?: number;
    /** How it gets about, when not the level's way (a floater's own grid). */
    nav?: EncounterNavigation;
    /** Hit since the last update: it knows who did it, wherever they are. */
    hurt?: boolean;
    /** It hears gunfire through walls: a sealed group that a level script sends in once it notices the player. */
    hearsThroughWalls?: boolean;
}
/** WHO LEARNS WHERE THE PLAYER IS. By sight (`sight` m, in front of it; `close` m, whichever way it faces), by being
 *  hurt, by gunfire within `noise` m, or from an ally near by who sees them; the last two only in the player's room or
 *  one joined to it by an open door (room-reach.ts). Everyone else stays asleep where they stand. */
const WAKE = { sight: 10, close: 3, noise: 12, rooms: 1, reachEvery: .25 } as const;
/** THE SOLDIER'S ORDERS STICK (agents with `spots`). Everything here is decided afresh each frame, and two equally good
 *  answers used to alternate frame by frame; he turns to where he runs, so he flipped back and forth on the spot. */
const COMMIT = {
    /** He keeps a post he was sent to for at most this long, and at least `least` even if it gets taken (s). */
    post: 3, least: .6,
    /** There, or done with it: no new post for this long (s). */
    rest: .8,
    /** Making way for someone (s). */
    yield: .45,
    /** A further corner of his route must stay in clear reach this long before he heads for it (s). */
    corner: .15,
    /** Losing sight of the player for less than this is the edge of a wall, not losing them (s). He cannot fire meanwhile. */
    sight: .25,
    /** Having caught sight of them again he takes this much longer to come clear of the corner (s). */
    clear: .5,
    /** The firing lane is his for at least this long though someone crosses it, and he stops for it only once he has had
     *  it this long (s). He never fires while it is blocked. */
    lane: .4, stop: .2,
    /** Standing, he sets off only with this much clear floor ahead (m): on the move he gives way at .95. */
    start: 1.5,
} as const;
/** DOORWAYS, soldiers only: one at a time. The others hold back this far from it (m); a man in one with others waiting
 *  gets out into the room before he fires, unless he has nowhere to go or fired in the last `burst` s. */
const DOOR = { hold: 1.6, sample: .2, claim: 1.5, burst: .8, waiting: 1 } as const;
/** HOW MANY MAY SHOOT AT ONCE. Soldiers with `spots` share `most` firing lanes and open up from `range` (their
 *  weapon's own); any other gunner still waits for the one lane, and takes one of these. It was one for everybody: five
 *  men in view and four of them standing about. `lease` is how long a lane is kept before the first
 *  shot and `after` how long after each one (s): a man between bursts hands it on. `apart`: the next
 *  soldier joins in this long after the last one did (s), so they do not all fire on one beat. */
const LANES = { most: 3, range: 7, lease: 1.4, after: .5, apart: .35, otherRange: 6, otherLease: 3.5, otherAfter: .8, announcedLease: 2.4 } as const;
/** A gunner with a turn of its own keeps farther off: its shot needs room to be dodged. */
const FAR_SPOTS: FiringSpots = { range: 5, stay: 6, angles: [-.45, .45, -.9, .9, 0] };
const FIRING_SPOTS: FiringSpots = { range: 3.8, stay: 4.5, angles: [-.65, .65, -1.1, 1.1, 0] };
export interface EncounterOrder {
    mode: 'idle' | 'combat' | 'pursue' | 'search' | 'return' | 'yield';
    player: BrainPlayer | null;
    visible: boolean;
    fireAllowed: boolean;
    moveTarget: Vec3 | null;
    halt: boolean;
    /** Where the whole route ends (moveTarget is only its next corner). */
    goal?: Vec3 | null;
}
/** A gunner who waits for the one lane all such gunners share. */
const shares = (a: EncounterAgent) => !a.spots && a.fireRange === undefined;
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
export function clearSight(a: Vec3, b: Vec3, boxes: readonly Aabb[]): boolean {
    for (const box of boxes) {
        let lo = 0, hi = 1;
        for (let k = 0; k < 3; k++) {
            const d = b[k]! - a[k]!;
            if (Math.abs(d) < 1e-8) {
                if (a[k]! < box.min[k]! || a[k]! > box.max[k]!) {
                    lo = 2;
                    break;
                }
                continue;
            }
            const u = (box.min[k]! - a[k]!) / d, v = (box.max[k]! - a[k]!) / d;
            lo = Math.max(lo, Math.min(u, v));
            hi = Math.min(hi, Math.max(u, v));
        }
        if (lo <= hi && hi >= 0 && lo <= 1)
            return false;
    }
    return true;
}
/** Conservative shotgun lane, widened with distance for the pellet spread. */
export function clearFireLane(self: EncounterAgent, target: Vec3, agents: readonly EncounterAgent[]): boolean {
    const dx = target[0] - self.pos[0], dz = target[2] - self.pos[2], length = Math.hypot(dx, dz);
    if (length < .001)
        return false;
    return !agents.some(a => {
        if (a.id === self.id || a.disabled)
            return false;
        const along = ((a.pos[0] - self.pos[0]) * dx + (a.pos[2] - self.pos[2]) * dz) / length;
        const side = Math.abs((a.pos[0] - self.pos[0]) * dz - (a.pos[2] - self.pos[2]) * dx) / length;
        return along > 0 && along < length + .2 && side < .45 + along * .07;
    });
}
/** Eye height over a body's floor (both ends of a sight line). */
const EYE_M = 1.4;
/** A sector level's walls, floors and ceilings for sight (sector-ray.ts sectorSightBlocker): true
 *  when the segment is blocked. Absent on room levels, where sight is furniture boxes only, at a
 *  flat 1.4 m. */
export type SectorSightBlocked = (a: Vec3, b: Vec3) => boolean;
export function createEncounterDirector(nav: EncounterNavigation, boxes: readonly Aabb[], sectorBlocked?: SectorSightBlocked, reach?: RoomReach) {
    // Sight from a body's eye to the player's. Room levels: y 1.4 at both ends, boxes only (as
    // before). Sector levels: each end 1.4 m over its own floor (a soldier on a ledge sees the player
    // below), and the sector geometry blocks too.
    // Scratch eyes: neither clearSight nor the blocker keeps them.
    const eyeA: [number, number, number] = [0, 0, 0], eyeB: [number, number, number] = [0, 0, 0];
    const sees = (from: Vec3, to: Vec3): boolean => {
        eyeA[0] = from[0]; eyeA[1] = sectorBlocked ? from[1] + EYE_M : EYE_M; eyeA[2] = from[2];
        eyeB[0] = to[0]; eyeB[1] = sectorBlocked ? to[1] + EYE_M : EYE_M; eyeB[2] = to[2];
        if (!sectorBlocked)
            return clearSight(eyeA, eyeB, boxes);
        return Number.isFinite(eyeA[1]) && Number.isFinite(eyeB[1]) && clearSight(eyeA, eyeB, boxes) && !sectorBlocked(eyeA, eyeB);
    };
    type Memory = {
        at: Vec3;
        age: number;
        search: number;
    };
    const memory = new Map<number, Memory>(), lastShot = new Map<number, number>();
    const routes = new Map<number, {
        goal: Vec3;
        path: Vec3[];
        age: number;
        /** The corner he heads for (its place in `path`), and how long a further one has been in reach. */
        corner: number;
        clear: number;
    }>();
    const posts = new Map<number, { goal: Vec3; since: number }>(), restUntil = new Map<number, number>();
    const yields = new Map<number, { until: number; aside: Vec3 | null }>();
    const seenAt = new Map<number, number>(), sinceSeen = new Map<number, number>(), chasing = new Map<number, Vec3>();
    /** Who was on the move last frame. */
    const moving = new Set<number>();
    const wayClear = (a: EncounterAgent, to: Vec3, agents: readonly EncounterAgent[]) => {
        const dx = to[0] - a.pos[0], dz = to[2] - a.pos[2], far = Math.hypot(dx, dz);
        return far < .001 || !agents.some(b => {
            if (b.id === a.id || b.disabled) return false;
            const x = b.pos[0] - a.pos[0], z = b.pos[2] - a.pos[2], along = (x * dx + z * dz) / far;
            return along > .15 && along < Math.min(far, COMMIT.start) && Math.abs(x * dz - z * dx) / far < .6;
        });
    };
    let lastOrders: ReadonlyMap<number, EncounterOrder> = new Map();
    const passageAt = (p: Vec3) => nav.passageAt?.(p) ?? -1;
    /** Who is next through each doorway, and when someone was last seen waiting for it. */
    const claims = new Map<number, { id: number; until: number }>(), waited = new Map<number, number>();
    const forget = (id: number) => { seenAt.delete(id); sinceSeen.delete(id); chasing.delete(id); posts.delete(id); restUntil.delete(id); yields.delete(id); };
    let clock = 0;
    /** Who holds a firing lane: since when, how much longer without a shot, and how long it has been blocked. */
    const lanes = new Map<number, { since: number; lease: number; lost: number; after: number }>();
    let handedAt = -Infinity;
    const observed = new Map<number, boolean>();
    /** Rooms from the player, as of `reachAt`. */
    let roomsFrom: ((to: Vec3) => number) | null = null, reachAt = -Infinity;
    const nextPoint = (a: EncounterAgent, goal: Vec3, dt: number) => {
        let route = routes.get(a.id);
        if (!route || distance(route.goal, goal) > .6 || route.age > .65) {
            route = { goal: [...goal] as Vec3, path: (a.nav ?? nav).route(a.pos, goal), age: 0, corner: -1, clear: 0 };
            routes.set(a.id, route);
        }
        route.age += dt;
        const next = (a.nav ?? nav).follow(a.pos, route.path);
        if (!a.spots || !next) return next;
        // Beside a wall's edge the furthest corner in reach comes and goes every frame: back at once, on only when sure.
        const at = route.path.indexOf(next), held = route.path[route.corner];
        route.clear = at > route.corner ? route.clear + dt : 0;
        if (held && at > route.corner && route.clear < COMMIT.corner && distance(a.pos, held) > .15 && nav.canTravel(a.pos, held)) return held;
        route.corner = at;
        route.clear = 0;
        return next;
    };
    return {
        shot(id: number) { lastShot.set(id, clock); const lane = lanes.get(id);
            // Keep the lane through the 0.35 s recovery/re-aim gap.
            // Each follow-up refreshes it; the final shot expires naturally.
            if (lane) lane.lease = lane.after;
        },
        /** He knows the player is at `at` (a monster that teleported in: Doom's arrive awake). His old route is dropped. */
        tell(id: number, at: Vec3) { memory.set(id, { at: [...at] as Vec3, age: 0, search: 0 }); routes.delete(id); },
        clear() { memory.clear(); seenAt.clear(); sinceSeen.clear(); chasing.clear(); claims.clear(); waited.clear(); posts.clear(); restUntil.clear(); yields.clear(); routes.clear(); lastShot.clear(); lanes.clear(); handedAt = -Infinity; roomsFrom = null; },
        debug: () => ({ shooters: [...lanes.keys()], orders: [...lastOrders].map(([id, o]) => ({ id, mode: o.mode, visible: o.visible, fireAllowed: o.fireAllowed, halt: o.halt, goal: o.goal ?? null, moveTarget: o.moveTarget })), memories: [...memory].map(([id, m]) => ({ id, at: m.at, age: m.age })) }),
        /** On sector levels the target keeps the player's real feet height (`player.y`); room levels
         *  target y 0 as before. */
        update(agents: readonly EncounterAgent[], player: BrainPlayer | null, gunshot: boolean, dt: number): Map<number, EncounterOrder> {
            clock += dt;
            observed.clear();
            const ids = new Set(agents.map(a => a.id));
            for (const id of [...seenAt.keys(), ...posts.keys(), ...restUntil.keys(), ...yields.keys()])
                if (!ids.has(id)) forget(id);
            for (const id of memory.keys())
                if (!ids.has(id)) {
                    memory.delete(id);
                    routes.delete(id);
                    lastShot.delete(id);
                }
            const target: Vec3 | null = player ? [player.x, sectorBlocked ? player.y ?? 0 : 0, player.z] : null;
            const near = (a: EncounterAgent): boolean => {
                if (!reach || !target) return true;
                if (!roomsFrom || clock - reachAt > WAKE.reachEvery) { roomsFrom = reach(target); reachAt = clock; }
                return roomsFrom(a.pos) <= WAKE.rooms;
            };
            if (gunshot) roomsFrom = null;
            for (const a of agents) {
                if (a.disabled) {
                    memory.delete(a.id);
                    continue;
                }
                const prior = memory.get(a.id);
                const dx = target ? target[0] - a.pos[0] : 0, dz = target ? target[2] - a.pos[2] : 0;
                const bearing = Math.atan2(dx, dz), angle = Math.atan2(Math.sin(bearing - a.yaw), Math.cos(bearing - a.yaw));
                const visible = !!target && distance(a.pos, target) < WAKE.sight && (!!prior || Math.abs(angle) < Math.PI * .39 || distance(a.pos, target) < WAKE.close)
                    && sees(a.pos, target);
                observed.set(a.id, visible);
                if (visible) seenAt.set(a.id, clock);
                if (visible || (target && (a.hurt || (gunshot && distance(a.pos, target) < WAKE.noise && (a.hearsThroughWalls || near(a))))))
                    memory.set(a.id, { at: [...target!] as Vec3, age: 0, search: 0 });
                else if (prior) {
                    prior.age += dt;
                    if (prior.age > 8)
                        memory.delete(a.id);
                }
            }
            // One hop from direct observations only; relays cannot refresh one
            // another forever or broadcast the player into unopened rooms.
            for (const a of agents)
                if (!a.disabled && !observed.get(a.id)) {
                    const ally = agents.find(b => observed.get(b.id) && b.room === a.room && distance(a.pos, b.pos) < 6);
                    if (ally && target && near(a))
                        memory.set(a.id, { at: [...target] as Vec3, age: 0, search: 0 });
                }
            const candidates = agents.filter(a => a.soldier && a.ranged !== false && !a.disabled && observed.get(a.id) && target
                && distance(a.pos, target) <= (a.spots ? LANES.range : a.fireRange ?? LANES.otherRange) && clearFireLane(a, target, agents));
            // A comrade crossing the lane, or a corner, does not cost a soldier his turn at once.
            for (const [id, lane] of lanes) {
                const holder = agents.find(a => a.id === id);
                lane.lease -= dt;
                lane.lost = candidates.some(a => a.id === id) ? 0 : lane.lost + dt;
                if (lane.lease <= 0 || !holder || (lane.lost > 0 && (!holder.spots || holder.disabled || lane.lost > COMMIT.lane)))
                    lanes.delete(id);
            }
            // Longest since his last shot goes first.
            candidates.sort((a, b) => (lastShot.get(a.id) ?? -100) - (lastShot.get(b.id) ?? -100) || a.id - b.id);
            for (const a of candidates) {
                if (lanes.size >= LANES.most) break;
                if (lanes.has(a.id) || (!shares(a) && clock - handedAt < LANES.apart) || (shares(a) && agents.some(b => shares(b) && lanes.has(b.id)))) continue;
                if (!shares(a)) handedAt = clock;
                lanes.set(a.id, { since: clock, lease: a.spots ? LANES.lease : a.fireRange ? LANES.announcedLease : LANES.otherLease, lost: 0, after: a.spots || a.fireRange ? LANES.after : LANES.otherAfter });
                lastShot.set(a.id, clock); // stalled leases rotate too
            }
            const orders = new Map<number, EncounterOrder>();
            for (const a of agents) {
                const known = memory.get(a.id), sighted = observed.get(a.id) ?? false;
                const visible = sighted || (!!a.spots && !!target && !!known && clock - (seenAt.get(a.id) ?? -Infinity) < COMMIT.sight);
                let goal: Vec3 | null = null, halt = false, mode: EncounterOrder['mode'] = 'idle';
                const lane = lanes.get(a.id);
                let fireAllowed = !!lane && sighted && !!target && clearFireLane(a, target, agents);
                if (a.disabled) {
                    orders.set(a.id, { mode: 'idle', player: null, visible: false, fireAllowed: false, moveTarget: null, halt: true });
                    continue;
                }
                if (visible && target) {
                    mode = 'combat';
                    if (!sinceSeen.has(a.id)) sinceSeen.set(a.id, clock);
                    // Someone is waiting for the doorway he stands in: out into the room first.
                    const door = a.spots ? passageAt(a.pos) : -1;
                    const inWay = door >= 0 && clock - (waited.get(door) ?? -Infinity) < DOOR.waiting && clock - (lastShot.get(a.id) ?? -Infinity) > DOOR.burst;
                    if (a.spots && fireAllowed && !inWay && clock - lane!.since >= COMMIT.stop) { posts.delete(a.id); restUntil.set(a.id, clock + COMMIT.rest); }
                    if (a.soldier && a.ranged !== false && (!fireAllowed || inWay || posts.has(a.id))) {
                        const ways = a.nav ?? nav, spots = a.spots ?? (shares(a) ? FIRING_SPOTS : FAR_SPOTS), hand = spots.wide && a.id % 2 === 0 ? -1 : 1;
                        const post = posts.get(a.id), taken = (p: Vec3) => agents.some(b => b.id !== a.id && !b.disabled && distance(p, b.pos) < .9);
                        if (post && (distance(a.pos, post.goal) < .4 || clock - post.since > COMMIT.post
                            || (clock - post.since > COMMIT.least && (!ways.canStand(post.goal) || taken(post.goal))))) {
                            posts.delete(a.id);
                            restUntil.set(a.id, clock + COMMIT.rest);
                        }
                        const settled = posts.has(a.id) || (door < 0 && clock < (restUntil.get(a.id) ?? 0));
                        const blocked = !clearFireLane(a, target, agents), crowded = agents.some(b => b.id !== a.id && !b.disabled && distance(a.pos, b.pos) < 1.05);
                        if (settled)
                            goal = posts.get(a.id)?.goal ?? null;
                        else if (blocked || crowded || door >= 0 || distance(a.pos, target) > spots.stay) {
                            const bearing = Math.atan2(a.pos[0] - target[0], a.pos[2] - target[2]);
                            const choices = spots.angles.map(offset => [target[0] + Math.sin(bearing + offset * hand) * spots.range, 0, target[2] + Math.cos(bearing + offset * hand) * spots.range] as Vec3)
                                // Sector levels: a firing spot stands on the floor under it (NaN off the map; canStand rejects it).
                                .map(p => sectorBlocked ? [p[0], ways.floorAt(p), p[2]] as Vec3 : p)
                                .filter(p => ways.canStand(p) && (!a.spots || (passageAt(p) < 0 && wayClear(a, nav.follow(a.pos, nav.route(a.pos, p)) ?? p, agents))) && agents.every(b => b.id === a.id || b.disabled || distance(p, b.pos) > 1.05)
                                && clearFireLane({ ...a, pos: p }, target, agents) && sees(p, target));
                            if (!spots.wide)
                                choices.sort((p, q) => distance(a.pos, p) - distance(a.pos, q));
                            goal = choices[0] ?? null;
                            if (inWay && goal) fireAllowed = false;
                            if (a.spots && goal) posts.set(a.id, { goal, since: clock });
                        }
                    }
                    // Between posts he stands: a move of his own would only be cut off by the next order.
                    if (a.spots && a.soldier && a.ranged !== false && !fireAllowed && !goal && clock < (restUntil.get(a.id) ?? 0)) halt = true;
                    // Just come into view, he keeps on until he is clear of the corner: stopping on the edge of it he
                    // would lose them again the next moment.
                    if (a.spots && !goal && !fireAllowed && chasing.has(a.id) && clock - sinceSeen.get(a.id)! < COMMIT.clear && distance(a.pos, target) > a.spots.range)
                        { goal = chasing.get(a.id)!; halt = false; }
                }
                else if (known) {
                    posts.delete(a.id);
                    sinceSeen.delete(a.id);
                    chasing.set(a.id, known.at);
                    goal = known.at;
                    mode = 'pursue';
                    if (distance(a.pos, known.at) < .5) {
                        known.search += dt;
                        goal = null;
                        halt = true;
                        mode = 'search';
                        if (known.search > 2) {
                            memory.delete(a.id);
                        }
                    }
                }
                else if (distance(a.pos, a.home) > .6) {
                    goal = a.home;
                    mode = 'return';
                }
                let moveTarget = goal ? nextPoint(a, goal, dt) : null;
                if (goal && !moveTarget)
                    halt = true;
                orders.set(a.id, { mode, player: visible ? player : null, visible, fireAllowed, moveTarget, halt, goal });
            }
            // Doorways: whoever is in one, or was first to set off for it, goes; the rest hold back out of his way.
            for (const a of agents) {
                const order = orders.get(a.id)!, to = order.moveTarget;
                if (!a.spots || a.disabled || !to || passageAt(a.pos) >= 0) continue;
                const far = distance(a.pos, to);
                let door = -1;
                for (let d = DOOR.sample; d <= Math.min(far, DOOR.hold) && door < 0; d += DOOR.sample)
                    door = passageAt([a.pos[0] + (to[0] - a.pos[0]) * d / far, 0, a.pos[2] + (to[2] - a.pos[2]) * d / far]);
                if (door < 0) continue;
                const claim = claims.get(door);
                if (agents.some(b => b.id !== a.id && b.spots && !b.disabled && passageAt(b.pos) === door)
                    || (claim && claim.id !== a.id && clock < claim.until && agents.some(b => b.id === claim.id && !b.disabled))) {
                    waited.set(door, clock);
                    yields.set(a.id, { until: clock + COMMIT.yield, aside: null });
                } else if (!claim || claim.id !== a.id || clock >= claim.until)
                    claims.set(door, { id: a.id, until: clock + DOOR.claim });
            }
            // Resolve traffic after all desired directions are known. Opposing
            // traffic gives the lower ID right of way; the other steps aside.
            const desired = new Map([...orders].map(([id, order]) => [id, order.moveTarget]));
            for (const a of agents) {
                const order = orders.get(a.id)!;
                const making = yields.get(a.id);
                if (making && clock < making.until && order.mode !== 'idle') {
                    if (making.aside && distance(a.pos, making.aside) <= .1) making.aside = null;   // there: stay put
                    order.moveTarget = making.aside;
                    order.halt = !order.moveTarget;
                    order.mode = 'yield';
                    order.fireAllowed = false;
                    continue;
                }
                if (!order.moveTarget)
                    continue;
                const target = order.moveTarget;
                const ahead = agents.find(b => b.id !== a.id && !b.disabled && distance(a.pos, b.pos) < .95
                    && distance(b.pos, target) < distance(a.pos, target) - .15);
                if (!ahead) {
                    // Standing, he looks further before he sets off, or he would stop again after a pace or two.
                    if (a.spots && !moving.has(a.id) && !wayClear(a, target, agents)) {
                        yields.set(a.id, { until: clock + COMMIT.yield, aside: null });
                        order.moveTarget = null; order.halt = true; order.mode = 'yield'; order.fireAllowed = false;
                    }
                    continue;
                }
                const other = desired.get(ahead.id);
                const opposing = other &&
                    (target[0] - a.pos[0]) * (other[0] - ahead.pos[0]) +
                        (target[2] - a.pos[2]) * (other[2] - ahead.pos[2]) < 0;
                if (opposing && a.id < ahead.id)
                    continue;
                let aside: Vec3 | null = null;
                if (opposing) {
                    const dx = target[0] - a.pos[0], dz = target[2] - a.pos[2], len = Math.hypot(dx, dz);
                    aside = [.55, .4, .25].flatMap(width => [1, -1].map(sign => [a.pos[0] + sign * dz / len * width, sectorBlocked ? a.pos[1] : 0, a.pos[2] - sign * dx / len * width] as Vec3))
                        .find(p => nav.canTravel(a.pos, p) && agents.every(b => b.id === a.id || b.disabled || distance(p, b.pos) > .65)) ?? null;
                }
                if (a.spots) yields.set(a.id, { until: clock + COMMIT.yield, aside });
                order.moveTarget = aside;
                order.halt = !aside;
                order.mode = 'yield';
                order.fireAllowed = false;
            }
            moving.clear();
            for (const [id, order] of orders) if (order.moveTarget) moving.add(id);
            lastOrders = orders;
            return orders;
        },
    };
}
