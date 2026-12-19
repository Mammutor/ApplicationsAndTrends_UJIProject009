# Design system

Minimal and quiet: one typeface, flat surfaces, hairline borders, small radii and almost no
shadow. The eight-point-star lattice (`.sb-section--pattern`) is the one ornament. The palette:
- deep **Tigris teal** (`--sb-color-primary #0E5A73`), the primary colour;
- **Kadhimiya gold** accents (`--sb-color-accent #C9971C`);
- **Abbasid brick** terracotta (`--sb-color-terracotta`);
- near-white and quiet sand surfaces;
- ink-coloured text.

Typography: Inter for everything, display headings included (`<em>` inside them is set in the
muted text colour, not italic), Noto Kufi Arabic for anything `lang="ar"` or `dir="rtl"`. Fonts are
self-hosted. Avoid gradients, frosted glass and uppercase letter-spaced labels.

Import once per page: `initPage()` from `src/ui` imports `src/styles/index.css`, applies the
category colours and mounts the header and footer. All rules live in cascade layers, so a page's
own CSS always wins.

## Tokens (`src/styles/tokens.css`)

| Group | Tokens |
|---|---|
| Colours | `--sb-color-{primary,primary-strong,primary-soft,accent,accent-soft,terracotta,bg,surface,surface-2,border,text,text-muted,text-inverse,success,warning,danger,info}` + `-soft` / `-text` / `-strong` variants |
| Category / status | `--cat-<id>`, `--status-<pending/approved/rejected>`, and `--cat-color` / `--status-color` hooks (`data-cat` / `data-status` attributes set them) |
| Shape | `--sb-radius-{xs 2, sm 4, md 6, lg 8, xl 10, pill}`, `--sb-shadow-{sm,md,lg,xl}` |
| Spacing | `--sb-space-1…8` = 4, 8, 12, 16, 24, 32, 48, 64 px |
| Layers | `--sb-z-{header 50, overlay 100, modal 200, toast 300}` |

Category colours come from `src/lib/categories.ts`. Each keeps at least 3:1 contrast with the white
glyph on the map pin. Text colours keep at least 4.5:1.

## Components (`sb-` classes)

| Area | Classes |
|---|---|
| Actions | `.sb-btn` with `--primary` `--secondary` `--ghost` `--danger` `--danger-outline` `--success` `--accent` `--inverse` `--glass`, sizes `--sm` / `--lg`, `--icon`, `--block`, and `aria-busy="true"` for a spinner |
| Chips & badges | `.sb-chip` (toggle with `aria-pressed`), `.sb-chip--category` with `.sb-chip__icon` / `__count`, `.sb-badge--{pending,approved,public,private,rejected,osm,community,new,demo}` |
| Content | `.sb-card`, `.sb-stat` (KPI), `.sb-list` / `.sb-list-row`, `.sb-table`, `.sb-dl`, `.sb-private`, `.sb-empty`, `.sb-skeleton`, `.sb-spinner`, `.sb-alert--*`, `.sb-banner--demo`, `.sb-accordion` |
| Forms | `.sb-field` (+ `__label`, `__hint`, `__error`, `.is-invalid`), `.sb-input`, `.sb-textarea`, `.sb-select`, `.sb-check`, `.sb-switch`, `.sb-segmented`, `.sb-tiles` / `.sb-tile`, `.sb-dropzone`, `.sb-stepper`, `.sb-form-row--2/3`, `.sb-form-actions` |
| Overlays | `.sb-drawer` (+ `--inline`), `.sb-sheet[data-state]`, `.sb-dialog`, `.sb-toast`, `.sb-map-panel` + `.sb-glass` |
| Layout | `.sb-container` (`--narrow` / `--wide`), `.sb-section` (`--sand`, `--ink`, `--pattern`), `.sb-section__header`, `.sb-eyebrow`, `.sb-display-1/2/3`, `.sb-lead`, `.sb-grid--2/3/4`, `.sb-split`, `.sb-feature`, `.sb-app` (full-screen map shell), `.sb-console` (list + map + drawer) |

## UI helpers (`src/ui`)

```ts
initPage({ active: 'map', header: 'app' | 'marketing' | 'console' | false, footer: true, headerOptions: { title, actions } });
toast('Saved', { tone: 'success', action: { label: 'Undo', onClick } });
const { confirmed, value } = await confirmDialog({ title, message, tone: 'danger', input: { label, multiline: true } });
categoryChip('cafe', { as: 'button', active, count });  statusBadge('pending');  visibilityBadge('approved');
sourceBadge('osm');  newBadge();  categoryIcon('hotel', { size: 'lg', square: true });  starsHtml(4);  priceHtml(2);
logoLockup();  logoMark(32);
```

## Rules

- Build markup with `html``…``, which escapes values. Never put untrusted strings in `innerHTML`.
- Use icons only from `icon(name)` (Tabler). To add one, put its name in `scripts/gen-icons.mjs`
  and run `npm run icons`.
- Never rely on colour alone. Status always has an icon and text ("Public" / "Not public").
- Touch targets are at least 44 px, inputs use at least 16 px text, and `prefers-reduced-motion` is respected.
