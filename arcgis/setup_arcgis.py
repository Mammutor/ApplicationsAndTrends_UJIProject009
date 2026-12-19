#!/usr/bin/env python3
"""
Create the Salam Baghdad data backend in ArcGIS Online with the ArcGIS API for Python.

What it does (see docs/ARCGIS_SETUP.md):
  1. creates the hosted feature service "Baghdad_POI" with the layer from arcgis/schema.json
     (fields, domains, attachments, editor tracking, template),
  2. loads data/arcgis/baghdad_pois.geojson (status = approved) in batches,
  3. creates the two hosted feature layer views:
       Baghdad_POI_public  (Query only, status = 'approved', private fields hidden, shared with everyone)
       Baghdad_POI_submit  (Create only, status/review fields hidden, shared with everyone)
  4. creates/uses the group "Salam Baghdad Managers" and shares the full layer with it,
  5. prints the three layer URLs and a ready-to-paste .env snippet.

Run it in an ArcGIS Online Notebook (recommended — GIS("home") uses your session):
    %run setup_arcgis.py --schema schema.json --data baghdad_pois.geojson
or locally:
    pip install arcgis
    python arcgis/setup_arcgis.py --username <you>            # prompts for the password
Options:
    --dry-run           print every payload, change nothing
    --skip-data         create the service and views but do not load the seed
    --portal URL        default https://www.arcgis.com
    --data PATH|URL     GeoJSON to load (default data/arcgis/baghdad_pois.geojson)
    --schema PATH       default arcgis/schema.json

NOTE: this script could not be executed against a real ArcGIS Online organization while it was
written (no credentials). It uses only well-documented API calls and checks every response, but
read the printed output carefully and verify the result in the ArcGIS Online UI.
"""
from __future__ import annotations

import argparse
import getpass
import json
import sys
import time
from pathlib import Path
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
MANAGERS_GROUP = "Salam Baghdad Managers"
BATCH = 500


def log(msg: str) -> None:
    print(f"[setup] {msg}", flush=True)


def load_json(path_or_url: str):
    if path_or_url.startswith(("http://", "https://")):
        with urlopen(path_or_url) as r:  # noqa: S310 (user supplied URL)
            return json.load(r)
    return json.loads(Path(path_or_url).read_text(encoding="utf-8"))


def connect(args):
    from arcgis.gis import GIS  # imported lazily so --dry-run works without the package

    if args.username:
        password = args.password or getpass.getpass(f"Password for {args.username}: ")
        return GIS(args.portal, args.username, password)
    try:
        return GIS("home")  # inside ArcGIS Online Notebooks / Pro
    except Exception:  # noqa: BLE001
        return GIS(args.portal)


def wait_for_layers(item, timeout: int = 180):
    """On ArcGIS Online, create_view adds the view's layers as an asynchronous job and returns before it
    finishes, so poll until the layer shows up. Returns the FeatureLayerCollection (layers may be empty on timeout)."""
    from arcgis.features import FeatureLayerCollection  # noqa: PLC0415

    deadline = time.time() + timeout
    while True:
        flc = FeatureLayerCollection.fromitem(item)
        if flc.layers or time.time() >= deadline:
            return flc
        time.sleep(3)


def find_item(gis, title: str, item_type: str = "Feature Service"):
    owner = gis.users.me.username if gis.users.me else None
    q = f'title:"{title}" AND type:"{item_type}"' + (f" AND owner:{owner}" if owner else "")
    for item in gis.content.search(q, max_items=20):
        if item.title == title:
            return item
    return None


def share_with_everyone(item) -> None:
    """Public sharing. Uses Item.sharing (arcgis >= 2.3); falls back to the removed-in-3.0 Item.share."""
    if hasattr(item, "sharing"):
        item.sharing.sharing_level = "EVERYONE"
    else:
        item.share(everyone=True, org=True)


def share_with_group_only(item, group, attempts: int = 6) -> None:
    """Share `item` with `group` only (not public, not org). The old Item.share() resolves group ids
    through the search index, which lags behind a freshly created group ("Cannot find group with id"),
    so pass the Group object to Item.sharing and retry a few times while the portal catches up."""
    for attempt in range(1, attempts + 1):
        try:
            if hasattr(item, "sharing"):
                item.sharing.sharing_level = "PRIVATE"
                if not any(g.id == group.id for g in item.sharing.groups.list()):
                    if not item.sharing.groups.add(group):
                        raise RuntimeError("sharing.groups.add returned False")
            else:
                item.share(everyone=False, org=False, groups=[group.id])
            return
        except Exception as exc:  # noqa: BLE001
            if attempt == attempts:
                raise
            log(f"  sharing with group failed ({exc}); retrying in {attempt * 5}s…")
            time.sleep(attempt * 5)


def feature_from_geojson(feature: dict, sr_wkid: int) -> dict:
    """GeoJSON Feature (WGS84) → ArcGIS feature in the layer's spatial reference (server reprojects when
    we tag the geometry with wkid 4326, which keeps this script free of projection math)."""
    lon, lat = feature["geometry"]["coordinates"][:2]
    attrs = {k: v for k, v in (feature.get("properties") or {}).items() if v not in ("", None)}
    for date_field in ("submitted_at", "reviewed_at"):
        if isinstance(attrs.get(date_field), str):
            attrs[date_field] = int(time.mktime(time.strptime(attrs[date_field][:19], "%Y-%m-%dT%H:%M:%S")) * 1000)
    return {"attributes": attrs, "geometry": {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}}


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--portal", default="https://www.arcgis.com")
    p.add_argument("--username")
    p.add_argument("--password")
    p.add_argument("--schema", default=str(HERE / "schema.json"))
    p.add_argument("--data", default=str(ROOT / "data" / "arcgis" / "baghdad_pois.geojson"))
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--skip-data", action="store_true")
    p.add_argument("--folder", default=None, help="ArcGIS content folder to create the items in")
    args = p.parse_args()

    schema = load_json(args.schema)
    service_def = schema["service"]
    layer_def = schema["layer"]
    views = schema["views"]
    sr_wkid = service_def["spatialReference"]["wkid"]
    # editFieldsInfo references the editor-tracking fields, so they must exist in the layer's field list,
    # otherwise addToDefinition fails with "Column name 'CreationDate' does not exist".
    efi = layer_def.get("editFieldsInfo") or {}
    present = {f["name"] for f in layer_def["fields"]}
    for key, ftype, length in (("creationDateField", "esriFieldTypeDate", 8), ("creatorField", "esriFieldTypeString", 128),
                               ("editDateField", "esriFieldTypeDate", 8), ("editorField", "esriFieldTypeString", 128)):
        name = efi.get(key)
        if name and name not in present:
            layer_def["fields"].append({"name": name, "type": ftype, "alias": name, "length": length, "nullable": True, "editable": False})

    if args.dry_run:
        log("DRY RUN — nothing will be created. Payloads:")
        print(json.dumps({"create_service": service_def}, indent=2))
        print(json.dumps({"add_to_definition": {"layers": [layer_def]}}, indent=2)[:4000] + "\n…")
        for key, v in views.items():
            print(json.dumps({f"view:{key}": v}, indent=2))
        return 0

    gis = connect(args)
    me = gis.users.me
    log(f"Signed in to {gis.url} as {me.username if me else 'anonymous'}")
    if not me:
        log("ERROR: you must be signed in with an account that can create content (Creator/Publisher role).")
        return 2

    from arcgis.features import FeatureLayerCollection  # noqa: PLC0415

    # ------------------------------------------------------------------ 1. service + layer
    item = find_item(gis, service_def["name"])
    if item:
        log(f"Feature service '{service_def['name']}' already exists ({item.id}); reusing it. Delete it first to recreate.")
    else:
        log(f"Creating hosted feature service '{service_def['name']}'…")
        item = gis.content.create_service(
            name=service_def["name"],
            service_description=service_def["serviceDescription"],
            has_static_data=service_def["hasStaticData"],
            max_record_count=service_def["maxRecordCount"],
            supported_query_formats=service_def["supportedQueryFormats"],
            capabilities=service_def["capabilities"],
            service_type="featureService",
            wkid=sr_wkid,
            item_properties={"title": service_def["name"], "tags": "salam baghdad, poi, tourism", "snippet": service_def["serviceDescription"]},
            folder=args.folder,
        )
    flc = FeatureLayerCollection.fromitem(item)
    if not flc.layers:  # new service, or a previous run stopped before the layer was added
        log("Adding the layer definition (fields, domains, attachments, editor tracking)…")
        result = flc.manager.add_to_definition({"layers": [layer_def]})
        if not result.get("success", True):
            log(f"ERROR add_to_definition: {result}")
            return 3
        log("Enabling editor tracking + ownership-based access control…")
        flc.manager.update_definition({
            "editorTrackingInfo": {"enableEditorTracking": True, "enableOwnershipAccessControl": False, "allowOthersToUpdate": True, "allowOthersToDelete": True, "allowAnonymousToUpdate": False, "allowAnonymousToDelete": False},
        })
    flc = FeatureLayerCollection.fromitem(item)
    layer = flc.layers[0]
    full_url = layer.url
    log(f"Full layer URL: {full_url}")

    # ------------------------------------------------------------------ 2. seed data
    if not args.skip_data:
        existing = layer.query(where="1=1", return_count_only=True)
        if existing:
            log(f"Layer already holds {existing} features — skipping the seed load (use a fresh layer to reload).")
        else:
            geojson = load_json(args.data)
            feats = [feature_from_geojson(f, sr_wkid) for f in geojson["features"]]
            log(f"Loading {len(feats)} features in batches of {BATCH}…")
            for i in range(0, len(feats), BATCH):
                chunk = feats[i : i + BATCH]
                res = layer.edit_features(adds=chunk)
                failed = [r for r in res.get("addResults", []) if not r.get("success")]
                log(f"  {i + len(chunk)}/{len(feats)} added, {len(failed)} failed")
                if failed:
                    log(f"  first failure: {failed[0]}")

    # ------------------------------------------------------------------ 3. views
    all_fields = [f["name"] for f in layer_def["fields"]]  # already includes the editor-tracking fields
    urls = {"full": full_url}
    for key, v in views.items():
        # a view that allows any kind of edit must be created as an updatable view (isUpdatableView);
        # a read-only view rejects editing capabilities with "Invalid definition for 'Capabilities'".
        editable = any(c in v["capabilities"].split(",") for c in ("Create", "Update", "Delete", "Editing"))
        hidden = set(v.get("hiddenFields") or [])
        field_vis = [{"name": n, "visible": n not in hidden} for n in all_fields if n not in ("OBJECTID", "GlobalID")]
        update = {"capabilities": v["capabilities"], "fields": field_vis}
        if v.get("viewDefinitionQuery"):
            update["viewDefinitionQuery"] = v["viewDefinitionQuery"]

        view_item = find_item(gis, v["name"])
        for attempt in (1, 2):
            if view_item:
                log(f"View '{v['name']}' already exists ({view_item.id}); reusing it.")
                reused = True
            else:
                log(f"Creating view '{v['name']}'…")
                view_item = flc.manager.create_view(name=v["name"], capabilities=v["capabilities"], allow_schema_changes=False, updateable=editable)
                reused = False
            log("  waiting for the view layer to be ready…")
            view_flc = wait_for_layers(view_item)
            if not view_flc.layers:  # the async job failed or a previous run stopped half-way: add the layer ourselves
                log("  view has no layer yet — adding it from the source layer…")
                view_flc.manager.add_to_definition({"layers": [{
                    "id": 0,
                    "name": layer.properties["name"],
                    "adminLayerInfo": {"viewLayerDefinition": {"sourceServiceName": service_def["name"], "sourceLayerId": 0, "sourceLayerFields": "*"}},
                }]})
                view_flc = wait_for_layers(view_item, timeout=60)
            if not view_flc.layers:
                log(f"ERROR: view '{v['name']}' still has no layer. Delete the item {view_item.id} in ArcGIS Online and rerun.")
                return 4
            view_layer = view_flc.layers[0]
            log(f"  applying capabilities={v['capabilities']}, hidden fields={sorted(hidden)}")
            try:
                res = view_layer.manager.update_definition(update)
            except Exception as exc:  # noqa: BLE001
                if attempt == 1 and reused and editable and "Capabilities" in str(exc):
                    # an earlier run of this script created this view read-only; a view holds no data of its own
                    log(f"  view {view_item.id} is read-only, so it cannot take editing capabilities — deleting and recreating it as editable…")
                    view_item.delete()
                    view_item = None
                    time.sleep(5)  # let the service name become free again
                    continue
                raise
            if isinstance(res, dict) and res.get("success") is False:
                log(f"  WARNING update_definition: {res}")
            break
        if v.get("sharing") == "everyone":
            share_with_everyone(view_item)
            log("  shared with everyone")
        urls[key] = view_layer.url
        log(f"  URL: {view_layer.url}")

    # ------------------------------------------------------------------ 4. managers group
    # the user's own group list is authoritative; search can lag behind a group created moments ago
    my_groups = (gis.users.me.groups or []) if gis.users.me else []
    groups = [g for g in my_groups if g.title == MANAGERS_GROUP] or [
        g for g in gis.groups.search(f'title:"{MANAGERS_GROUP}"') if g.title == MANAGERS_GROUP
    ]
    group = groups[0] if groups else gis.groups.create(title=MANAGERS_GROUP, tags="salam baghdad", description="Members may review and publish places.", access="private", auto_join=False)
    share_with_group_only(item, group)
    log(f"Full layer shared with group '{MANAGERS_GROUP}' only (add your managers to this group).")

    # ------------------------------------------------------------------ 5. summary
    print("\n# ---- paste into .env ----------------------------------------------")
    print("DATA_MODE=arcgis")
    print(f"ARCGIS_PORTAL_URL={gis.url.rstrip('/')}/sharing/rest" if "arcgis.com" not in gis.url else "ARCGIS_PORTAL_URL=https://www.arcgis.com/sharing/rest")
    print(f"ARCGIS_POI_LAYER_URL={urls['full']}")
    print(f"ARCGIS_PUBLIC_LAYER_URL={urls.get('public', '')}")
    print(f"ARCGIS_SUBMIT_LAYER_URL={urls.get('submit', '')}")
    print("ARCGIS_CLIENT_ID=<register an OAuth app, see docs/ARCGIS_SETUP.md>")
    print("# -------------------------------------------------------------------\n")
    log("Done. Verify in ArcGIS Online: layer fields/domains, view filters, sharing, attachments.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
