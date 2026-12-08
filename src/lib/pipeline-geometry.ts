// The isometric geometry of the hero drawing (TASK-018), shared by src/components/marketing/PipelineDiagram.astro (the page) and src/lib/og-image.ts (the preview images, ADR 0014).
// It holds numbers and point strings only: no paint, no markup. Erasable TypeScript only and relative imports spelled with `.ts`, so Vite and Node type stripping load it.

export const GATES = ['PLAN', 'TEST', 'REVIEW', 'SECURITY', 'VERIFY'];

// Isometric plane of the 850 by 600 viewBox. s runs along the belt (52 right and 30 up per step), c across it (52 right and 30 down per step), z is height.
export const VIEW = { width: 850, height: 600 };
export const ORIGIN = { x: 75, y: 520 }; // screen position of the belt entry, where a slab starts (s = 0, c = 0)
export const STEP = { x: 52, y: 30 };
export const at = (s: number, c: number, z = 0): [number, number] => [
  Math.round((ORIGIN.x + STEP.x * (s + c)) * 10) / 10,
  Math.round((ORIGIN.y - STEP.y * s + STEP.y * c - z) * 10) / 10,
];
export const pts = (list: Array<[number, number]>) => list.map(([x, y]) => `${x},${y}`).join(' ');

export interface Box { left: string; right: string; top: string }
/** The three faces a viewer sees of a box spanning s0..s1, c0..c1, z0..z1: the face towards the entry (left), the face towards the front of the belt (right) and the top. */
export const box = (s0: number, s1: number, c0: number, c1: number, z0: number, z1: number): Box => ({
  left: pts([at(s0, c0, z0), at(s0, c1, z0), at(s0, c1, z1), at(s0, c0, z1)]),
  right: pts([at(s0, c1, z0), at(s1, c1, z0), at(s1, c1, z1), at(s0, c1, z1)]),
  top: pts([at(s0, c0, z1), at(s1, c0, z1), at(s1, c1, z1), at(s0, c1, z1)]),
});

// Belt: 0.8 steps either side of its centre line, 12 units thick, from just before the entry to just past the exit.
export const BELT = { s0: -0.45, s1: 13.9, half: 0.8, thick: 12 };
export const belt = box(BELT.s0, BELT.s1, -BELT.half, BELT.half, -BELT.thick, 0);
export const beltDash = pts([at(BELT.s0 + 0.35, 0), at(BELT.s1 - 0.35, 0)]);

// Gates: two pillars beside the belt and a lintel over it. Gate k stands at s = GATE_FIRST + k * GATE_GAP.
export const GATE_FIRST = 2.2;
export const GATE_GAP = 2.15;
export const GATE = { half: 0.14, inner: 0.85, outer: 1.1, pillar: 80, lintel: 14 };
export const gates = GATES.map((name, k) => {
  const s = GATE_FIRST + k * GATE_GAP;
  const [cx] = at(s, 0);
  const s0 = s - GATE.half;
  const s1 = s + GATE.half;
  const roof = GATE.pillar + GATE.lintel;
  const [bx, by] = at(s1, -GATE.outer, roof); // the highest corner of the gate; the label stays above it
  const leaderX = Math.round((cx - 20) * 10) / 10;
  // y of the lintel's upper edge at the leader x: from the highest corner (s1, -outer) to the nearest right corner (s1, +outer)
  const [ex, ey] = at(s1, GATE.outer, roof);
  const edgeAtLeader = by + ((leaderX - bx) / (ex - bx)) * (ey - by);
  return {
    name,
    n: `0${k + 1}`,
    back: box(s0, s1, -GATE.outer, -GATE.inner, 0, GATE.pillar),
    front: box(s0, s1, GATE.inner, GATE.outer, 0, GATE.pillar),
    lintel: box(s0, s1, -GATE.outer, GATE.outer, GATE.pillar, roof),
    labelX: Math.round((cx + 32) * 10) / 10,
    labelY: Math.round((by - 16) * 10) / 10,
    leaderX,
    leaderTop: Math.round(edgeAtLeader * 10) / 10,
    leaderBottom: Math.round((by - 10) * 10) / 10,
  };
});

// Slabs: 0.9 by 0.9 steps, 16 units thick, drawn at the belt entry; the CSS moves them (pipeline.css: --step is the distance along the belt).
export const SLAB = { half: 0.45, thick: 16 };
export const slab = box(-SLAB.half, SLAB.half, -SLAB.half, SLAB.half, 0, SLAB.thick);
const [topX, topY] = at(0, 0, SLAB.thick); // the centre of a slab's top face
const mark = (dx: number, dy: number): [number, number] => [Math.round((topX + dx) * 10) / 10, Math.round((topY + dy) * 10) / 10];
// The cross runs along the two belt axes, so it reads as an x on the slab top; the check mark is drawn on screen.
export const CROSS = 0.4;
export const crossAlong = pts([at(-CROSS, 0, SLAB.thick), at(CROSS, 0, SLAB.thick)]);
export const crossAcross = pts([at(0, -CROSS, SLAB.thick), at(0, CROSS, SLAB.thick)]);
export const check = pts([mark(-17, -1), mark(-5, 9), mark(17, -12)]);

// Fixed labels: TASK above the entry and CODE_DONE above the exit, both on a leader line. BLOCKED belongs to the blocked slab and sits under it, off the belt.
export const [taskX, taskY] = at(0, 0, 0);
export const exitStep = GATE_FIRST + 4 * GATE_GAP + 2.4; // the finished slab stops this far along the belt, right of the last gate
export const [exitX, exitTop] = at(exitStep + SLAB.half, -SLAB.half, SLAB.thick); // the highest corner of the finished slab
export const [blockX, blockY] = at(0, BELT.half, -BELT.thick);

/** Where a slab is drawn in the still frame of pipeline.css: the entry position moved `step` steps along the belt (52 right and 30 up per step). */
export const SLAB_STILL = { finished: { step: 13.2 }, blocked: { step: 6 } };
