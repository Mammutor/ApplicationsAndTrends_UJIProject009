# Data services (`src/data`) and sign-in (`src/auth`)

Pages only use the factories in `index.ts`:

```ts
const data = getPublicDataService();      // map, hub, form
await data.listPublicPois();              // approved only, private fields stripped
await data.submitPoi(submission);         // → { id, reference: 'SB-7F3A-21C9', photoUploaded, warnings }
data.subscribe(() => reload());           // other tabs (demo) / polling (ArcGIS)

const session = await getManagerAuth().restore() ?? await getManagerAuth().signInWithPasscode('…');
const mgr = createManagerDataService(session);
await mgr.listAllPois();                  // every status, incl. submitter details
await mgr.setStatus(id, 'approved' | 'rejected' | 'pending', note?);
await mgr.updatePoi(id, patch);  await mgr.deletePoi(id);  await mgr.getPhotos(poi);
```

## Modes

| | Demo (`local.ts`) | ArcGIS (`arcgis.ts`) |
|---|---|---|
| Public places | `public/data/baghdad-pois.geojson` + browser overlay | public view, `queryAllFeatures`, `outSR=4326` |
| Submit | `localStorage` record + compressed photo (data URL) | `addFeatures` on the submit view; only fields that exist **and are editable** in that view are sent; geometry converted to the layer's SR; photo via `addAttachment` (best effort) |
| Manager | passcode session | full layer with the user's token (OAuth PKCE or username/password) |
| Sync | `storage` events + `BroadcastChannel('salam-baghdad')` | visibility-aware polling (`REFRESH_INTERVAL_SEC`) |

The ArcGIS connector is loaded lazily, so demo pages never download it.

## Records and privacy

`mapping.ts` holds the field list (`FIELDS`, identical to ArcGIS and the seed) and the conversions.
- `poiFromAttributes` turns a record into a `Poi`: NULL or unknown `status` becomes `pending`, and
  an unknown category becomes `other`.
- `attributesFromSubmission` / `attributesFromPatch` go the other way: they clean and truncate the
  text, and drop unsafe URLs.
- Private fields (`submitter_*`, `consent`, `review_note`, `reviewed_by`) are only read with
  `includePrivate`, and public listings always pass through `stripPrivate`.
- `validation.ts` re-checks every write: name, location inside Baghdad, consent, e-mail and URL formats.

## Errors

Every failure is a `DataServiceError(message, code)` with a message you can show as-is.

| Code | Meaning |
|---|---|
| `network` | the browser could not reach the server |
| `auth` | token missing, expired or invalid (ArcGIS 498 / 499) |
| `forbidden` | 403: the account has no access to the layer |
| `not-found` | the place no longer exists |
| `validation` | the data was rejected |
| `config` | the layer is missing or misconfigured |
| `server` | any other server error |
| `quota` | the browser storage is full |

Sign-in failures are `ManagerAuthError` with codes `invalid-credentials`, `cancelled`, `expired`,
`config`, `network`, `unsupported` and `unknown`.

Tests: `npm test`, in `src/data/data.test.ts` (review workflow, privacy, corrupt storage, Web
Mercator conversion, view field filtering).
