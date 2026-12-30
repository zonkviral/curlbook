// Turns raw pointer and keyboard events into gestures.
import type { Point } from "./geometry.js"
import type { Side } from "./renderer.js"

export type Gestures = {
	/** Event position in page widths from the canvas centre, y from the page top */
	toPoint(event: PointerEvent): Point
	/** Return false to ignore this drag */
	dragStart(from: Point, to: Point): boolean
	dragMove(point: Point): void
	/** velocity is horizontal, in page widths per second */
	dragEnd(velocity: number, cancelled: boolean): void
	tap(point: Point): void
	hover(point: Point | null): void
	arrow(side: Side): void
}

const DRAG_THRESHOLD_PX = 6

export function listen(
	canvas: HTMLCanvasElement,
	gestures: Gestures,
	keyboard: boolean,
	signal: AbortSignal,
) {
	let press: {
		id: number
		point: Point
		x: number
		y: number
		dragging: boolean
		ignored: boolean
		lastX: number
		time: number
		velocity: number
	} | null = null

	canvas.addEventListener(
		"pointerdown",
		(event) => {
			if (!event.isPrimary || event.button) return
			canvas.setPointerCapture(event.pointerId)
			const point = gestures.toPoint(event)
			press = {
				id: event.pointerId,
				point,
				x: event.clientX,
				y: event.clientY,
				dragging: false,
				ignored: false,
				lastX: point[0],
				time: event.timeStamp,
				velocity: 0,
			}
		},
		{ signal },
	)

	canvas.addEventListener(
		"pointermove",
		(event) => {
			const point = gestures.toPoint(event)
			if (!press) {
				if (event.pointerType === "mouse") gestures.hover(point)
				return
			}
			if (event.pointerId !== press.id || press.ignored) return
			if (!press.dragging) {
				const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y)
				if (moved < DRAG_THRESHOLD_PX) return
				press.dragging = gestures.dragStart(press.point, point)
				press.ignored = !press.dragging
				if (press.ignored) return
			}
			const seconds = Math.max(8, event.timeStamp - press.time) / 1000
			press.velocity = 0.6 * ((point[0] - press.lastX) / seconds) + 0.4 * press.velocity
			press.lastX = point[0]
			press.time = event.timeStamp
			gestures.dragMove(point)
		},
		{ signal },
	)

	const release = (event: PointerEvent) => {
		if (!press || event.pointerId !== press.id) return
		const { dragging, ignored, velocity, time, point } = press
		press = null
		const cancelled = event.type === "pointercancel"
		// A pause before letting go means it was not a flick
		if (dragging) gestures.dragEnd(event.timeStamp - time > 100 ? 0 : velocity, cancelled)
		else if (!ignored && !cancelled) gestures.tap(point)
	}
	canvas.addEventListener("pointerup", release, { signal })
	canvas.addEventListener("pointercancel", release, { signal })
	canvas.addEventListener(
		"pointerleave",
		() => {
			if (!press) gestures.hover(null)
		},
		{ signal },
	)

	if (!keyboard) return
	window.addEventListener(
		"keydown",
		(event) => {
			const target = event.target as HTMLElement
			if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
			if (event.key === "ArrowRight") gestures.arrow(1)
			if (event.key === "ArrowLeft") gestures.arrow(-1)
		},
		{ signal },
	)
}
