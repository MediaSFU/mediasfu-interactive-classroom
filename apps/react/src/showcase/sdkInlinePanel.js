/**
 * Dropping a MediaSFU modal into a layout instead of over it.
 *
 * **There are two component families and they behave differently.** This cost a
 * full audit to establish, so it is written down here rather than rediscovered:
 *
 * | | `renderMode` | Use for an inline panel? |
 * | --- | --- | --- |
 * | `components/*` — `RecordingModal`, `PollModal`, … | **declared, never read** | no |
 * | `components_modern/*` — `ModernRecordingModal`, `ModernPollModal`, … | **implemented** | yes |
 *
 * The legacy set lists `renderMode: 'modal' \| 'sidebar' \| 'inline'` on 15
 * components and reads it in none of them — every occurrence is the interface
 * line. It also destructures a fixed prop list with no rest element, so passing
 * `renderMode` there fails silently and you get a fixed full-screen overlay
 * with a ~350px floating panel inside it.
 *
 * The Modern set actually branches on it: `renderMode="inline"` skips the
 * overlay and the visibility check entirely and renders the content directly.
 * `ModernRecordingModalProps extends RecordingModalOptions`, so every `*Props`
 * hook the legacy component published is still there — the Modern component is
 * a superset, not a different contract.
 *
 * **So: import the Modern component.** These helpers exist for what is left
 * afterwards — the inline content still paints a sidebar's own background and
 * left border, because inline and sidebar share a branch.
 */

/**
 * Neutralises the sidebar dressing the Modern components' inline branch keeps:
 * its own translucent panel background, a left border that only makes sense at
 * the edge of a screen, and `height: 100%` inside a container that has none.
 *
 * `contentStyleOverrides` is spread last, so these win.
 */
export function inlineContentProps(className, style) {
  return {
    className,
    style: {
      height: 'auto',
      background: 'transparent',
      backdropFilter: 'none',
      WebkitBackdropFilter: 'none',
      borderLeft: 'none',
      ...style,
    },
  };
}

/**
 * Only needed for a legacy component that has no Modern counterpart, or one
 * pinned deliberately. It rewrites the two rules that make the wrapper an
 * overlay. Deliberately does **not** touch `display`: the legacy components
 * drive it from their own visibility prop, and overriding it breaks open/close.
 */
export function inlineOverlayProps(className, style) {
  return {
    className,
    style: {
      position: 'static',
      width: '100%',
      height: 'auto',
      backgroundColor: 'transparent',
      zIndex: 'auto',
      ...style,
    },
  };
}

/** Legacy-only: the floating panel, put back into the page's flow. */
export function legacyInlineContentProps(className, style) {
  return {
    className,
    style: {
      position: 'static',
      width: '100%',
      maxWidth: 'none',
      maxHeight: 'none',
      padding: 0,
      borderRadius: 0,
      backgroundColor: 'transparent',
      boxShadow: 'none',
      overflow: 'visible',
      ...style,
    },
  };
}
