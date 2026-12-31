export const tokenKey = 'waqf_token';
export function getToken(): string { return localStorage.getItem(tokenKey) || ''; }
export function setToken(t: string): void {
  if (t) localStorage.setItem(tokenKey, t); else localStorage.removeItem(tokenKey);
}
export async function api<T = Record<string, unknown>>(
  path: string, opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(data.error || `خطأ ${res.status}`));
  return data as T;
}
export async function downloadCsv(path: string, filename: string): Promise<void> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error('تعذّر تنزيل التقرير');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
export const fmt = (minor: number, currency = 'ILS'): string =>
  `${(Number(minor || 0) / 100).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'ILS' ? '₪' : currency}`;
export const toMinor = (major: string): number => Math.round((parseFloat(major) || 0) * 100);
export const toMajor = (minor: number): string => String((Number(minor || 0) / 100));
