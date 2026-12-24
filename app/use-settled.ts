import { useEffect, useState } from 'react';

/** `value` once it has stayed the same for a moment, and `null` until then: a question goes out when typing stops, not at every key. */
export function useSettled(value: string | null, wait = 400): string | null {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, settled, wait]);
  return value === settled ? settled : null;
}
