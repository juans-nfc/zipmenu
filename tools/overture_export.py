#!/usr/bin/env python3
"""Export restaurants from the Overture Maps Places dataset to a CSV that `src/import-places.js` can load.

Run it on any computer with Python (the ZipMenu server is fine). It reads the dataset straight from Overture's public
storage, so it needs internet access and a few hundred MB of free memory, not the whole 8+ GB download.

  pip install duckdb
  python3 tools/overture_export.py                       # Washington + Oregon, latest release -> places-wa-or.csv
  python3 tools/overture_export.py --states WA           # just one state
  python3 tools/overture_export.py --list-categories     # which categories exist (use this to check the filter)
  python3 tools/overture_export.py --release 2026-12-16.0

Overture Places is published under CDLA Permissive 2.0 and Apache 2.0 (per source). See /data-sources on the site.
"""
import argparse, json, sys, urllib.request

def latest_release():
    # Overture's catalog names the newest release; docs say not to hard-code a date
    with urllib.request.urlopen('https://stac.overturemaps.org/catalog.json', timeout=30) as r:
        return json.load(r)['latest']

# Broad on purpose: src/import-places.js does the careful filtering (and is easy to change without re-downloading)
FOOD = ("%restaurant%", "%diner%", "%eatery%", "%pizz%", "%food_truck%", "%cafe%", "%coffee%", "%bakery%", "%bistro%",
        "%grill%", "%taqueria%", "%bbq%", "%barbecue%", "%burger%", "%sandwich%", "%deli%", "%buffet%", "%steakhouse%",
        "%sushi%", "%noodle%", "%taco%", "%brewery%", "%gastropub%", "%pub%", "%tavern%", "%ice_cream%", "%donut%")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--release'); ap.add_argument('--states', default='WA,OR'); ap.add_argument('--out', default='places-wa-or.csv')
    ap.add_argument('--list-categories', action='store_true')
    ap.add_argument('--source', help='read a local parquet file/glob instead of Overture\'s storage (for testing or a manual download)')
    a = ap.parse_args()
    try: import duckdb
    except ImportError: sys.exit('Install DuckDB first:  pip install duckdb')
    rel = a.release or ('local' if a.source else latest_release())
    states = [s.strip().upper() for s in a.states.split(',') if s.strip()]
    print(f'Overture release {rel}; states {states}', file=sys.stderr)
    con = duckdb.connect()
    if a.source: src = f"read_parquet('{a.source}')"
    else:
        con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        src = f"read_parquet('s3://overturemaps-us-west-2/release/{rel}/theme=places/type=place/*', hive_partitioning=1)"
    inlist = ','.join("'%s'" % s.replace("'", '') for s in states)
    # Overture writes the region as 'US-WA' for most records and 'WA' for some, so accept both
    inlist2 = inlist + ',' + ','.join("'US-%s'" % s.replace("'", '') for s in states)
    where = f"addresses[1].country = 'US' AND addresses[1].region IN ({inlist2})"
    if a.list_categories:
        for row in con.execute(f"SELECT taxonomy.primary c, count(*) n FROM {src} WHERE {where} GROUP BY 1 ORDER BY 2 DESC LIMIT 400").fetchall():
            print(f'{row[1]:>8}  {row[0]}')
        return
    like = ' OR '.join(f"taxonomy.primary ILIKE '{p}'" for p in FOOD)
    sql = f"""
      COPY (
        SELECT id, names.primary AS name, taxonomy.primary AS category, array_to_string(taxonomy.hierarchy, '>') AS hierarchy,
               basic_category, round(confidence, 3) AS confidence, phones[1] AS phone, websites[1] AS website,
               addresses[1].freeform AS address, addresses[1].locality AS city, regexp_replace(addresses[1].region, '^US-', '') AS state,
               addresses[1].postcode AS zip, round(bbox.ymin, 6) AS lat, round(bbox.xmin, 6) AS lng,
               brand.names.primary AS brand, operating_status AS status
        FROM {src}
        WHERE {where} AND ({like} OR list_contains(taxonomy.hierarchy, 'restaurant'))
      ) TO '{a.out}' (HEADER, DELIMITER ',')"""
    con.execute(sql)
    n = con.execute(f"SELECT count(*) FROM read_csv('{a.out}')").fetchone()[0]
    print(f'Wrote {n} places to {a.out}. Next: copy it into the app container and run  node src/import-places.js <file> --dry-run  (see README)', file=sys.stderr)

if __name__ == '__main__':
    main()
