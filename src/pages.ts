// Loads only the pages near the reader and frees the rest.
import type { Renderer } from "./renderer.js"

/** URLs must be same-origin or send CORS headers */
export type PageSource = string | ImageBitmap | HTMLImageElement | HTMLCanvasElement

export class PageCache {
	private textures = new Map<number, WebGLTexture>()
	private pending = new Map<number, AbortController>()

	constructor(
		private renderer: Renderer,
		private sources: PageSource[],
		private onLoad: (width: number, height: number) => void,
		private onError: (error: Error) => void,
	) {}

	get(index: number): WebGLTexture {
		return this.textures.get(index) ?? this.renderer.paper
	}

	/** Keep pages first..last in memory, and nothing else */
	keep(first: number, last: number) {
		const wanted = (i: number) => i >= first && i <= last
		for (const [index, texture] of this.textures) {
			if (wanted(index)) continue
			this.renderer.deleteTexture(texture)
			this.textures.delete(index)
		}
		for (const [index, request] of this.pending) {
			if (wanted(index)) continue
			request.abort()
			this.pending.delete(index)
		}
		for (let i = Math.max(0, first); i <= Math.min(last, this.sources.length - 1); i++) {
			if (!this.textures.has(i) && !this.pending.has(i)) void this.load(i)
		}
	}

	clear() {
		this.keep(0, -1)
	}

	private async load(index: number) {
		const request = new AbortController()
		this.pending.set(index, request)
		try {
			const source = this.sources[index]
			let image: Exclude<PageSource, string>
			if (typeof source === "string") {
				const response = await fetch(source, { signal: request.signal })
				if (!response.ok) throw new Error(`Page ${index + 1}: HTTP ${response.status}`)
				// Decodes off the main thread, so scrolling and animation stay smooth
				image = await createImageBitmap(await response.blob())
			} else {
				if (source instanceof HTMLImageElement) await source.decode()
				image = source
			}
			const { width, height } = image
			const max = this.renderer.maxTextureSize
			let upload: TexImageSource = image
			if (Math.max(width, height) > max) {
				const k = max / Math.max(width, height)
				upload = await createImageBitmap(image, {
					resizeWidth: Math.floor(width * k),
					resizeHeight: Math.floor(height * k),
				})
			}
			if (!request.signal.aborted) {
				this.textures.set(index, this.renderer.createTexture(upload))
				this.pending.delete(index)
				this.onLoad(width, height)
			}
			// Only close bitmaps we created, never the caller's
			if (upload !== source && upload instanceof ImageBitmap) upload.close()
			if (image !== source && image !== upload && image instanceof ImageBitmap) image.close()
		} catch (error) {
			// A failed page stays pending, so it is not requested again until it leaves the range
			if (!request.signal.aborted) this.onError(error as Error)
		}
	}
}
