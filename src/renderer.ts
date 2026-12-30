// The only file that talks to WebGL.
import type { Fold } from "./geometry.js"
import { FRAGMENT_SHADER, VERTEX_SHADER } from "./shaders.js"

export type Side = 1 | -1

export type Scene = {
	/** Physical side of the turning leaf: 1 right, -1 left */
	side: Side
	fold: Fold
	shadow: number
	pageHeight: number
	/** Flat pages. mirror 1 lies on `side`, -1 on the opposite side */
	flat: { texture: WebGLTexture; mirror: Side }[]
	/** back = null means blank paper */
	turning?: { front: WebGLTexture; back: WebGLTexture | null }
}

export type Camera = { scaleX: number; scaleY: number; centerX: number }

const GRID = 90
const UNIFORMS = [
	"side",
	"turning",
	"mirror",
	"pageHeight",
	"radius",
	"bow",
	"center",
	"origin",
	"direction",
	"scale",
	"shadow",
	"flapEnd",
	"blankBack",
	"frontPage",
	"backPage",
] as const

export class Renderer {
	readonly maxTextureSize: number
	/** Shown while a page is loading, and past the last page */
	readonly paper: WebGLTexture
	private readonly gl: WebGL2RenderingContext
	private readonly program: WebGLProgram
	private readonly uniforms = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
	private readonly buffers: WebGLBuffer[] = []
	private readonly indexCount: number

	constructor(private readonly canvas: HTMLCanvasElement) {
		const gl = canvas.getContext("webgl2")
		if (!gl) throw new Error("CurlBook needs WebGL2")
		this.gl = gl
		this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE)

		this.program = gl.createProgram()
		for (const [type, source] of [
			[gl.VERTEX_SHADER, VERTEX_SHADER],
			[gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
		] as const) {
			const shader = gl.createShader(type) as WebGLShader
			gl.shaderSource(shader, source)
			gl.compileShader(shader)
			gl.attachShader(this.program, shader)
			gl.deleteShader(shader)
		}
		gl.linkProgram(this.program)
		if (!gl.getProgramParameter(this.program, gl.LINK_STATUS) && !gl.isContextLost()) {
			throw new Error(`CurlBook shader error: ${gl.getProgramInfoLog(this.program)}`)
		}
		gl.useProgram(this.program)
		for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(this.program, name)
		gl.uniform1i(this.uniforms.frontPage, 0)
		gl.uniform1i(this.uniforms.backPage, 1)

		// One flat grid, reused for every page and bent in the vertex shader
		const points: number[] = []
		const triangles: number[] = []
		for (let y = 0; y <= GRID; y++) {
			for (let x = 0; x <= GRID; x++) points.push(x / GRID, y / GRID)
		}
		for (let y = 0; y < GRID; y++) {
			for (let x = 0; x < GRID; x++) {
				const n = y * (GRID + 1) + x
				triangles.push(n, n + 1, n + GRID + 1, n + 1, n + GRID + 2, n + GRID + 1)
			}
		}
		this.indexCount = triangles.length
		this.upload(gl.ARRAY_BUFFER, new Float32Array(points))
		this.upload(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(triangles))
		gl.enableVertexAttribArray(0)
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
		gl.enable(gl.DEPTH_TEST)
		gl.depthFunc(gl.LEQUAL)

		const blank = document.createElement("canvas")
		blank.width = blank.height = 2
		const context = blank.getContext("2d") as CanvasRenderingContext2D
		context.fillStyle = "#f0ebe0"
		context.fillRect(0, 0, 2, 2)
		this.paper = this.createTexture(blank)
	}

	createTexture(image: TexImageSource): WebGLTexture {
		const { gl } = this
		const texture = gl.createTexture()
		gl.bindTexture(gl.TEXTURE_2D, texture)
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
		gl.generateMipmap(gl.TEXTURE_2D)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
		return texture
	}

	deleteTexture(texture: WebGLTexture) {
		this.gl.deleteTexture(texture)
	}

	resize(width: number, height: number) {
		this.canvas.width = width
		this.canvas.height = height
	}

	draw({ side, fold, shadow, pageHeight, flat, turning }: Scene, camera: Camera) {
		const { gl, uniforms: u } = this
		gl.viewport(0, 0, this.canvas.width, this.canvas.height)
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
		gl.uniform1f(u.side, side)
		gl.uniform1f(u.pageHeight, pageHeight)
		gl.uniform1f(u.radius, fold.radius)
		gl.uniform1f(u.bow, fold.bow)
		gl.uniform1f(u.flapEnd, fold.flapEnd)
		gl.uniform2fv(u.origin, fold.origin)
		gl.uniform2fv(u.direction, fold.direction)
		gl.uniform1f(u.shadow, shadow)
		gl.uniform1f(u.center, camera.centerX)
		gl.uniform2f(u.scale, camera.scaleX, camera.scaleY)

		for (const page of flat) this.drawPage(page.texture, null, page.mirror, false)
		if (turning) this.drawPage(turning.front, turning.back, 1, true)
	}

	private drawPage(
		front: WebGLTexture,
		back: WebGLTexture | null,
		mirror: Side,
		turning: boolean,
	) {
		const { gl, uniforms: u } = this
		gl.activeTexture(gl.TEXTURE1)
		gl.bindTexture(gl.TEXTURE_2D, back ?? front)
		gl.activeTexture(gl.TEXTURE0)
		gl.bindTexture(gl.TEXTURE_2D, front)
		gl.uniform1f(u.mirror, mirror)
		gl.uniform1f(u.turning, turning ? 1 : 0)
		gl.uniform1f(u.blankBack, back ? 0 : 1)
		gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0)
	}

	private upload(target: number, data: BufferSource) {
		const buffer = this.gl.createBuffer()
		this.gl.bindBuffer(target, buffer)
		this.gl.bufferData(target, data, this.gl.STATIC_DRAW)
		this.buffers.push(buffer)
	}

	destroy() {
		for (const buffer of this.buffers) this.gl.deleteBuffer(buffer)
		this.gl.deleteTexture(this.paper)
		this.gl.deleteProgram(this.program)
		// Phones allow only a few WebGL contexts, so give this one back now
		this.gl.getExtension("WEBGL_lose_context")?.loseContext()
	}
}
