# Design system: Kashi

The look comes from **kashi** (كاشي), the glazed tilework of Baghdad's shrines and the courtyards of
Kadhimiya. It is bright and geometric. The colours:
- **cobalt** (`--sb-color-primary #1C3D9E`), the primary colour;
- **saffron** accents (`--sb-color-accent #E3A21A`);
- **turquoise** as the third brand colour. It uses the `--sb-color-terracotta*` slot, whose name stays for the token contract;
- white-glaze surfaces;
- deep cobalt ink for text, dark sections and the footer.

Typography: Reem Kufi, a geometric Kufic face with matching Latin, sets display headings, buttons, tabs
and Arabic text. Inter sets body and UI text. Noto Kufi Arabic is the fallback for Arabic body text.
All fonts are self-hosted. Reem Kufi sets words close together, so display text gets
`word-spacing: 0.1em`.

The ornaments live in `src/styles/kashi.css`, and each has a token in `tokens.css`:
- `--ks-frieze` is a tile strip. It runs under the header, along the sand and ink sections, above the footer and on the drawer.
- `--ks-zellige` is the star tessellation behind `.sb-section--pattern`, the sign-in floor and the console toolbar.
- `--ks-tile` is a full-colour tile. It fills «بغداد» in the hero, through `background-clip: text`.
- `--ks-arch` is a pointed-arch mask for `.sb-split__media` and the tour cards.
- `--ks-star` is an eight-point-star `clip-path` for feature icons, KPI icons, step numbers and eyebrows.

`kashi.css` is unlayered and every selector starts with `:root`, so it wins over the layered components.
Most components only read tokens, so new UI picks up the look without extra rules.

Logo (`src/ui/logo.ts`, `public/favicon.svg`): a cobalt eight-point tile star with a turquoise inlay
line and a saffron map pin in its centre.

Press feedback (`src/ui/press.ts`, installed by `initPage()`): on press, `.sb-btn`, `.sb-chip`, `.sb-tab` and
`button.sb-stat` show a ripple from the press point and a short saffron outline pulse. The primary
button also sinks and its saffron glaze edge is pushed in. With `prefers-reduced-motion` there is no
movement, only a short tint.

Copy: write short sentences and do not join them with an em dash. Use a full stop, a colon or a comma
instead. En dashes stay in ranges ("Mon–Sun", "09:00–23:00"), and page titles use " · ".

Import once per page: `initPage()` from `src/ui` imports `src/styles/index.css`, applies the
category colours, installs the press feedback and mounts the header and footer. The base rules live in
cascade layers, so a page's own CSS wins over them.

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
