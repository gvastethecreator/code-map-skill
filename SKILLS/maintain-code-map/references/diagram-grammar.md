# Diagram Grammar

Visual contract for `assets/codemap-template.html`. HTML is a published artifact.

## Surface

- Default paper is `#111`. Pattern is a 16px grid of 1px lines at ~1% white.
- Header lives on the canvas, top-left: repo name plus tiny commit and scope. No page strip.
- Floating card-color legend lives on the canvas. Filters stay collapsed until opened.
- Title, legend, and filter chrome use 12px radius and a 2px border at 2% opacity.
- System fonts. No webfonts, no network, no external CSS or images.

## Cards and color

- Cards are larger plates with no stroke. Top-left and bottom-right corners are more rounded than the other two.
- Card copy uses the system sans. Fill is a slightly muted group hue.
- A three-stop wash uses the card hue mixed darker. Diagonal, top to bottom — not button lighting.
- A hard 1px inner lip stays on the top and bottom edges. Matte, not glossy. No side vignette and no white specular.
- Copy is larger, left-aligned, clipped to the card, and fitted with the same SVG font.
- Use the template's group palette for data accents; avoid blue and never use emerald green. Keep saturation a step less than neon.
- Connectors keep a gutter away from card edges.
- Edge colors stay typed and saturated. Avoid blue and never use emerald green.

## Path highlight

- Hover or select a card lights its full caller and callee path.
- Idle cables stay the typed color. Hot cables blend source-card color, typed color at 50%, then destination-card color. Ease-out on enter, ease-in on leave. Hover never changes geometry. Selection may pan only to keep the selected card clear of the evidence panel.
- Hot edges add a dashed march in the connection direction.
- Connector hit area stays wide. Unconnected nodes and edges go more transparent. Do not redraw the graph on hover.
- Hover or select inverts the origin card wash.

## Checklist

- [ ] Connectors are axis aligned.
- [ ] Each literal edge type has a distinct color and an arrow.
- [ ] Unknown edges are dashed.
- [ ] No blur, glow, or network request.
- [ ] Search, selection, hover path, and caller/callee highlight work on `file:`.

## Navigation and motion

- Keep every model identity. Project at most 20 cards per page; use folder groups, breadcrumbs, global search, and connection views to reach the rest.
- Reserve space above the graph for controls and below it for paging. Panels overlay the canvas without changing its layout. Only visible groups appear in the compact color legend.
- Source evidence, coverage gaps, and architecture differences remain reachable from the canvas. Removed items stay visible in the difference inspector.
- Use 140ms for feedback, 220ms for panels/card entrance, and 280ms for camera movement. Panel easing is `cubic-bezier(.23, 1, .32, 1)`; camera easing is quartic ease-out.
- Retarget camera movement from its current position and accumulate rapid zoom requests toward the pending target. Pointer manipulation cancels camera animation immediately. Wheel zoom stays anchored under the pointer.
- Animate opacity and transforms. Card entrance is bounded and cancels when the card is manipulated. Do not animate graph layout on hover or run decorative motion while idle.
- Keyboard navigation applies camera changes immediately. Arrow keys move card focus; Enter opens a group; F focuses connections; / focuses search; Escape closes inspection. Collapsed panels are inert and return focus to their trigger.
- Reduced motion disables card/camera/panel movement and cable marching, including when the preference changes while the page is open.
- Verify empty search, paging, group navigation, source inspection, interruption, focus, and offline loading with the existing CDP verifier. Inspect a rendered screenshot for visual changes.

## Exploration controls

- Show Groups and All modules as explicit views. Group cards identify their member count and double-click/Enter action. A single group click highlights it; Inspect remains available without covering the second click.
- Capture card dragging on the card itself so native mouse clicks and double-clicks keep their target. Do not infer double-click correctness from keyboard or synthetic event checks.
- Use native browser history for group, query, filters, selection, page, manual arrangement, and camera. Browser toolbar buttons, mouse Back/Forward buttons, and the HTML controls traverse the same entries. A new navigation clears the forward branch. Support Alt+Left, Alt+Right, and Backspace outside text fields.
- Transition the whole graph between levels: entering scales the outgoing view from 1 to 1.16 while fading out, and the incoming view from 0.86 to 1 while fading in. Reverse these scales when leaving or traversing backward. Use the shared 280ms camera duration and easing; preserve the destination camera. Outgoing copies are decorative and cannot receive input. New transitions, pan, and zoom cancel and remove old copies; reduced motion switches views immediately.
- Arrow keys move focus spatially between cards. Escape from search returns to its prior view. Preserve the existing reduced-motion and interruption rules.
