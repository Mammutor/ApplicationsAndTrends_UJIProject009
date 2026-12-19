# ArcGIS Online as the data backend

This is the answer to *"what table do I create in ArcGIS, with which information"*: **one hosted
feature layer**, `Baghdad_POI`, plus **two hosted feature layer views** on top of it. The app never
needs anything else.

```mermaid
flowchart LR
  OSM[OpenStreetMap<br/>Overpass query] -->|scripts/osm → data/arcgis/*.csv| L
  subgraph ArcGIS Online
    L[(Baghdad_POI<br/>hosted feature layer<br/>all rows, all fields)]
    L --> V1[Baghdad_POI_public<br/>view · Query only<br/>status = 'approved'<br/>private fields hidden]
    L --> V2[Baghdad_POI_submit<br/>view · Create only<br/>status + review fields hidden]
  end
  V1 -->|ARCGIS_PUBLIC_LAYER_URL| APP[Touristic app + Hub]
  FORM[Submission form] -->|ARCGIS_SUBMIT_LAYER_URL · addFeatures| V2
  MGR[Manager console<br/>OAuth / sign-in] -->|ARCGIS_POI_LAYER_URL · query/update/delete| L
```

Why three endpoints on one table (the security model):

| Endpoint | Shared with | Allowed operations | Filter / hidden fields | Used by |
|---|---|---|---|---|
| `Baghdad_POI` (full layer) | **only** the owner's organization (not public) | Query, Create, Update, Delete | nothing hidden | manager console, with the signed-in user's token |
| `Baghdad_POI_public` (view) | Everyone (public) | **Query only** | `status = 'approved'`; private fields hidden | public map, hub |
| `Baghdad_POI_submit` (view) | Everyone (public) | **Create only** (no query/update/delete) | `status`, review and enrichment fields hidden → a new row always gets the default `status = 'pending'` and nobody can read other submissions | submission form (and optionally Survey123) |

Who counts as a manager: every member of the organization that owns the layer. Members read
everything, including the submitters' private contact details. Approving, rejecting and editing
also need a role with editing privileges (*User*, *Publisher* or *Administrator*). Members with the
*Viewer* role can open the console but their changes are refused.

Accepting a place = the manager sets `status = 'approved'` (+ `reviewed_at`, `reviewed_by`) on the
full layer → the row immediately satisfies the public view's definition → it appears in the app.

---

## 1. The table: `Baghdad_POI`

Point layer (WGS84 input; stored in Web Mercator by ArcGIS Online), **attachments enabled** (photos),
**editor tracking enabled**. Field names are lower-case snake_case and identical in the CSV/GeoJSON
import files, in `src/data/mapping.ts` and in `arcgis/schema.json`.

| Field | Type | Length | Alias | Required | Default | Domain | Public view | Submit view | Purpose |
|---|---|---|---|---|---|---|:-:|:-:|---|
| `OBJECTID` | ObjectID | | | system | | | ✓ | system | row id |
| `GlobalID` | GlobalID | | | system | | | ✓ | system | needed for attachments |
| `poi_id` | String | 40 | POI ID | | | | ✓ | ✓ | stable app id (`osm-node-123`, `form-1a2b3c4d`) |
| `name` | String | 150 | Name | **yes** | | | ✓ | ✓ | display name |
| `name_ar` | String | 150 | Name (Arabic) | | | | ✓ | ✓ | Arabic name |
| `category` | String | 20 | Category | **yes** | `other` | `poi_category` (11 codes) | ✓ | ✓ | drives the map symbol |
| `subcategory` | String | 80 | Type | | | | ✓ | ✓ | "Guest house", "Iraqi cuisine"… |
| `description` | String | 2000 | Description | | | | ✓ | ✓ | |
| `address` | String | 255 | Address | | | | ✓ | ✓ | |
| `district` | String | 100 | District | | | | ✓ | ✓ | neighbourhood |
| `phone` | String | 50 | Phone | | | | ✓ | ✓ | public business phone |
| `email` | String | 120 | Business e-mail | | | | ✓ | ✓ | public business e-mail |
| `website` | String | 255 | Website | | | | ✓ | ✓ | http(s) URL |
| `opening_hours` | String | 255 | Opening hours | | | | ✓ | ✓ | OSM syntax or free text |
| `price_level` | Small integer | | Price level | | | `poi_price_level` 1–4 | ✓ | ✓ | $ … $$$$ |
| `stars` | Small integer | | Hotel stars | | | range 1–5 | ✓ | ✓ | |
| `wifi` | String | 10 | Wi-Fi | | | `yes_no_unknown` | ✓ | ✓ | |
| `wheelchair` | String | 10 | Wheelchair access | | | `wheelchair` (yes/limited/no/unknown) | ✓ | ✓ | |
| `image_url` | String | 500 | Photo URL | | | | ✓ | hidden | main photo (Wikimedia/OSM/manual) |
| `image_credit` | String | 255 | Photo credit | | | | ✓ | hidden | attribution |
| `wikipedia_url` | String | 255 | Wikipedia | | | | ✓ | hidden | |
| `source` | String | 10 | Source | | `form` | `poi_source` (osm/form/manual) | ✓ | ✓ | |
| `osm_id` | String | 30 | OSM ID | | | | ✓ | hidden | `node/123456` |
| `status` | String | 10 | Review status | | **`pending`** | `poi_status` (pending/approved/rejected) | ✓ | **hidden** | only `approved` is public |
| `submitted_at` | Date | | Submitted at | | | | ✓ | ✓ | |
| `reviewed_at` | Date | | Reviewed at | | | | ✓ | hidden | |
| `reviewed_by` | String | 100 | Reviewed by | | | | hidden | hidden | PRIVATE |
| `review_note` | String | 1000 | Review note | | | | hidden | hidden | PRIVATE (reason / internal note) |
| `submitter_name` | String | 100 | Submitted by | | | | hidden | ✓ | PRIVATE |
| `submitter_email` | String | 120 | Submitter e-mail | | | | hidden | ✓ | PRIVATE |
| `submitter_phone` | String | 50 | Submitter phone | | | | hidden | ✓ | PRIVATE |
| `submitter_role` | String | 20 | Relationship to place | | | `submitter_role` (owner/manager/employee/visitor/other) | hidden | ✓ | PRIVATE |
| `consent` | Small integer | | Consent given | | | `yes_no` 0/1 | hidden | ✓ | PRIVATE |
| `CreationDate`, `Creator`, `EditDate`, `Editor` | editor tracking | | | system | | | date fields ✓ · user fields hidden | hidden | audit trail |

The machine-readable version of this table (with every domain) is [`arcgis/schema.json`](../arcgis/schema.json).

---

## 2. Option A — automated setup (ArcGIS API for Python)

1. In ArcGIS Online open **Notebook** (or use a local Python with `pip install arcgis`).
2. Upload `arcgis/setup_arcgis.py`, `arcgis/schema.json` and `data/arcgis/baghdad_pois.geojson`
   to the notebook's files (or pass a URL to the GeoJSON with `--data`).
3. Run `%run setup_arcgis.py --schema schema.json --data baghdad_pois.geojson`
   (locally: `python arcgis/setup_arcgis.py --username <you>`; add `--dry-run` to only print the payloads).
4. The script creates the service + layer from the schema, loads the ~2,500 OpenStreetMap places with
   `status = approved`, creates both views with their capabilities, definition query, hidden fields
   and public sharing, shares the full layer with your organization only, and finally prints the three
   URLs as a ready `.env` snippet. Re-running it on an existing setup switches the sharing to the
   organization and removes the old *Salam Baghdad Managers* group from it.
5. Every member of your organization can now sign in to the manager console, so no group is needed.
   Continue with **section 4 (OAuth app)** and **section 5 (env)**.

> The script was written without access to an ArcGIS organization, so it could not be executed
> end-to-end here. It uses standard, documented calls (`create_service`, `add_to_definition`,
> `create_view`, `update_definition`, `edit_features`, `share`) and checks responses — verify the
> result in the UI with the checklist in section 7.

## 3. Option B — manual setup in the ArcGIS Online UI

1. **Create the layer.** Content → *New item* → *Feature layer* → *Define your own layer* → point
   layer named `Baghdad_POI`. Alternatively upload `data/arcgis/baghdad_pois.csv` (Content → New
   item → your device) and let ArcGIS create the layer from `longitude`/`latitude`; then fix the field
   types/lengths in the next step.
2. **Fields.** On the item page → *Data* → *Fields* → *Add* every field of the table above with the
   exact name, type and length. Create the domains as *List of values*:
   `category` (hotel, hostel, cafe, restaurant, museum, heritage, religious, park, shopping, attraction, other),
   `status` (pending, approved, rejected — set **default value `pending`**), `source` (osm, form, manual),
   `wifi` (yes, no, unknown), `wheelchair` (yes, limited, no, unknown), `submitter_role`,
   `price_level` (1–4), `consent` (0/1); `stars` as a range 1–5.
3. **Import the seed.** Item page → *Update Data* → *Append data to layer* → choose
   `data/arcgis/baghdad_pois.csv` (or the `.geojson`) → map the fields 1:1 (names match) → run.
   All rows have `status = approved` and `source = osm`.
4. **Settings** of the layer item: enable *Editing* (add, update, delete), **enable Attachments**,
   enable *Keep track of created and updated features* (editor tracking), and under *Sharing* keep it
   **not public**. Share it with your **Organization** only, so every member of your organization can
   manage places after signing in. If an older setup shared it with the group *Salam Baghdad Managers*,
   untick that group.
5. **Public view.** Item page → *Create View Layer* → name `Baghdad_POI_public` → after creation open
   its item page: *Visualization* → *Filter* → `status is approved` → save as view definition (or
   *Settings → Define fields / Area* in newer UIs: set the definition query `status = 'approved'`);
   *Settings → Feature layer (hosted, view)*: fields → **hide** `reviewed_by`, `review_note`,
   `submitter_name`, `submitter_email`, `submitter_phone`, `submitter_role`, `consent`, `Creator`,
   `Editor`; disable editing; *Share* → **Everyone (public)**.
6. **Submit view.** *Create View Layer* again → `Baghdad_POI_submit` → *Settings*: enable editing with
   **only "Add" features** (no update/delete) and *Editors can't see any features, even those they
   add*; fields → **hide** `status`, `reviewed_at`, `reviewed_by`, `review_note`, `image_url`,
   `image_credit`, `wikipedia_url`, `osm_id`, editor-tracking fields; *Share* → Everyone (public).
   Because `status` is hidden and defaults to `pending`, anonymous submissions can never publish
   themselves.
7. Copy the three REST URLs (item page → *View* / *URL*, ending in `/FeatureServer/0`).

## 4. Register the manager sign-in (OAuth 2.0)

ArcGIS Online → Content → *New item* → *Developer credentials* → *OAuth 2.0 credentials*
(older UI: *Application* item → *Settings* → *Registered info*). Add the **redirect URIs**:

```
http://localhost:8080/manager/
http://localhost:5173/manager/
https://<your-domain>/manager/
```

Copy the **Client ID** → `ARCGIS_CLIENT_ID`. The app uses the authorization-code flow with PKCE,
so no client secret is ever shipped to the browser. Accounts from outside your organization can sign
in to ArcGIS but get a clear "no access" error, because the full layer is shared with your organization only.
ArcGIS built-in accounts can alternatively sign in with username/password (no client id needed).

## 5. Point the app at ArcGIS

```bash
# .env (see .env.example)
DATA_MODE=arcgis
ARCGIS_PORTAL_URL=https://www.arcgis.com/sharing/rest
ARCGIS_CLIENT_ID=abc123...
ARCGIS_POI_LAYER_URL=https://services.arcgis.com/<orgId>/arcgis/rest/services/Baghdad_POI/FeatureServer/0
ARCGIS_PUBLIC_LAYER_URL=https://services.arcgis.com/<orgId>/arcgis/rest/services/Baghdad_POI_public/FeatureServer/0
ARCGIS_SUBMIT_LAYER_URL=https://services.arcgis.com/<orgId>/arcgis/rest/services/Baghdad_POI_submit/FeatureServer/0

docker run --rm -p 8080:8080 --env-file .env salam-baghdad        # or: docker compose up
```

The same image serves demo mode when the URLs are empty. For `npm run dev` use `VITE_`-prefixed
variables in `.env.local` (e.g. `VITE_ARCGIS_PUBLIC_LAYER_URL=…`).

## 6. Optional: Survey123

The data model is Survey123-ready. In **Survey123 Connect** create a survey *from an existing
feature service* and pick `Baghdad_POI_submit` (or the full layer if the survey is for managers).
Map the questions to the field names above; leave `status` out (default `pending`). Publish, share
the survey publicly, and set `SURVEY123_URL=https://survey123.arcgis.com/share/<id>` so the form
page offers it as an alternative. Submissions land in the same review queue in the manager console.

## 7. End-to-end test checklist

1. Open `/submit/`, propose a place with a photo → success screen with reference `SB-….`
2. Open `/map/` → the place is **not** there. Query the public view in a browser:
   `…/Baghdad_POI_public/FeatureServer/0/query?where=poi_id='form-…'&f=json` → 0 features.
3. Open `/manager/`, sign in → the place is in **Pending** with the submitter's private details and the photo.
4. *Approve & publish* → the toast offers *View*; `/map/#poi=form-…` shows it (the public view now returns it).
5. *Reject* another one with a reason → gone from the map, visible under **Rejected** with the note.
6. *Unpublish* an approved place → back to Pending, disappears from the map within `REFRESH_INTERVAL_SEC`.
7. Sign in with an ArcGIS user from **another** organization → "Your ArcGIS account has no access to the POI layer. Sign in with an account of the organization that owns it".

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Map empty, console shows *not shared publicly* | the public view is not shared with Everyone, or `ARCGIS_PUBLIC_LAYER_URL` points at the full layer |
| Form: *ArcGIS rejected the data (… field …)* | a hidden/missing field in the submit view; the app only sends fields that exist and are editable in the view's metadata — check the view's field visibility and field names |
| Form: *does not accept new entries* | the submit view has no **Create** capability or editing is disabled |
| 498 / 499 *token invalid / required* | the manager's session expired (sign in again) or the full layer is being used anonymously |
| 403 on the full layer | the signed-in user belongs to another organization, or the full layer is not shared with the organization |
| Photo missing in the app | attachments not enabled on the layer, or `hasAttachments` false on the views (enable attachments before creating the views) |
| Points land in the wrong place | the layer's spatial reference is reported in its metadata; the app converts to Web Mercator (102100/3857) or sends WGS84 with `spatialReference 4326` — do not change the layer SR after creation |
| CORS errors | ArcGIS Online allows all origins for feature services; for ArcGIS Enterprise add your domain under *Organization → Security → Allowed origins* |
| Credits | hosted feature layers consume a small amount of storage credits (~2.4 credits / 10 MB / month); queries are free |
