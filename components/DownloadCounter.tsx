'use client';

import { useEffect, useState } from 'react';
import { Text } from '@astryxdesign/core/Text';

export const DOWNLOAD_COUNT_KEY = 'forgemyai.downloadCount';

export function readDownloadCount(): number {
  if (typeof window === 'undefined') return 0;
  const value = Number(window.localStorage.getItem(DOWNLOAD_COUNT_KEY) ?? '0');
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function bumpDownloadCount(): number {
  if (typeof window === 'undefined') return 0;
  const next = readDownloadCount() + 1;
  window.localStorage.setItem(DOWNLOAD_COUNT_KEY, String(next));
  return next;
}

export function DownloadCounter() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    setCount(readDownloadCount());
    const onStorage = () => setCount(readDownloadCount());
    window.addEventListener('storage', onStorage);
    window.addEventListener('forgemyai:downloads', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('forgemyai:downloads', onStorage);
    };
  }, []);

  // This counter lives in localStorage, so it only ever counts THIS browser's
  // downloads. Label it honestly instead of implying a global total.
  if (count === null) return <Text color="secondary" justify="center">Your downloads: 0</Text>;
  return (
    <Text color="secondary" justify="center">
      Your downloads: {count}
    </Text>
  );
}
