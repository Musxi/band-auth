type IsolationRecord = [count: number, ariaHidden: string | null, inert: string | null];

const records = new Map<Element, IsolationRecord>();

function restoreAttribute(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/**
 * 隔离弹窗之外的背景节点，多个弹窗共享引用计数并在最后一个弹窗卸载时恢复原值。
 */
function outermostHost(node: Element): Element {
  let current = node;
  for (;;) {
    const getRootNode = (current as Element & { getRootNode?: () => Node }).getRootNode;
    if (typeof getRootNode !== "function") return current;
    const root = getRootNode.call(current) as Node & { host?: Element };
    if (!root || !root.host) return current;
    current = root.host;
  }
}

export function acquireBackgroundIsolation(dialogRoot: Element, doc: Document = document): () => void {
  const isolationRoot = outermostHost(dialogRoot);
  const targets = Array.from(doc.body?.children ?? []).filter(
    (el) => el !== isolationRoot && !el.contains(isolationRoot),
  );
  for (const el of targets) {
    const record = records.get(el);
    if (record) {
      record[0] += 1;
      continue;
    }
    records.set(el, [1, el.getAttribute("aria-hidden"), el.getAttribute("inert")]);
    el.setAttribute("aria-hidden", "true");
    el.setAttribute("inert", "");
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const el of targets) {
      const record = records.get(el);
      if (!record || --record[0] > 0) continue;
      records.delete(el);
      restoreAttribute(el, "aria-hidden", record[1]);
      restoreAttribute(el, "inert", record[2]);
    }
  };
}
