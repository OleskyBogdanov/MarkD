import { useCallback, useEffect, useRef, useState } from 'react';
import { maxDiscountBps } from '@/shared/warehouse';
import { parseDiscount } from './catalog';

type Attempt = { requestId: string; basisPoints: number };

export function useDiscount(manager: boolean) {
  const [text, setText] = useState('0');
  const [failed, setFailed] = useState<Attempt[]>([]);
  const pending = useRef<Attempt | null>(null);
  const session = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const parsed = parseDiscount(text);
  const invalid = parsed === null || parsed > maxDiscountBps;

  async function report(attempt: Attempt) {
    const owner = session.current;
    const result = await window.desktop.warehouse({ action: 'reportDiscount', ...attempt }).catch(() => null);
    if (!result?.saved && owner === session.current) setFailed(previous => [...previous, attempt]);
  }

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const attempt = pending.current;
    pending.current = null;
    if (attempt) void report(attempt);
  }, []);

  // A fast correction, closing the dialog or switching tabs must not swallow a report.
  useEffect(() => flush, [flush]);

  function change(next: string) {
    setText(next);
    const basisPoints = parseDiscount(next);
    if (manager && basisPoints !== null && basisPoints > maxDiscountBps) {
      if (basisPoints === parsed) return;
      window.clearTimeout(timer.current);
      pending.current = { requestId: crypto.randomUUID(), basisPoints };
      timer.current = window.setTimeout(flush, 500);
    } else flush();
  }

  const reset = useCallback(() => {
    flush();
    session.current++;
    setText('0');
    setFailed([]);
  }, [flush]);

  return {
    text, change, invalid, basisPoints: invalid ? 0 : parsed,
    error: parsed === null ? 'Введите скидку от 0 до 5% с точностью до сотых.'
      : invalid ? 'Максимальная скидка — 5%. Уменьшите её, чтобы добавить позиции в КП.' : '',
    finish() {
      flush();
      if (!invalid) setText(String(parsed / 100).replace('.', ','));
    },
    reset,
    retry: failed.length ? () => {
      setFailed([]);
      for (const attempt of failed) void report(attempt);
    } : undefined
  };
}
