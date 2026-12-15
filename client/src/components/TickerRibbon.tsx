import type { MarketQuote } from '../api/client';
import { formatPct, formatUsd } from '../format';

interface Props {
  quotes: MarketQuote[];
  onSelect: (coinId: string) => void;
}

/** Market Watchlist: an infinitely scrolling ribbon of live prices with green/red indicators. */
export function TickerRibbon({ quotes, onSelect }: Props) {
  if (!quotes.length) return <div className="ticker ticker--empty">Loading market prices…</div>;
  const items = [...quotes, ...quotes]; // duplicated so the CSS marquee loops seamlessly
  return (
    <div className="ticker" aria-label="Live market prices">
      <div className="ticker__track">
        {items.map((q, i) => (
          <button key={`${q.id}-${i}`} className={`ticker__item tick-${q.tickDirection}`} onClick={() => onSelect(q.id)} title={`Open ${q.name} chart`}>
            {q.image && <img src={q.image} alt="" width={18} height={18} />}
            <span className="ticker__symbol">{q.symbol}</span>
            <span className="ticker__price">{formatUsd(q.priceUsd)}</span>
            <span className={`ticker__change ${q.direction}`}>
              {q.direction === 'up' ? '▲' : q.direction === 'down' ? '▼' : '■'} {formatPct(q.change24hPct)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
