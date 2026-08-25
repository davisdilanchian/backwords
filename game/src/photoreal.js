// Google Photorealistic 3D Tiles, moved into the game's local frame.
//
// What this is and is not: the tiles are Google's photogrammetry mesh, streamed
// and displayed as they come. Google's Map Tiles API policies allow displaying
// them and overlaying your own 3D objects, and forbid extracting, tracing or
// otherwise deriving geometry from them — so nothing here reads the mesh back,
// voxelises it, or caches it. It is scenery, not level geometry.
//
// Needs a Google Maps Platform API key with the Map Tiles API enabled. The key
// is the user's, is kept in their browser, and is never committed.

import * as THREE from '../vendor/three.module.min.js';
import { TilesRenderer } from '../vendor/3d-tiles-renderer/index.js';
import {
  GoogleCloudAuthPlugin,
  GLTFExtensionsPlugin,
  TileCompressionPlugin,
} from '../vendor/3d-tiles-renderer/index.plugins.js';
import { DRACOLoader } from '../vendor/three-addons/loaders/DRACOLoader.js';
import { ecefToLocalMatrix } from './geo.js';

export const TILES_HELP =
  'Enable the "Map Tiles API" in a Google Cloud project and create an API key: ' +
  'console.cloud.google.com → APIs & Services → Credentials.';

/**
 * A streaming photorealistic mesh anchored so that (lat, lon) sits at the
 * origin with the game's axes: +X east, +Y up, +Z south.
 */
export class PhotorealTiles {
  /**
   * @param {{apiToken:string, lat:number, lon:number, height?:number,
   *   renderer:THREE.WebGLRenderer, camera:THREE.Camera, errorTarget?:number,
   *   onStatus?:(text:string)=>void, onError?:(err:Error)=>void}} options
   */
  constructor({ apiToken, lat, lon, height = 0, renderer, camera, errorTarget = 16, onStatus = () => {}, onError = () => {} }) {
    this.onStatus = onStatus;
    this.onError = onError;
    this.loaded = 0;
    this.failed = false;

    const draco = new DRACOLoader();
    draco.setDecoderPath('./vendor/draco/');
    draco.setDecoderConfig({ type: 'wasm' });
    this.draco = draco;

    const tiles = new TilesRenderer();
    tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken, autoRefreshToken: true }));
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    tiles.registerPlugin(new TileCompressionPlugin());
    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    // How much screen-space error to tolerate before fetching finer tiles.
    // Lower is sharper and much heavier; 16 is about what Google's own viewer uses.
    tiles.errorTarget = errorTarget;

    // ECEF -> local. The mesh is 6,378 km from the origin of its own frame, so
    // this has to be exact: a metre of error here is a metre of misalignment
    // between the photoreal city and the voxel city.
    tiles.group.matrixAutoUpdate = false;
    tiles.group.matrix.set(...ecefToLocalMatrix(lat, lon, height));
    tiles.group.matrixWorldNeedsUpdate = true;

    tiles.addEventListener('load-error', (e) => {
      if (this.failed) return;
      this.failed = true;
      const message = (e && e.error && e.error.message) || 'the tile server refused the request';
      this.onError(new Error(`Photorealistic tiles: ${message}`));
    });
    tiles.addEventListener('load-model', () => {
      this.loaded++;
      if (this.loaded === 1) this.onStatus('Streaming Google photorealistic tiles');
    });

    this.tiles = tiles;
    this.group = tiles.group;
    this.camera = camera;
    this.renderer = renderer;
  }

  /** Attribution strings Google requires to be on screen while tiles show. */
  attributions() {
    const out = this.tiles.getAttributions ? this.tiles.getAttributions([]) : [];
    return out.map((a) => a.value).filter(Boolean);
  }

  update() {
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.tiles.update();
  }

  dispose() {
    this.tiles.dispose();
    this.draco.dispose();
  }
}

/** Where a viewer should start: a little above the ground, looking at the middle. */
export function defaultView(radius) {
  return { position: [0, Math.max(90, radius * 0.9), radius * 1.15], target: [0, 20, 0] };
}
