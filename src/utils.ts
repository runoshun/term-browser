export function fitText(text: string, width: number): string {
  if (width > 3 && text.length > width) {
    return `${text.slice(0, width - 3)}...`;
  }
  return text;
}

export function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function validateStringArrayProperty(
  record: Record<string, unknown>,
  property: string,
  label: string,
): void {
  if (!(property in record)) return;

  const value = record[property];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${label}.${property} must be an array of strings`);
  }
}

export function toPositiveInteger(value: unknown): number {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

export function isPositiveInteger(value: unknown): boolean {
  return toPositiveInteger(value) > 0;
}
