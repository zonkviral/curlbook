// Pure math for the page fold: no DOM, no WebGL.
// Units: page width = 1, the spine is at x = 0, y grows downward.

export type Point = [number, number]

export type Fold = {
	/** Unit vector from the dragged corner back to its resting place */
	direction: Point
	/** A point on the line where the paper starts to bend */
	origin: Point
	/** Radius of the round roll */
	radius: number
	/** Part of the half turn left for the soft bow after the roll */
	bow: number
	/** Lets the shader place the shadow under the folded flap */
	flapEnd: number
	/** 0..1, fades shadows in at the start and out at the end */
	strength: number
}

export const FLAT: Fold = {
	direction: [1, 0],
	origin: [9, 0],
	radius: 0,
	bow: 0.02,
	flapEnd: 0,
	strength: 0,
}

/**
 * Where a point lands after bending: a tight roll, then a wide soft bow.
 * The paper never stretches. The vertex shader draws the same curve.
 */
function paperProfile(length: number, radius: number, bow: number): number {
	const rollAngle = Math.PI - bow
	const rollLength = radius * rollAngle
	if (length < rollLength) return radius * Math.sin(length / radius)

	const angle = rollAngle + Math.min(length - rollLength, 1) * bow
	return (
		radius * Math.sin(rollAngle) +
		(Math.sin(angle) - Math.sin(rollAngle)) / bow -
		Math.max(length - rollLength - 1, 0)
	)
}

/**
 * Where the corner may really go. The spine holds the paper, so the fold can
 * only lean a little, and less as the pointer gets close to the resting corner.
 */
export function constrainCorner(corner: Point, pointer: Point): Point {
	const cornerY = corner[1]
	const x = Math.max(-1, Math.min(1, pointer[0]))
	const pulled = 1 - x
	const dy = pointer[1] - cornerY
	const awayFromPage = dy * (cornerY ? 1 : -1) > 0
	const maxLean = awayFromPage ? 0.55 + 0.07 * Math.max(0, 1 - pulled / 0.8) : 0.62
	// tanh eases into the limit, so a small pointer move never swings the fold
	const lean = maxLean * Math.tanh(dy / (pulled + 0.28))
	return [x, cornerY + 0.5 * pulled * (2 - pulled) * Math.tan(lean)]
}

/** Finds the fold that puts the corner under the pointer and keeps the spine flat. */
export function solveFold(corner: Point, pointer: Point, pageHeight: number, curl: number): Fold {
	const [cx, cy] = corner
	const [px, py] = constrainCorner(corner, pointer)
	const pull = Math.hypot(cx - px, cy - py)
	const direction: Point = pull > 1e-4 ? [(cx - px) / pull, (cy - py) / pull] : [1, 0]

	const midTurn = Math.sin((Math.PI * Math.min(pull, 2)) / 2)
	const wantedRadius = 0.03 + 0.3 * curl * (0.6 + 0.4 * midTurn) * Math.min(1, 0.4 + pull)
	const wantedBow = 1.2 * curl * midTurn

	// Distance from the corner to the spine, measured along the fold direction
	const room = Math.min(
		...[0, pageHeight].map((y) => cx * direction[0] + (cy - y) * direction[1]),
	)

	// Binary search: how far from the corner must the bend start?
	const solve = (r: number, b: number) => {
		const radius = Math.max(1e-4, r)
		const bow = Math.max(0.02, b)
		let low = 0
		let high = 4
		for (let i = 0; i < 24; i++) {
			const mid = (low + high) / 2
			if (mid - paperProfile(mid, radius, bow) < pull) low = mid
			else high = mid
		}
		return { radius, bow, start: high }
	}

	// The spine may give by a pixel or two, so the roll survives a steep drag
	const tooBig = (s: ReturnType<typeof solve>) =>
		s.start > room && s.start - room - paperProfile(s.start - room, s.radius, s.bow) > 0.004

	let solved = solve(wantedRadius, wantedBow)
	if (tooBig(solved)) {
		// Not enough room: give up the soft bow first and the round roll last
		const shrinkRoll = tooBig(solve(wantedRadius, 0))
		const relaxed = (k: number) =>
			shrinkRoll ? solve(wantedRadius * k, 0) : solve(wantedRadius, wantedBow * k)
		let low = 0
		let high = 1
		for (let i = 0; i < 16; i++) {
			const mid = (low + high) / 2
			if (tooBig(relaxed(mid))) high = mid
			else low = mid
		}
		solved = relaxed(low)
	}

	return {
		direction,
		origin: [cx - direction[0] * solved.start, cy - direction[1] * solved.start],
		radius: solved.radius,
		bow: solved.bow,
		flapEnd: 2 * solved.start - pull,
		strength: Math.max(0, Math.min(1, pull / 0.15, (2 - pull) / 0.15)),
	}
}
