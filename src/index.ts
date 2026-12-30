// CurlBook: the public API. It owns the reading position and the page being turned.
import { FLAT, type Point, solveFold } from "./geometry.js"
import { type Gestures, listen } from "./input.js"
import { PageCache, type PageSource } from "./pages.js"
import { type Camera, Renderer, type Scene, type Side } from "./renderer.js"

export type { PageSource }

export type Layout = "single" | "double"

export type CurlBookOptions = {
	pages: PageSource[]
	startPage?: number
	/** 0..1, how bendy the paper is */
	curl?: number
	/** 0..1 */
	shadow?: number
	/** 1 = normal */
	speed?: number
	/** 0..1, size of the corner peel on mouse hover. 0 turns it off */
	hoverFold?: number
	/** Right to left, like Japanese manga */
	rtl?: boolean
	/** "auto": one page in portrait, two in landscape */
	layout?: Layout | "auto"
	/** height / width. Detected from the first loaded page if omitted */
	pageRatio?: number
	/** Turn pages with the arrow keys */
	keyboard?: boolean
}

export type CurlBookEvents = {
	/** Index of the first visible page */
	flip: number
	/** Tap in the middle third: use it to show your reader menu */
	tap: undefined
	error: Error
}

type Turn = {
	side: Side
	/** 1 forward, -1 back */
	delta: Side
	/** Single page "previous": the leaf rolls back in from the spine */
	reverse: boolean
	corner: Point
	pointer: Point
	target: Point
	velocity: Point
	offset: Point
	mode: "drag" | "hover" | "spring" | "tween"
	commit: boolean
	progress: number
	time?: number
}

type Drag = { from: Point; startX: number; startY: number; gain: number }

const DEFAULTS = {
	startPage: 0,
	curl: 0.7,
	shadow: 0.65,
	speed: 1,
	hoverFold: 0.6,
	rtl: false,
	layout: "auto" as Layout | "auto",
	keyboard: true,
}

/** Drops undefined values, so they never overwrite a default */
function defined<T extends object>(value: T): T {
	return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

export class CurlBook {
	private options: typeof DEFAULTS & CurlBookOptions
	private readonly canvas = document.createElement("canvas")
	private renderer: Renderer
	private cache!: PageCache
	private readonly listeners = new AbortController()
	private readonly observer: ResizeObserver
	private readonly handlers: {
		[K in keyof CurlBookEvents]?: Set<(value: CurlBookEvents[K]) => void>
	} = {}

	private first = 0
	/** Remembers the real page while a two-page layout rounds it down */
	private anchor = 0
	private currentLayout: Layout = "double"
	private pageHeight: number
	private ratioKnown: boolean
	private pixelsPerPage = 1
	private camera: Camera = { scaleX: 1, scaleY: 1, centerX: 0 }
	private turn: Turn | null = null
	private drag: Drag | null = null
	private frame = 0

	constructor(container: HTMLElement, options: CurlBookOptions) {
		this.options = { ...DEFAULTS, ...defined(options) }
		this.pageHeight = options.pageRatio ?? 1.4
		this.ratioKnown = options.pageRatio !== undefined

		const { canvas } = this
		canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none"
		canvas.setAttribute("aria-label", "Book. Tap, swipe or use the arrow keys to turn pages.")
		this.renderer = new Renderer(canvas) // throws before touching the page
		container.append(canvas)

		this.anchor = this.clampPage(this.options.startPage)
		this.first = this.anchor
		this.createCache()
		listen(canvas, this.gestures, this.options.keyboard, this.listeners.signal)

		const { signal } = this.listeners
		canvas.addEventListener("webglcontextlost", (event) => event.preventDefault(), { signal })
		canvas.addEventListener(
			"webglcontextrestored",
			() => {
				this.renderer = new Renderer(canvas)
				this.cache.clear()
				this.createCache()
				this.refresh()
			},
			{ signal },
		)

		this.observer = new ResizeObserver(() => this.refresh())
		this.observer.observe(canvas)
		this.refresh()
	}

	get page() {
		return this.first
	}

	get layout() {
		return this.currentLayout
	}

	get pageCount() {
		return this.options.pages.length
	}

	next() {
		this.flip(1)
	}

	prev() {
		this.flip(-1)
	}

	/** Jump without animation */
	goTo(page: number) {
		this.turn = this.drag = null
		this.moveTo(page)
		this.draw()
	}

	/** Change chapter. Frees the old pages */
	setPages(pages: PageSource[], startPage = 0) {
		this.turn = this.drag = null
		this.options.pages = pages
		this.ratioKnown = this.options.pageRatio !== undefined
		this.cache.clear()
		this.createCache()
		this.anchor = this.clampPage(startPage)
		this.refresh()
	}

	setOptions(changes: Partial<Omit<CurlBookOptions, "pages" | "startPage" | "keyboard">>) {
		const next = defined(changes)
		const relayout = (["rtl", "layout", "pageRatio"] as const).some(
			(key) => next[key] !== undefined && next[key] !== this.options[key],
		)
		Object.assign(this.options, next)
		if (next.pageRatio) this.pageHeight = next.pageRatio
		if (relayout) {
			this.turn = this.drag = null
			this.refresh()
		} else this.kick()
	}

	/** Returns a function that removes the handler */
	on<K extends keyof CurlBookEvents>(name: K, handler: (value: CurlBookEvents[K]) => void) {
		if (!this.handlers[name]) this.handlers[name] = new Set() as never
		const set = this.handlers[name] as unknown as Set<typeof handler>
		set.add(handler)
		return () => {
			set.delete(handler)
		}
	}

	destroy() {
		cancelAnimationFrame(this.frame)
		this.observer.disconnect()
		this.listeners.abort()
		this.cache.clear()
		this.renderer.destroy()
		this.canvas.remove()
	}

	// ---- position ----

	private get single() {
		return this.currentLayout === "single"
	}

	private get step() {
		return this.single ? 1 : 2
	}

	/** The side a single page is shown on. The spine is on its other edge */
	private get singleSide(): Side {
		return this.options.rtl ? -1 : 1
	}

	/** Converts between a physical side and a reading direction, both ways */
	private mirrorForRtl(value: number): Side {
		return value > 0 !== this.options.rtl ? 1 : -1
	}

	private clampPage(page: number) {
		return Math.max(0, Math.min(page, this.pageCount - 1))
	}

	private align(page: number) {
		const clamped = this.clampPage(page)
		return clamped - (clamped % this.step)
	}

	private canGo(delta: number) {
		const page = this.first + delta * this.step
		return page >= 0 && page < this.pageCount
	}

	private moveTo(page: number) {
		const before = this.first
		this.first = this.anchor = this.align(page)
		this.keepNearbyPages()
		if (this.first !== before) this.emit("flip", this.first)
	}

	private keepNearbyPages() {
		if (this.single) this.cache.keep(this.first - 1, this.first + 2)
		else this.cache.keep(this.first - 2, this.first + 5)
	}

	private createCache() {
		this.cache = new PageCache(
			this.renderer,
			this.options.pages,
			(width, height) => {
				if (!this.ratioKnown) {
					this.ratioKnown = true
					this.pageHeight = height / width
					this.refresh()
				} else this.kick()
			},
			(error) => this.emit("error", error),
		)
	}

	private emit<K extends keyof CurlBookEvents>(name: K, value: CurlBookEvents[K]) {
		const set = this.handlers[name] as Set<(v: CurlBookEvents[K]) => void> | undefined
		for (const handler of set ?? []) handler(value)
	}

	// ---- layout and drawing ----

	private refresh() {
		const { clientWidth: width, clientHeight: height } = this.canvas
		if (!width || !height) return
		const auto: Layout = width > height ? "double" : "single"
		const layout = this.options.layout === "auto" ? auto : this.options.layout
		if (layout !== this.currentLayout) this.turn = this.drag = null
		this.currentLayout = layout
		this.first = this.align(this.anchor)
		this.keepNearbyPages()

		const dpr = Math.min(window.devicePixelRatio, 2) // more costs battery, not sharpness
		this.renderer.resize(width * dpr, height * dpr)
		const bookWidth = this.single ? 1.04 : 2.06
		this.pixelsPerPage = Math.min(width / bookWidth, height / (this.pageHeight * 1.08))
		this.camera = {
			scaleX: (2 * this.pixelsPerPage) / width,
			scaleY: (2 * this.pixelsPerPage) / height,
			centerX: this.single ? this.singleSide * 0.5 : 0,
		}
		this.draw()
	}

	private pageAt(spread: number, side: number) {
		return this.cache.get(spread * 2 + (side > 0 !== this.options.rtl ? 1 : 0))
	}

	private draw() {
		const { turn, first, pageHeight } = this
		const fold = turn
			? solveFold(turn.corner, turn.pointer, pageHeight, this.options.curl)
			: FLAT
		const side: Side = turn?.side ?? (this.single ? this.singleSide : 1)
		const scene: Scene = {
			side,
			fold,
			pageHeight,
			shadow: this.options.shadow * fold.strength,
			flat: [],
		}

		if (this.single) {
			const under = !turn || turn.reverse ? first : first + 1
			scene.flat.push({ texture: this.cache.get(under), mirror: 1 })
			if (turn) {
				const leaf = turn.reverse ? first - 1 : first
				scene.turning = { front: this.cache.get(leaf), back: null }
			}
		} else {
			const spread = first / 2
			const next = spread + (turn?.delta ?? 0)
			scene.flat.push(
				{ texture: this.pageAt(next, side), mirror: 1 },
				{ texture: this.pageAt(spread, -side), mirror: -1 },
			)
			if (turn) {
				scene.turning = { front: this.pageAt(spread, side), back: this.pageAt(next, -side) }
			}
		}
		this.renderer.draw(scene, this.camera)
	}

	// ---- turning ----

	/** x of the leaf before it moves: 1 lies flat, -1 is fully turned */
	private restX(turn: Turn) {
		return turn.reverse ? -1 : 1
	}

	private createTurn(delta: Side, cornerY: number, mode: Turn["mode"]): Turn {
		const reverse = this.single && delta < 0
		const x = reverse ? -1 : 1
		return {
			side: this.single ? this.singleSide : this.mirrorForRtl(delta),
			delta,
			reverse,
			mode,
			corner: [1, cornerY],
			pointer: [x, cornerY],
			target: [x, cornerY],
			velocity: [0, 0],
			offset: [0, 0],
			commit: false,
			progress: 0,
		}
	}

	private flip(delta: Side, cornerY = this.pageHeight, from?: Point) {
		this.settle()
		if (!this.canGo(delta)) return
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			this.moveTo(this.first + delta * this.step)
			return this.draw()
		}
		const turn = this.createTurn(delta, cornerY, "tween")
		turn.commit = true
		if (from) {
			turn.offset = [from[0] - turn.pointer[0], from[1] - cornerY]
			turn.pointer = from
		}
		this.turn = turn
		this.kick()
	}

	/** Finish the current turn right now */
	private settle() {
		const turn = this.turn
		this.turn = this.drag = null
		if (turn?.commit) this.moveTo(this.first + turn.delta * this.step)
		this.kick()
	}

	private kick() {
		this.frame ||= requestAnimationFrame(this.tick)
	}

	private tick = (now: number) => {
		this.frame = 0
		const turn = this.turn
		if (!turn) return this.draw()
		const seconds = Math.min(0.033, (now - (turn.time ?? now)) / 1000)
		turn.time = now
		let done: boolean

		if (turn.mode === "tween") {
			turn.progress = Math.min(1, turn.progress + (seconds * this.options.speed) / 0.65)
			const eased = 0.5 - 0.5 * Math.cos(Math.PI * turn.progress)
			const cornerY = turn.corner[1]
			const arc = (cornerY ? -0.22 : 0.22) * Math.sin(Math.PI * eased)
			turn.pointer = [
				this.restX(turn) * (1 - 2 * eased) + turn.offset[0] * (1 - eased),
				cornerY + arc + turn.offset[1] * (1 - eased),
			]
			done = turn.progress === 1
		} else {
			// Critically damped spring, solved exactly so it never overshoots wildly
			const stiffness =
				turn.mode === "drag" ? 35 : turn.mode === "hover" ? 14 : 13 * this.options.speed
			const decay = Math.exp(-stiffness * seconds)
			for (const axis of [0, 1]) {
				const distance = turn.pointer[axis] - turn.target[axis]
				const momentum = turn.velocity[axis] + stiffness * distance
				turn.pointer[axis] = turn.target[axis] + (distance + momentum * seconds) * decay
				turn.velocity[axis] = (turn.velocity[axis] - stiffness * momentum * seconds) * decay
			}
			done =
				Math.hypot(turn.pointer[0] - turn.target[0], turn.pointer[1] - turn.target[1]) <
				0.004
		}

		const held = turn.mode === "drag" || turn.mode === "hover"
		if (done && !held) this.settle()
		this.draw()
		if (this.turn && !(held && done)) this.kick()
	}

	// ---- gestures ----

	/** Horizontal distance from the spine towards the outer edge of `side` */
	private fromSpine(point: Point, side: Side) {
		return (point[0] + this.camera.centerX) * side
	}

	private sideAt(point: Point): Side {
		if (this.single) return this.singleSide
		return point[0] < 0 ? -1 : 1
	}

	private readonly gestures: Gestures = {
		toPoint: (event) => {
			const box = this.canvas.getBoundingClientRect()
			return [
				(event.clientX - box.left - box.width / 2) / this.pixelsPerPage,
				(event.clientY - box.top - box.height / 2) / this.pixelsPerPage +
					this.pageHeight / 2,
			]
		},

		dragStart: (from, to) => {
			const side = this.sideAt(from)
			const [, y] = from
			if (y < -0.1 || y > this.pageHeight + 0.1) return false
			const peek = this.turn?.mode === "hover" && this.turn.side === side ? this.turn : null
			const startX = this.fromSpine(from, side)
			let delta = this.mirrorForRtl(side)
			// One page: the swipe direction decides between next and previous
			if (this.single) delta = peek || this.fromSpine(to, side) < startX ? 1 : -1
			if (!peek) this.settle()
			if (!this.canGo(delta)) return false

			const turn =
				peek ??
				this.createTurn(delta, y < this.pageHeight / 2 ? 0 : this.pageHeight, "drag")
			turn.mode = "drag"
			turn.velocity = [0, 0]
			this.turn = turn
			// Start from where the leaf is now, so a peeled corner does not drop flat
			this.drag = {
				from: [turn.pointer[0], turn.pointer[1]],
				startX,
				startY: y,
				gain: this.single ? 2 : 1 / Math.max(startX, 0.5),
			}
			return true
		},

		dragMove: (point) => {
			const { drag, turn } = this
			if (!drag || !turn) return
			const cornerY = turn.corner[1]
			const x = drag.from[0] + (this.fromSpine(point, turn.side) - drag.startX) * drag.gain
			const y = drag.from[1] - cornerY + point[1] - drag.startY
			turn.target = [Math.max(-1, Math.min(1, x)), cornerY + Math.max(-0.8, Math.min(0.8, y))]
			this.kick()
		},

		dragEnd: (velocity, cancelled) => {
			const turn = this.turn
			this.drag = null
			if (turn?.mode !== "drag") return
			const speed = velocity * turn.side
			// A flick wins over position
			const towards = Math.abs(speed) > 1 ? speed : turn.target[0]
			const rest = this.restX(turn)
			const end = cancelled ? rest : towards < 0 ? -1 : 1
			turn.commit = end !== rest
			turn.target = [end, turn.corner[1]]
			turn.mode = "spring"
			this.kick()
		},

		tap: (point) => {
			const middle = this.canvas.clientWidth / 6 / this.pixelsPerPage
			if (Math.abs(point[0]) < middle) return this.emit("tap", undefined)
			const delta = this.mirrorForRtl(point[0])
			const peek = this.turn?.mode === "hover" && this.turn.delta === delta ? this.turn : null
			if (peek) this.flip(delta, peek.corner[1], [peek.pointer[0], peek.pointer[1]])
			else this.flip(delta, point[1] < this.pageHeight / 2 ? 0 : this.pageHeight)
		},

		hover: (point) => {
			const turn = this.turn
			if (turn?.commit || turn?.mode === "drag") return
			const size = this.options.hoverFold
			if (point && size > 0) {
				const side = this.sideAt(point)
				const delta = this.single ? 1 : this.mirrorForRtl(side)
				const x = this.fromSpine(point, side)
				const cornerY = point[1] < this.pageHeight / 2 ? 0 : this.pageHeight
				if (
					x > 0.8 &&
					x < 1.02 &&
					Math.abs(point[1] - cornerY) < 0.2 &&
					this.canGo(delta)
				) {
					const same =
						turn && turn.side === side && turn.corner[1] === cornerY && !turn.reverse
					if (turn && (turn.mode === "hover" ? same : !same)) return
					const peel = this.createTurn(delta, cornerY, "hover")
					if (same) peel.pointer = turn.pointer
					peel.target = [1 - 0.4 * size, cornerY + (cornerY ? -0.8 : 0.8)]
					this.turn = peel
					return this.kick()
				}
			}
			if (turn?.mode !== "hover") return
			turn.mode = "spring"
			turn.target = [this.restX(turn), turn.corner[1]]
			this.kick()
		},

		arrow: (side) => this.flip(this.mirrorForRtl(side)),
	}
}
