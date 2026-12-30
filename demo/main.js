import { CurlBook } from "./dist/index.js"

const $ = (id) => document.getElementById(id)
const SLIDERS = ["curl", "shadow", "hoverFold", "speed"]

/** Sample pages are drawn in code, so the demo ships no artwork */
function drawPage(index) {
	const canvas = document.createElement("canvas")
	canvas.width = 700
	canvas.height = 980
	const g = canvas.getContext("2d")
	let seed = index * 97 + 13
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647

	g.fillStyle = "#f4f1e8"
	g.fillRect(0, 0, 700, 980)
	g.fillStyle = g.strokeStyle = "#17161a"
	let y = 30
	for (const height of [270, 340, 260]) {
		const cut = 220 + random() * 240
		for (const [x, width] of [[40, cut - 46], [cut + 6, 654 - cut]]) {
			g.save()
			g.beginPath()
			g.rect(x, y, width, height)
			g.clip()
			g.lineWidth = 2
			if (random() < 0.5) {
				// screentone
				for (let py = y; py < y + height; py += 11) {
					for (let px = x; px < x + width; px += 11) {
						g.beginPath()
						g.arc(px, py, (4 * (py - y)) / height, 0, 7)
						g.fill()
					}
				}
			} else {
				// speed lines
				const cx = x + width * random()
				const cy = y + height * random()
				for (let i = 0; i < 90; i++) {
					const angle = random() * 7
					const start = 60 + random() * 90
					g.beginPath()
					g.moveTo(cx + Math.cos(angle) * start, cy + Math.sin(angle) * start)
					g.lineTo(cx + Math.cos(angle) * 600, cy + Math.sin(angle) * 600)
					g.stroke()
				}
			}
			g.restore()
			g.lineWidth = 5
			g.strokeRect(x, y, width, height)
		}
		y += height + 15
	}
	g.fillStyle = "#f4f1e8"
	g.beginPath()
	g.arc(350, 490, 60, 0, 7)
	g.fill()
	g.stroke()
	g.fillStyle = "#17161a"
	g.font = "bold 56px system-ui"
	g.textAlign = "center"
	g.textBaseline = "middle"
	g.fillText(index + 1, 350, 492)
	return canvas
}

function settings() {
	const values = Object.fromEntries(SLIDERS.map((id) => [id, Number($(id).value)]))
	return { ...values, rtl: $("rtl").checked }
}

function showSnippet() {
	const lines = Object.entries(settings()).map(([key, value]) => `  ${key}: ${value},`)
	$("snippet").textContent = [
		'import { CurlBook } from "curlbook"',
		"",
		"new CurlBook(element, {",
		"  pages,",
		...lines,
		"})",
	].join("\n")
}

function start() {
	const pages = Array.from({ length: 12 }, (_, i) => drawPage(i))
	const book = new CurlBook($("book"), { pages, ...settings() })
	const showPage = () => {
		$("info").textContent = `Page ${book.page + 1} of ${book.pageCount}`
	}
	book.on("flip", showPage)
	book.on("tap", () => document.body.classList.toggle("focus"))
	showPage()

	$("prev").onclick = () => book.prev()
	$("next").onclick = () => book.next()
	for (const id of [...SLIDERS, "rtl"]) {
		$(id).oninput = () => {
			book.setOptions(settings())
			showSnippet()
		}
	}
}

$("copy").onclick = async () => {
	await navigator.clipboard.writeText("npm install curlbook")
	$("copy").textContent = "Copied"
	setTimeout(() => ($("copy").textContent = "npm install curlbook"), 1500)
}

showSnippet()
try {
	start()
} catch (error) {
	$("book").textContent = `This demo needs WebGL2. ${error.message}`
}
