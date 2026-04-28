/**
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
export function fitText(text, width) {
  if (width > 3 && text.length > width) {
    return `${text.slice(0, width - 3)}...`;
  }
  return text;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function formatValue(value) {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {Record<string, unknown>} record
 * @param {string} property
 * @param {string} label
 * @returns {void}
 */
export function validateStringArrayProperty(record, property, label) {
  if (!(property in record)) return;

  const value = record[property];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${label}.${property} must be an array of strings`);
  }
}

/**
 * @param {unknown} value
 * @returns {number} Positive integer value, or 0 when invalid.
 */
export function toPositiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPositiveInteger(value) {
  return toPositiveInteger(value) > 0;
}
