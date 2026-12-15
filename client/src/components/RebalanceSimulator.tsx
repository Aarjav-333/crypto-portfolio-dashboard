import { useEffect, useState } from 'react';
import { api, type RebalanceResult, type TargetPresets } from '../api/client';
import { formatMoney, formatPct, formatQty, formatUsd } from '../format';

interface Props {
  onClose: () => void;
}

type Preset = 'current' | 'equal' | 'saved';

/**
 * Portfolio Rebalance Simulator (the "Vibe Check").
 * The user edits Target Allocation %; every change is sent to the server, which validates the
 * targets, computes drift, flags BUY/SELL rows (highlighted yellow) and simulates the trades.
 */
export function RebalanceSimulator({ onClose }: Props) {
  const [presets, setPresets] = useState<TargetPresets | null>(null);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [tolerance, setTolerance] = useState('1');
  const [fee, setFee] = useState('0.1');
  const [result, setResult] = useState<RebalanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    api.rebalanceTargets().then((p) => {
      setPresets(p);
      setTolerance(String(p.defaults.toleranceBandPct));
      setFee(String(p.defaults.feePct));
      applyPreset(p, p.hasSavedTargets ? 'saved' : 'current');
    }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (p: TargetPresets, preset: Preset) => {
    setTargets(Object.fromEntries(p.assets.map((a) => [
      a.assetId,
      String(preset === 'equal' ? a.equalWeightPct : preset === 'saved' && a.savedPct != null ? a.savedPct : a.currentPct),
    ])));
  };

  // Blank or non-numeric inputs must not silently become 0 (e.g. a 0% target that sells everything).
  const blankField = [...Object.values(targets), tolerance, fee].some((v) => String(v).trim() === '' || !Number.isFinite(Number(v)));

  const buildRequest = (save = false) => ({
    targets: Object.entries(targets).map(([assetId, v]) => ({ assetId, targetPct: Number(v) })),
    toleranceBandPct: Number(tolerance),
    feePct: Number(fee),
    save,
  });

  // Debounced live simulation: the server is the single source of truth for validation + maths.
  useEffect(() => {
    if (!Object.keys(targets).length) return;
    if (blankField) {
      setResult(null);
      setError('Fill in every target, tolerance and fee value');
      return;
    }
    let stale = false; // set when targets change again: an older response must not overwrite a newer one
    const id = setTimeout(() => {
      api.simulateRebalance(buildRequest())
        .then((r) => { if (!stale) { setResult(r); setError(null); } })
        .catch((e) => { if (!stale) { setResult(null); setError(e.message); } }); // don't show trades for rejected targets
    }, 300);
    return () => {
      stale = true;
      clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, tolerance, fee]);

  const save = async () => {
    if (blankField) return;
    setError(null);
    try {
      const r = await api.simulateRebalance(buildRequest(true));
      setResult(r);
      setSavedMsg('Targets saved to your profile ✓');
      setTimeout(() => setSavedMsg(null), 2500);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    // The save succeeded; a failed preset refresh only means the "Saved targets" button is out of date.
    api.rebalanceTargets().then(setPresets).catch(() => undefined);
  };

  const rowFor = (assetId: string) => result?.rows.find((r) => r.assetId === assetId);
  const s = result?.summary;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Portfolio rebalance simulator">
        <header className="modal__header">
          <div>
            <h2>⚖️ Portfolio Rebalance Simulator</h2>
            <p className="muted">Set target allocations. Rows needing a trade are highlighted in <span className="hl">yellow</span>.</p>
          </div>
          <button className="btn btn--ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>

        {presets && (
          <div className="toolbar">
            <span className="muted">Presets:</span>
            <button className="btn btn--sm" onClick={() => applyPreset(presets, 'current')}>Current weights</button>
            <button className="btn btn--sm" onClick={() => applyPreset(presets, 'equal')}>Equal weight</button>
            {presets.hasSavedTargets && <button className="btn btn--sm" onClick={() => applyPreset(presets, 'saved')}>Saved targets</button>}
            <label>Tolerance ± <input type="number" min={0} max={25} step={0.5} value={tolerance} onChange={(e) => setTolerance(e.target.value)} /> %</label>
            <label>Fee <input type="number" min={0} max={5} step={0.05} value={fee} onChange={(e) => setFee(e.target.value)} /> %</label>
          </div>
        )}

        {error && <div className="error-banner">⚠️ {error}</div>}

        <div className="table-wrap">
          <table className="rebalance-table">
            <thead>
              <tr>
                <th>Asset</th><th>Price</th><th>Actual %</th><th>Target %</th><th>Drift</th>
                <th>Action</th><th>Trade qty</th><th>Trade value</th><th>Post-trade %</th>
              </tr>
            </thead>
            <tbody>
              {presets?.assets.map((a) => {
                const r = rowFor(a.assetId);
                return (
                  <tr key={a.assetId} className={r?.needsAction ? 'needs-action' : ''}>
                    <td><b>{a.symbol}</b> <span className="muted">{a.name}</span></td>
                    <td>{r ? formatUsd(r.priceUsd) : '–'}</td>
                    <td>{r ? `${r.actualPct}%` : `${a.currentPct}%`}</td>
                    <td>
                      <input
                        className="target-input"
                        type="number" min={0} max={100} step={0.5}
                        value={targets[a.assetId] ?? ''}
                        onChange={(e) => setTargets((t) => ({ ...t, [a.assetId]: e.target.value }))}
                        aria-label={`${a.symbol} target percent`}
                      />
                    </td>
                    <td className={r && r.driftPct > 0 ? 'down' : r && r.driftPct < 0 ? 'up' : ''}>{r ? formatPct(r.driftPct) : '–'}</td>
                    <td>{r && <span className={`action action--${r.action.toLowerCase()}`}>{r.action}</span>}</td>
                    <td>{r && r.needsAction ? `${formatQty(r.tradeQty)} ${r.symbol}` : '–'}</td>
                    <td>{r && r.needsAction ? formatMoney(r.tradeValueUsd) : '–'}</td>
                    <td>{r ? `${r.postTradePct}%` : '–'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {s && (
          <div className="sim-summary">
            <div><span className="label">Trades</span><b>{s.tradesRequired}</b></div>
            <div><span className="label">Total buys</span><b className="up">{formatMoney(s.totalBuyUsd)}</b></div>
            <div><span className="label">Total sells</span><b className="down">{formatMoney(s.totalSellUsd)}</b></div>
            <div><span className="label">Fees ({s.feePct}%)</span><b>{formatMoney(s.totalFeesUsd)}</b></div>
            <div><span className="label">Net cash flow</span><b>{formatMoney(s.netCashFlowUsd)}</b></div>
            <div><span className="label">Turnover</span><b>{s.turnoverPct}%</b></div>
            <div><span className="label">Max drift</span><b>{s.maxDriftBeforePct}% → {s.maxDriftAfterPct}%</b></div>
            <div><span className="label">Net worth after</span><b>{formatMoney(s.netWorthAfterUsd)}</b></div>
          </div>
        )}

        <footer className="modal__footer">
          {savedMsg && <span className="up">{savedMsg}</span>}
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn--primary" onClick={save} disabled={blankField}>Save targets</button>
        </footer>
      </div>
    </div>
  );
}
