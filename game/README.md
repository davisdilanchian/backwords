# Terrain FPS

A first-person shooter whose level is a square kilometre of the real world, cut
into one-metre voxels, all of which can be destroyed.

You pick the place on Google Maps or Apple Maps, paste the link, and drop in.
The streets, water, parks, walls, trees and every building come out of
OpenStreetMap; the game extrudes them into a solid voxel grid, meshes it, and
then lets you take it apart with a rifle, a shotgun, a rocket launcher, bouncing
charges and a mining tool.

    cd game
    npm run serve          # or any static server; ES modules need http://
    open http://localhost:8080/index.html

There is no build step and no runtime download — three.js is vendored in
`vendor/`. Served straight from GitHub Pages it works as-is at `/game/`.

## Google's photorealistic 3D, and Apple's

`compare.html` puts Google's Photorealistic 3D Tiles and the destructible voxel
build of the same place side by side, through one camera, with a divider you
drag to wipe between them. Bring your own Google Maps API key (Map Tiles API
enabled); it is kept in your browser and never committed.

The short version of the investigation is in **[PHOTOREAL.md](PHOTOREAL.md)**:
Apple's 3D cities cannot be obtained at all — they render only inside Apple's
own MapKit view — while Google will sell you the mesh but forbids deriving
geometry from it, which is precisely what voxelising for destruction is. So
Google's mesh can be the scenery and not the level. The two coordinate frames
line up to the centimetre either way (`ecefToLocalMatrix`), which is what makes
a photoreal backdrop around a destructible arena possible.

## About the map data

**Geometry is OpenStreetMap, under the ODbL** — the attribution is on screen the
whole time you play. Google's and Apple's map tiles, imagery and photorealistic
3D meshes are licensed for display inside their own viewers and their terms do
not allow deriving a destructible game level from them, so none of it is
fetched or used. The link you paste is only a *place picker*: the coordinate is
pulled out of the URL and everything else comes from Overpass.

Accepted inputs:

| Source | Example |
| --- | --- |
| Google Maps URL | `https://www.google.com/maps/@40.7061,-74.0087,17z` |
| Google place URL | `.../maps/place/…/@40.7061,-74.0087,18z/data=…!3d40.71!4d-74.01` |
| Apple Maps URL | `https://maps.apple.com/?ll=51.5007,-0.1246&z=18` |
| OpenStreetMap URL | `https://www.openstreetmap.org/#map=18/48.85837/2.29448` |
| Plain coordinates | `40.7061, -74.0087` |

Shortened `maps.app.goo.gl` links cannot be expanded from a browser (no CORS on
the redirect); open one first and copy the full URL. The zoom level in the link
picks a sensible starting map size. Responses are cached in `localStorage`, so
replaying a place is instant and works offline afterwards. You can also drag an
Overpass API JSON export onto the page, and if Overpass is unreachable there is
a procedurally generated city to play instead.

## How it works

    geo.js        map links and lat/lon -> a local metric frame (+X east, +Z south),
                  and ECEF -> that frame, for georeferenced 3D Tiles
    photoreal.js  Google Photorealistic 3D Tiles, anchored in the local frame
    compare.js    the side-by-side viewer
    mapsource.js  the OSM fetch and the cache both pages share
    overpass.js   Overpass query, mirror fallback, tags -> areas / lines / points
    citygen.js    a seeded procedural city in the same shape, for offline and tests
    voxelize.js   scanline-rasterises all of that into the grid
    world.js      chunked voxel storage, DDA raycast, sphere and capsule carving
    mesher.js     greedy meshing with per-vertex ambient occlusion
    physics.js    AABB-vs-voxel movement with automatic step-up
    player.js     controls, health, fall damage
    weapons.js    hitscan and projectile weapons, blasts, self-damage
    enemies.js    bots that use the same physics you do
    fx.js         debris, tracers, blasts    renderer.js  scene and chunk meshes
    sfx.js        synthesised sound          hud.js       HUD and minimap
    main.js       menu, loading, frame loop

**Storage.** 32³ chunks of `Uint8Array`, allocated only when something is
written into them; a 320 m map is 320×96×320 voxels of which the great majority
is sky. A per-column height map is maintained on every write for the minimap,
spawn finding and the AI.

**Destruction.** Weapons carry a *carve radius* and a *carve power*, and every
material has a *toughness*. Power falls off to the rim of the blast, so a rocket
clears glass out to its full radius while only chipping the brick it grazes, and
rifle rounds do nothing at all to steel. Craters are shaped by what was in them.
The voxels that were removed are handed back to the effects system and thrown
outward as debris in their own material's colour.

**Meshing.** Faces merge greedily when they agree on material *and* on all four
ambient-occlusion corners, which cuts a chunk from ~200k triangles to ~2k while
keeping the contact shadows. Chunk seams are meshed by exactly one side. After
an explosion the dirty chunks are re-meshed on a per-frame time budget, so a
rocket costs a few milliseconds spread over a few frames rather than a hitch.

**Buildings** are hollow: a shell of walls with a window band per storey, a floor
slab every storey, a flat roof and a parapet. So you can blow a doorway, fight
through rooms, and take a rooftop. Bots run the same collision code the player
does, which means they fall into your craters and have to climb your rubble.

## Tests

    npm test               # 75 unit tests, no dependencies
    npm run test:browser   # the game, end-to-end in headless Chromium
    npm run test:compare   # the comparison page, against a mock tile server

The unit suite covers URL parsing and projection, voxel storage and raycasting,
carve behaviour per material, greedy meshing (winding, seams, AO, water),
Overpass parsing including multipolygon relations, rasterisation, physics,
weapons, bots, and a robustness pass over deliberately malformed OSM data.

The browser test builds a level, checks it renders, walks the player with real
key handling, fires rockets, and confirms the damage reached both the voxel data
and the meshes. It writes screenshots to `.artifacts/`.

The comparison page is tested against a mock `tile.googleapis.com`: API key →
session token → tileset traversal → glTF decode → placement, with the loaded
mesh asserted to arrive at the exact spot the voxel frame predicts.

The live Overpass and Google endpoints are exercised against fixtures and mocks,
not against the real services — one because it is a shared free service, the
other because it is billable.

## Known limitations

- **The ground is flat.** There is no elevation model, so hills are not
  modelled and bridges become causeways. Tunnels are skipped.
- **Buildings are box extrusions.** OSM knows a footprint and a height; roof
  shapes, `building:part` detail and interior layout are invented.
- **Nothing collapses.** Cut a wall out from under a roof and the roof stays
  up. Structural support would need a connectivity pass per building.
- **Overpass is a shared free service.** Big maps at busy times can be slow or
  rate-limited; the game tries three mirrors and then offers the generated city.
