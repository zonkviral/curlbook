"use client"

import { type CSSProperties, useEffect, useRef } from "react"
import { CurlBook, type CurlBookOptions, type PageSource } from "./index.js"

export type CurlBookViewProps = CurlBookOptions & {
	/** Index of the first visible page */
	onFlip?: (page: number) => void
	/** Tap in the middle of the book */
	onTap?: () => void
	onError?: (error: Error) => void
	/** Gives you the instance for next(), prev() and goTo(). null on unmount */
	onReady?: (book: CurlBook | null) => void
	className?: string
	style?: CSSProperties
}

const samePages = (a: PageSource[], b: PageSource[]) =>
	a.length === b.length && a.every((page, i) => page === b[i])

export function CurlBookView(props: CurlBookViewProps) {
	const { pages, curl, shadow, speed, hoverFold, rtl, layout, pageRatio, keyboard } = props
	const container = useRef<HTMLDivElement>(null)
	const book = useRef<CurlBook | null>(null)
	const shown = useRef(pages)
	// Callbacks are read from a ref, so new functions never rebuild the book
	const latest = useRef(props)

	useEffect(() => {
		latest.current = props
	})

	useEffect(() => {
		if (!container.current) return
		let instance: CurlBook
		try {
			instance = new CurlBook(container.current, { ...latest.current, keyboard })
		} catch (error) {
			latest.current.onError?.(error as Error)
			return
		}
		instance.on("flip", (page) => latest.current.onFlip?.(page))
		instance.on("tap", () => latest.current.onTap?.())
		instance.on("error", (error) => latest.current.onError?.(error))
		book.current = instance
		shown.current = latest.current.pages
		latest.current.onReady?.(instance)
		return () => {
			latest.current.onReady?.(null)
			book.current = null
			instance.destroy()
		}
	}, [keyboard])

	// Compared item by item: a new array with the same pages keeps the reader's place
	useEffect(() => {
		if (!book.current || samePages(shown.current, pages)) return
		shown.current = pages
		book.current.setPages(pages, latest.current.startPage)
	}, [pages])

	useEffect(() => {
		book.current?.setOptions({ curl, shadow, speed, hoverFold, rtl, layout, pageRatio })
	}, [curl, shadow, speed, hoverFold, rtl, layout, pageRatio])

	return (
		<div
			ref={container}
			className={props.className}
			style={{ width: "100%", height: "100%", ...props.style }}
		/>
	)
}
