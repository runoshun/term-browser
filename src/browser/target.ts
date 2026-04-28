export type PointTargetInput = string;

export type PointTarget = {
  x: number;
  y: number;
};

export function parsePointTarget(target: PointTargetInput): PointTarget | undefined {
  const match = String(target)
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)(?:,|\s+)(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
  };
}
