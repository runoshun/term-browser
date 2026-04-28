/**
 * @typedef {string} PointTargetInput Coordinate target in "x,y" or "x y" form.
 *
 * @typedef {object} PointTarget
 * @property {number} x Viewport x coordinate in CSS pixels.
 * @property {number} y Viewport y coordinate in CSS pixels.
 */

/**
 * @param {PointTargetInput} target
 * @returns {PointTarget|undefined}
 */
export function parsePointTarget(target) {
  const match = String(target)
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)(?:,|\s+)(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
  };
}
