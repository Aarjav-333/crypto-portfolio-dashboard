/** Display-only formatting helpers (no business logic). */
export const formatUsd = (n: number, opts: { compact?: boolean } = {}) => {
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 2 : abs >= 1 ? 4 : 6;
  const body = abs.toLocaleString('en-US', {
    minimumFractionDigits: opts.compact ? 0 : 2,
    maximumFractionDigits: opts.compact ? 0 : digits,
  });
  return `${n < 0 ? '-' : ''}$${body}`;
};

export const formatMoney = (n: number) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const formatPct = (n: number, signed = true) => `${signed && n > 0 ? '+' : ''}${n.toFixed(2)}%`;

export const formatQty = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 8 });

export const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');

export const timeAgo = (iso: string | null) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
};
