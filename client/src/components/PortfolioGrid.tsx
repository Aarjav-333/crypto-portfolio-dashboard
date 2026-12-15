import type { Portfolio } from '../api/client';
import { formatMoney, formatPct, formatQty, formatUsd, tone } from '../format';

interface Props {
  portfolio: Portfolio | null;
  onRebalance: () => void;
  onSelectCoin: (coinId: string) => void;
}

/** Summary strip + responsive grid of Portfolio Cards. */
export function PortfolioGrid({ portfolio, onRebalance, onSelectCoin }: Props) {
  if (!portfolio) return <section className="card">Loading portfolio…</section>;
  const { totals, positions } = portfolio;

  return (
    <section className="portfolio">
      <div className="summary">
        <div className="summary__item summary__item--hero">
          <span className="label">Net worth</span>
          <span className="value">{formatMoney(totals.netWorthUsd)}</span>
          <span className={`badge ${tone(totals.dayChangePct)}`}>{formatPct(totals.dayChangePct)} · {formatMoney(totals.dayChangeUsd)} 24h</span>
        </div>
        <div className="summary__item">
          <span className="label">Total P&amp;L</span>
          <span className={`value ${tone(totals.pnlUsd)}`}>{formatMoney(totals.pnlUsd)}</span>
          <span className={`badge ${tone(totals.pnlPct)}`}>{formatPct(totals.pnlPct)}</span>
        </div>
        <div className="summary__item">
          <span className="label">Cost basis</span>
          <span className="value">{formatMoney(totals.costBasisUsd)}</span>
          <span className="muted">{totals.assetCount} assets</span>
          {totals.unpricedSymbols?.length > 0 && (
            <span className="muted small">Excludes {totals.unpricedSymbols.join(', ')} (no live price yet)</span>
          )}
        </div>
        <div className="summary__item">
          <span className="label">Best / worst</span>
          <span className="value value--sm">
            {totals.bestPerformer && <span className="up">{totals.bestPerformer.symbol} {formatPct(totals.bestPerformer.pnlPct)}</span>}
            {' / '}
            {totals.worstPerformer && <span className="down">{totals.worstPerformer.symbol} {formatPct(totals.worstPerformer.pnlPct)}</span>}
          </span>
        </div>
      </div>

      <div className="section-header">
        <h2>Holdings</h2>
        <button className="btn btn--primary" onClick={onRebalance}>⚖️ Rebalance simulator</button>
      </div>

      <div className="cards-grid">
        {positions.map((p) => (
          <article key={p.assetId} className={`asset-card asset-card--${p.trend}`} onClick={() => onSelectCoin(p.assetId)} title="Show chart">
            <header>
              {p.image && <img src={p.image} alt="" width={28} height={28} />}
              <div>
                <h3>{p.name}</h3>
                <span className="muted">{p.symbol} · {p.priced ? formatUsd(p.priceUsd) : '–'}</span>
              </div>
              {p.priced ? (
                <span className={`badge badge--lg ${tone(p.pnlPct)}`}>{p.pnlPct > 0 ? '▲' : p.pnlPct < 0 ? '▼' : ''} {formatPct(p.pnlPct)}</span>
              ) : (
                <span className="badge badge--lg">price pending</span>
              )}
            </header>
            <div className="asset-card__value">{p.priced ? formatMoney(p.valueUsd) : '–'}</div>
            <dl>
              <div><dt>Holdings</dt><dd>{formatQty(p.quantity)} {p.symbol}</dd></div>
              <div><dt>P&amp;L</dt><dd className={tone(p.pnlUsd)}>{p.priced ? formatMoney(p.pnlUsd) : '–'}</dd></div>
              <div><dt>Avg cost</dt><dd>{formatUsd(p.avgBuyPrice)}</dd></div>
              <div><dt>24h</dt><dd className={tone(p.change24hPct)}>{p.priced ? formatPct(p.change24hPct) : '–'}</dd></div>
            </dl>
            <div className="alloc-bar" title={`${p.allocationPct}% of portfolio`}>
              <span style={{ width: `${p.allocationPct}%` }} />
            </div>
            <span className="muted small">{p.priced ? `${p.allocationPct}% of portfolio` : 'not in totals'}</span>
          </article>
        ))}
      </div>
    </section>
  );
}
