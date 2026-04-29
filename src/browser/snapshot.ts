export type SnapshotEvaluationOptions = {
  boxes: boolean;
  depth: number | undefined;
  target: string;
};

export type SnapshotRef = {
  ref: string;
  selector: string;
};

export type SnapshotResult = {
  refs: SnapshotRef[];
  text: string;
};

export function createSnapshot({
  target,
  depth,
  boxes,
}: SnapshotEvaluationOptions): SnapshotResult {
  const root = target ? document.querySelector(target) : document.body || document.documentElement;
  if (!root) {
    return {
      refs: [],
      text: `No element matches ${target}`,
    };
  }

  const refs: SnapshotRef[] = [];
  const lines: string[] = [];
  const maxDepth = Number.isInteger(depth) && depth >= 0 ? depth : 8;
  let refIndex = 1;

  const escapeCss = (value: string): string => {
    if (globalThis.CSS?.escape) return globalThis.CSS.escape(value);
    return String(value).replace(/["\\#.:,[\]>+~*'=()\s]/g, "\\$&");
  };

  const nthOfTypeIndex = (element: Element): number => {
    const parent = element.parentElement;
    if (!parent) return 0;

    let index = 0;
    let count = 0;
    for (const child of parent.children) {
      if (child.localName !== element.localName) continue;
      count += 1;
      if (child === element) index = count;
    }
    return count > 1 ? index : 0;
  };

  const selectorFor = (element: Element): string => {
    if (element.id) return `#${escapeCss(element.id)}`;
    const parts = [];
    let current = element;
    while (
      current &&
      current.nodeType === Node.ELEMENT_NODE &&
      current !== document.documentElement
    ) {
      let part = current.localName.toLowerCase();
      const parent = current.parentElement;
      if (parent) {
        const index = nthOfTypeIndex(current);
        if (index > 0) part += `:nth-of-type(${index})`;
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(" > ");
  };

  const normalize = (value: unknown, limit = 100): string =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, limit);
  const isVisible = (element: Element): boolean => {
    if (!(element instanceof Element)) return false;
    if (element === document.body || element === document.documentElement) return true;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const roleFor = (element: Element): string => {
    const explicit = normalize(element.getAttribute("role"), 40).split(" ")[0];
    if (explicit) return explicit;
    const tag = element.localName.toLowerCase();
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "button") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "img") return "img";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "input") {
      const type = (element.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "button" || type === "submit" || type === "reset") return "button";
      if (type === "range") return "slider";
      return "textbox";
    }
    return "";
  };

  const labelledByText = (element: Element): string => {
    const id = element.getAttribute("aria-labelledby");
    if (!id) return "";
    return normalize(
      id
        .split(/\s+/)
        .map((part) => document.getElementById(part)?.textContent || "")
        .join(" "),
    );
  };

  const nameFor = (element: Element): string => {
    const tag = element.localName.toLowerCase();
    const inputValue = element instanceof HTMLInputElement ? element.value : "";
    return normalize(
      element.getAttribute("aria-label") ||
        labelledByText(element) ||
        element.getAttribute("alt") ||
        element.getAttribute("title") ||
        element.getAttribute("placeholder") ||
        (tag === "input" ? inputValue : "") ||
        (element as HTMLElement).innerText ||
        element.textContent,
    );
  };

  const interesting = (element: Element, role: string, name: string): boolean => {
    if (!role) return false;
    if (["button", "link", "textbox", "checkbox", "radio", "combobox", "slider"].includes(role))
      return true;
    if (["heading", "img"].includes(role) && name) return true;
    return element.hasAttribute("aria-label") || element.hasAttribute("aria-labelledby");
  };

  const mayBeInteresting = (element: Element, role: string): boolean => {
    if (!role) return false;
    if (
      [
        "button",
        "link",
        "textbox",
        "checkbox",
        "radio",
        "combobox",
        "slider",
        "heading",
        "img",
      ].includes(role)
    )
      return true;
    return element.hasAttribute("aria-label") || element.hasAttribute("aria-labelledby");
  };

  const attributesFor = (element: Element, role: string): string[] => {
    const attrs: string[] = [];
    if (role === "heading") {
      const level =
        element.localName.match(/^h([1-6])$/)?.[1] || element.getAttribute("aria-level");
      if (level) attrs.push(`level=${level}`);
    }
    if ("disabled" in element && Boolean(element.disabled)) attrs.push("disabled=true");
    if (element.getAttribute("aria-disabled") === "true") attrs.push("disabled=true");
    if ("checked" in element) attrs.push(`checked=${element.checked ? "true" : "false"}`);
    if ("value" in element && element.value && !["button", "checkbox", "radio"].includes(role)) {
      attrs.push(`value="${normalize(element.value, 40)}"`);
    }
    if (boxes) {
      const rect = element.getBoundingClientRect();
      attrs.push(
        `box=${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}`,
      );
    }
    return attrs;
  };

  const visit = (element: Element, level: number): void => {
    if (level > maxDepth || !isVisible(element)) return;
    const role = roleFor(element);
    const name = mayBeInteresting(element, role) ? nameFor(element) : "";
    if (interesting(element, role, name)) {
      const ref = `e${refIndex++}`;
      const attrs = [`ref=${ref}`, ...attributesFor(element, role)];
      const label = name ? ` "${name.replace(/"/g, '\\"')}"` : "";
      lines.push(`${"  ".repeat(level)}- ${role}${label} [${attrs.join(" ")}]`);
      refs.push({ ref, selector: selectorFor(element) });
    }
    for (const child of element.children) {
      visit(child, level + 1);
    }
  };

  visit(root, 0);
  return {
    refs,
    text: lines.length ? lines.join("\n") : "Snapshot is empty.",
  };
}
