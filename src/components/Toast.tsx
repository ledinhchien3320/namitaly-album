import { useCallback, useEffect, useState } from "react";

/** One polite live region; the latest message replaces the last. */
export function useToast() {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setText(""), 2600);
    return () => clearTimeout(t);
  }, [text]);
  const show = useCallback((t: string) => { setText(""); requestAnimationFrame(() => setText(t)); }, []);
  const node = (
    <div className="toast" role="status" aria-live="polite" data-open={text ? "" : undefined}>{text}</div>
  );
  return { show, node };
}
