# Google vs Apple 3D maps — what you can actually build on

Short version: **Google is the only one of the two you can use, and it is also
the more realistic of the two as *data*. But its licence forbids exactly the
thing this game does to terrain.** That is not a detail you can design around
later, so it is worth being precise about.

## Apple

Apple Maps has a genuinely beautiful 3D city rendering — the "Detailed City
Experience", with hand-modelled landmarks, real road markings, trees and
elevation. It covers roughly 25–30 metros (San Francisco Bay Area, LA, New
York, London, Paris, Berlin, Sydney, Toronto, Rome and Naples were the most
recent additions, in 2026).

The problem is that it is not data you can obtain. It renders **inside Apple's
own MapKit view**, on Apple platforms. There is no tile endpoint, no mesh
export, no glTF, no "give me the geometry" call — MapKit hands you a map view,
not a model, and MapKit JS on the web does not render the 3D city experience at
all. You cannot put it in a physics engine, you cannot collide with it, and you
certainly cannot destroy it. For a browser FPS it is a non-starter, however good
it looks in the Maps app.

## Google

Google sells the mesh: **Photorealistic 3D Tiles**, the same source Google Earth
draws, streamed as OGC 3D Tiles (glTF, Draco-compressed) from
`tile.googleapis.com`. Coverage is around **2,500 cities in ~49 countries**, and
it drops into three.js, Cesium, Unreal and Unity. That is real, usable, global
photogrammetry, and it is what this repo now loads.

**How realistic is it, honestly.** It is aerial photogrammetry: a single skin
stretched over everything, textured from ~7–15 cm imagery. From 100 m up it is
spectacular and unmistakably the real place. At eye level — where an FPS is
played — it is at its worst: facades the aircraft only saw obliquely are smeared,
thin things (railings, poles, wires, street furniture) melt into blobs, parked
cars are fused into the tarmac, trees are green clouds, and there are no
interiors, no undersides, no separable objects. It is one continuous mesh, not
buildings.

**What the licence allows.** Google's Map Tiles API policies are explicit:

> You may overlay your own 3D objects on Photorealistic 3D Tiles as long as the
> 3D objects aren't extracted, traced, or otherwise derived by hand or machine
> from Photorealistic 3D Tiles.

and the general Maps Platform content rules prohibit creating content from Maps
content — including building 3D models from imagery — plus caching beyond the
permitted window, and they require Google's attribution on screen.

Voxelising the mesh so it can be blown up is "deriving geometry by machine".
So the photoreal mesh can be **scenery**, and it cannot be **the level**.

Cost, as of the last check: Photorealistic 3D Tiles is an Enterprise SKU at
roughly **$6 per 1,000 root-tile requests** (a session-like unit) with about
1,000 free per month — verify against the current pricing page before shipping
anything, since Google restructured Maps billing in 2025.

## So which is more realistic?

| | Google Photorealistic 3D Tiles | Apple Detailed City Experience |
| --- | --- | --- |
| What it is | photogrammetry mesh + aerial texture | hand-modelled landmarks + generalised buildings |
| Coverage | ~2,500 cities, ~49 countries | ~25–30 metros |
| Realism from the air | very high — it is the real place | high, but stylised and cleaner than reality |
| Realism at eye level | mediocre — smeared facades, melted detail | better looking, but not photographic |
| Can you get the geometry? | **yes**, glTF over HTTP | **no**, none, at any price |
| Can you deform it? | no — licence forbids derived geometry | n/a |
| Cost | ~$6 / 1,000 sessions | n/a |

Google, then — with the caveat that "realistic" and "destructible" cannot be the
same surface if the data is Google's.

## The three ways to build this

1. **Photoreal backdrop + voxel arena.** Google's mesh for the world you look
   at, our OSM voxels for the block you fight in. Legal, and the two now line up
   to the centimetre (`ecefToLocalMatrix` in `src/geo.js`, verified in the
   tests). The seam is the catch: destroy a voxel building and its photoreal
   twin is still standing behind it, so the playable box has to be visibly
   carved out of the tiles rather than sitting inside them.
2. **Open photorealistic data, voxelised.** Where a city publishes its own 3D
   model you can do the thing Google forbids. Japan's Project PLATEAU covers
   ~250 cities with textured CityGML under an open licence; Helsinki, Zurich,
   the Netherlands (3D BAG), the German states (LoD2), France (IGN) and many US
   cities publish similar. Patchy coverage, far better fidelity than OSM
   extrusions, and fully destructible.
3. **Stay on OSM and spend the effort on looks.** Roof shapes, facade textures
   from tags, real terrain from open DEMs. Worst realism ceiling, best coverage,
   no licence questions, everything destructible.

## What is in the repo now

`compare.html` — the same place, the same camera, Google's photoreal mesh on one
side and the destructible voxel build on the other, with a divider you drag to
wipe between them. Paste a maps link, paste your own Google API key (kept in
your browser, never committed), and judge the difference at flyover height and
at street level with `F` and `G`.

The tiles path is exercised in `test/compare.mjs` against a mock tile server:
key → session → tileset → glTF → placement, with the mesh asserted to land where
the voxel frame says it should. What is *not* tested here is Google's live
service — that needs a billable key.

Sources: [Photorealistic 3D Tiles overview](https://developers.google.com/maps/documentation/tile/3d-tiles-overview),
[Map Tiles API policies](https://developers.google.com/maps/documentation/tile/policies),
[Maps Platform terms](https://cloud.google.com/maps-platform/terms),
[Map Tiles usage and billing](https://developers.google.com/maps/documentation/tile/usage-and-billing),
[Apple MapKit](https://developer.apple.com/maps),
[Detailed City Experience](https://en.wikipedia.org/wiki/Detailed_City_Experience),
[Project PLATEAU](https://www.mlit.go.jp/plateau/en/).
