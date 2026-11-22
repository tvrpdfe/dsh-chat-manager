/**
 * Measure the height `sidebar.workspaces` may occupy inside the sidebar
 * scrollport.
 *
 * The 0.2.2 shell seats this section in a `grid-template-rows: … max-content`
 * row: the section never grows to the scrollport's bottom, and `flex: 1` inside
 * a max-content row means content height. The plugin wants "fill the remaining
 * viewport", so it has to measure: scrollport height minus the section top in
 * the scrollport's content coordinates.
 *
 * Only the scrollport and the navigation sibling are observed — never the
 * section itself, whose height this value writes — so a measurement cannot
 * feed its own result.
 */
import { useCallback, useLayoutEffect, useState } from 'react'
import { DEFAULT_SECTION_MIN_HEIGHT, planSectionFillHeight } from '../../shared/fill-height.ts'

/**
 * @param enabled - measure only in the wide layout (the rail keeps the shell's flex sizing).
 * @param minHeight - smallest planned height on a degenerate window, in pixels.
 * @returns `[ref, height]`; `height === null` means "do not plan" (rail layout or no scrollport).
 */
export function useFillHeight(enabled: boolean, minHeight = DEFAULT_SECTION_MIN_HEIGHT): readonly [
  (element: HTMLDivElement | null) => void,
  number | null,
] {
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  const ref = useCallback((element: HTMLDivElement | null) => { setRoot(element) }, [])
  useLayoutEffect(() => {
    if (!enabled || root === null) {
      setHeight(null)
      return
    }
    const scrollport = root.closest<HTMLElement>('[data-sidebar-scrollport]')
    if (scrollport === null) {
      // Older shells (before 0.2.2) have no scrollport anchor; the CSS
      // fallback keeps the section at content height instead of guessing.
      setHeight(null)
      return
    }
    const measure = (): void => {
      const topInContent = root.getBoundingClientRect().top
        - scrollport.getBoundingClientRect().top
        + scrollport.scrollTop
      const next = planSectionFillHeight({
        scrollportHeight: scrollport.clientHeight,
        topInContent,
        minHeight,
      })
      setHeight(previous => (previous === next ? previous : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scrollport)
    // The navigation list above the section shares the scrollport's height:
    // as it grows or shrinks, the section's remainder moves with it. It is the
    // section's previous sibling in the shell's four-row grid, and 0.2.2 does
    // not mark it (only the scrollport has `data-sidebar-scrollport`), so the
    // walk is deliberate rather than a missing marker. Leave it alone if a
    // future shell does mark it.
    const navigation = root.parentElement?.previousElementSibling
    if (navigation instanceof Element) observer.observe(navigation)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [enabled, minHeight, root])
  return [ref, height] as const
}
