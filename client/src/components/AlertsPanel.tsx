import { useState, type FormEvent } from 'react';
import { api, type MarketQuote, type PriceAlert } from '../api/client';
import { formatUsd, timeAgo } from '../format';

interface Props {
  alerts: PriceAlert[];
  coins: MarketQuote[];
  onChange: () => void;
}

/** Smart price alerts: created here or via chat, evaluated by the server on every price poll. */
export function AlertsPanel({ alerts, coins, onChange }: Props) {
  const [asset, setAsset] = useState('bitcoin');
  const [direction, setDirection] = useState<'above' | 'below'>('above');
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.createAlert({ asset, direction, targetPrice: Number(price) });
      setPrice('');
      setError(null);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const act = async (fn: () => Promise<void>) => {
    await fn().catch((err) => setError((err as Error).message));
    onChange();
  };

  return (
    <section className="card alerts">
      <header className="card__header">
        <h2>🔔 Price Alerts</h2>
        <span className="muted small">checked every poll</span>
      </header>
      <form className="alerts__form" onSubmit={submit}>
        <select value={asset} onChange={(e) => setAsset(e.target.value)} aria-label="Asset">
          {coins.map((c) => <option key={c.id} value={c.id}>{c.symbol}</option>)}
        </select>
        <select value={direction} onChange={(e) => setDirection(e.target.value as 'above' | 'below')} aria-label="Direction">
          <option value="above">above</option>
          <option value="below">below</option>
        </select>
        <input type="number" step="any" min="0" placeholder="Price $" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Target price" />
        <button className="btn btn--sm btn--primary" disabled={!price}>Add</button>
      </form>
      {error && <div className="error-banner">{error}</div>}
      <ul className="alerts__list">
        {alerts.length === 0 && <li className="muted">No alerts yet. Create one here or ask the assistant.</li>}
        {alerts.map((a) => (
          <li key={a.id} className={`alert-item alert-item--${a.status}`}>
            <div>
              <b>{a.symbol}</b> {a.direction} {formatUsd(a.targetPrice)}
              <div className="muted small">
                {a.status === 'triggered'
                  ? `🔔 Triggered at ${formatUsd(a.triggeredPrice ?? 0)} · ${timeAgo(a.triggeredAt)}`
                  : `Watching · created ${timeAgo(a.createdAt)}${a.sourceText ? ' via chat' : ''}`}
              </div>
            </div>
            <div className="alert-item__actions">
              {a.status === 'triggered' && <button className="btn btn--sm" onClick={() => act(() => api.dismissAlert(a.id))}>Dismiss</button>}
              <button className="btn btn--sm btn--ghost" onClick={() => act(() => api.deleteAlert(a.id))} aria-label="Delete alert">🗑</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
