// Axis-aligned bodies against voxels.
//
// Deliberately plain: no three.js, no renderer, so the player, the bots and the
// tests all run the same collision code. Everything is a box that slides along
// the axes it is not blocked on and steps up one voxel automatically — which is
// what lets anyone walk over rubble as soon as a wall falls down.

const EPS = 1e-3;

/** Does the box centred on (px,pz), standing on py, overlap anything solid? */
export function blocked(world, px, py, pz, r, h) {
  const x0 = Math.floor(px - r + EPS), x1 = Math.floor(px + r - EPS);
  const y0 = Math.floor(py + EPS), y1 = Math.floor(py + h - EPS);
  const z0 = Math.floor(pz - r + EPS), z1 = Math.floor(pz + r - EPS);
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (world.isSolidAt(x, y, z)) return true;
      }
    }
  }
  return false;
}

export function makeBody(x, y, z, { radius = 0.35, height = 1.8, stepHeight = 1.05 } = {}) {
  return {
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    radius, height, stepHeight,
    onGround: false,
    inLiquid: false,
  };
}

/** Shove a body that ended up inside geometry (a wall built on it, say) upward. */
export function unstick(world, b, maxLift = 4) {
  if (!blocked(world, b.pos.x, b.pos.y, b.pos.z, b.radius, b.height)) return false;
  for (let lift = 0.25; lift <= maxLift; lift += 0.25) {
    if (!blocked(world, b.pos.x, b.pos.y + lift, b.pos.z, b.radius, b.height)) {
      b.pos.y += lift;
      if (b.vel.y < 0) b.vel.y = 0;
      return true;
    }
  }
  return false;
}

/**
 * Integrate velocity with collision response.
 * @returns {{hitGround:boolean, impactSpeed:number}} for fall damage
 */
export function moveBody(world, b, dt) {
  const speed = Math.max(Math.abs(b.vel.x), Math.abs(b.vel.y), Math.abs(b.vel.z));
  const steps = Math.max(1, Math.min(8, Math.ceil((speed * dt) / 0.3)));
  const h = dt / steps;
  let hitGround = false;
  let impactSpeed = 0;
  const wasOnGround = b.onGround;
  b.onGround = false;

  for (let s = 0; s < steps; s++) {
    // X, then Z, with an automatic step up a kerb or a pile of rubble.
    for (const axis of ['x', 'z']) {
      const d = b.vel[axis] * h;
      if (d === 0) continue;
      const before = b.pos[axis];
      b.pos[axis] += d;
      if (!blocked(world, b.pos.x, b.pos.y, b.pos.z, b.radius, b.height)) continue;
      let stepped = false;
      if ((wasOnGround || b.onGround) && b.stepHeight > 0) {
        const lift = b.stepHeight;
        if (!blocked(world, b.pos.x, b.pos.y + lift, b.pos.z, b.radius, b.height)) {
          // Settle back down onto whatever the step was.
          let y = b.pos.y + lift;
          while (y > b.pos.y && !blocked(world, b.pos.x, y - 0.05, b.pos.z, b.radius, b.height)) y -= 0.05;
          b.pos.y = y;
          stepped = true;
        }
      }
      if (!stepped) {
        b.pos[axis] = before;
        b.vel[axis] = 0;
      }
    }

    const dy = b.vel.y * h;
    if (dy !== 0) {
      const before = b.pos.y;
      b.pos.y += dy;
      if (blocked(world, b.pos.x, b.pos.y, b.pos.z, b.radius, b.height)) {
        b.pos.y = before;
        if (b.vel.y < 0) {
          b.onGround = true;
          hitGround = true;
          impactSpeed = Math.max(impactSpeed, -b.vel.y);
          // Sit exactly on the surface instead of hovering a fraction above it.
          const foot = Math.floor(b.pos.y);
          if (foot < b.pos.y && !blocked(world, b.pos.x, foot, b.pos.z, b.radius, b.height)) b.pos.y = foot;
        }
        b.vel.y = 0;
      }
    }
  }

  // Ground probe, so walking off a roof registers immediately.
  if (!b.onGround && b.vel.y <= 0) {
    b.onGround = blocked(world, b.pos.x, b.pos.y - 0.06, b.pos.z, b.radius, b.height);
  }
  return { hitGround, impactSpeed };
}
