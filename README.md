# curlbook

A page-curl book for manga and comic readers. WebGL2, TypeScript, no runtime dependencies.

- Curling paper with shadows; drag, flick, tap, keyboard and a corner peel on hover
- One page in portrait, two in landscape
- Left to right or right to left
- Loads only the pages near the reader

## Install

```bash
npm install curlbook
```

## Plain JavaScript

```js
import { CurlBook } from "curlbook"

const book = new CurlBook(document.querySelector("#book"), {
  pages: ["/pages/1.webp", "/pages/2.webp", "/pages/3.webp"],
  rtl: true,
})
```

The container needs a size, for example `#book { height: 100dvh }`. The book fills it.

## React and Next.js

React 18 or newer.

```tsx
import { CurlBookView } from "curlbook/react"

export function Reader({ pages }: { pages: string[] }) {
  return (
    <div style={{ height: "100dvh" }}>
      <CurlBookView pages={pages} rtl onFlip={(page) => console.log(page)} />
    </div>
  )
}
```

Props are the options below, plus `onFlip`, `onTap`, `onError`, `onReady`, `className` and `style`.
Changing `pages` loads the new set at `startPage`. Use `onReady` to get the instance for `next()`,
`prev()` and `goTo()`. A later change to `startPage` alone does nothing.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `pages` | required | URLs, images, canvases or bitmaps |
| `startPage` | `0` | First page shown, counted from 0 |
| `curl` | `0.7` | 0 to 1, how bendy the paper is |
| `shadow` | `0.65` | 0 to 1 |
| `speed` | `1` | Animation speed |
| `hoverFold` | `0.6` | Size of the mouse hover peel, `0` turns it off |
| `rtl` | `false` | Right to left |
| `layout` | `"auto"` | `"single"`, `"double"` or by container shape |
| `pageRatio` | from the first loaded page | Height divided by width |
| `keyboard` | `true` | Arrow keys |

## API

```ts
book.next()
book.prev()
book.goTo(12)                      // no animation
book.setPages(nextChapter, 0)      // frees the old pages
book.setOptions({ curl: 0.5 })
book.destroy()

book.page        // index of the first visible page
book.pageCount
book.layout      // "single" or "double"

const off = book.on("flip", (page) => {}) // call off() to remove
book.on("tap", () => {})                  // middle third: toggle your menu
book.on("error", (error) => {})           // a page failed to load
```

## How the curl works

Each page is a flat grid. The vertex shader bends the part past a fold line around a roll, then
into a soft bow. `solveFold` searches for the fold line that puts the grabbed corner under your
finger while the page stays on the spine. `paperProfile` in `geometry.ts` and the vertex shader
describe the same curve, so change them together.

## Browser support and limits

- Needs WebGL2. The constructor throws without it; the React component reports it to `onError`.
- ES modules only.
- Image URLs must be same-origin or send CORS headers.
- All pages share one shape. Wide double-page images are stretched, not split.
- Reduced-motion settings turn off the tap, key and `next()` / `prev()` animation.

## Development

```bash
npm install
npm run build
```

## License

MIT
