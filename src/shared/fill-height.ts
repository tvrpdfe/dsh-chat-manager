/**
 * Fill-height arithmetic for the expanded Workspace browser section.
 *
 * Since the 0.2.2 sidebar seats `sidebar.workspaces` in a `max-content` grid
 * row, the section cannot stretch to the scrollport's bottom with flex; the
 * forked browser measures the remainder and writes it back as an inline
 * height. The arithmetic lives here so the decision table can pin the rounding
 * and the floor without a DOM.
 */

/**
 * Smallest section height on a degenerate window: header, divider and one row.
 *
 * The hook's default, the decision table and `.scratch/accept14-layout.mjs` all
 * read this one value, so a change to the floor cannot leave one of them
 * asserting against a stale number.
 */
export const DEFAULT_SECTION_MIN_HEIGHT = 160

/** Inputs of the fill-height plan, all read from one measurement. */
export interface FillHeightInput {
  /** The scroll viewport's visible height (`scrollport.clientHeight`). */
  scrollportHeight: number
  /** The section's top in content coordinates (`rect.top - viewport.top + scrollTop`). */
  topInContent: number
  /** Smallest usable section height on a degenerate window (header + divider + one row). */
  minHeight: number
}

/**
 * Height the section should occupy: the scrollport's remaining space, rounded
 * down — one pixel less is preferable to one pixel of overflow, because
 * overflow activates the shell's wheel hand-off. Degenerate windows clamp to
 * `minHeight`.
 * @param input - the measurement described by {@link FillHeightInput}.
 * @returns the planned section height in CSS pixels.
 */
export function planSectionFillHeight(input: FillHeightInput): number {
  const available = Math.floor(input.scrollportHeight - input.topInContent)
  return Math.max(input.minHeight, available)
}
