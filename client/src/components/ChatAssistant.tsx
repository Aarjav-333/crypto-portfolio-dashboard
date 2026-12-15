import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type ChatMessage } from '../api/client';

interface Props {
  /** Called when the assistant changed server state (alert created, trade recorded). */
  onAction: (type: 'alert_created' | 'trade_recorded') => void;
}

const STARTERS = ["What's my net worth?", 'Best performer?', 'Alert me if BTC drops below 40k', 'Buy 0.5 SOL', 'Should I rebalance?', 'Market pulse today'];

/** Extra features 1 & 2: portfolio Q&A plus natural-language actions (alerts, trades). */
export function ChatAssistant({ onAction }: Props) {
  const [messages, setMessages] = useState<Array<ChatMessage & { engine?: string }>>([
    { role: 'assistant', content: "Hi! I'm your portfolio assistant. Ask about your holdings, or tell me to set a price alert or log a trade." },
  ]);
  const [suggestions, setSuggestions] = useState(STARTERS);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    const history = messages.slice(1).slice(-8).map(({ role, content }) => ({ role, content })); // skip the local greeting
    setMessages((m) => [...m, { role: 'user', content: message }]);
    setInput('');
    setBusy(true);
    try {
      const res = await api.chat(message, history);
      setMessages((m) => [...m, { role: 'assistant', content: res.reply, engine: res.engine }]);
      setSuggestions(res.suggestions);
      if (res.action) onAction(res.action.type);
    } catch (err) {
      setMessages((m) => [...m, { role: 'assistant', content: `⚠️ ${(err as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  return (
    <section className="card chat">
      <header className="card__header">
        <h2>🤖 Portfolio Assistant</h2>
        <span className="muted small">alerts · trades · insights</span>
      </header>
      <div className="chat__messages" ref={listRef}>
        {messages.map((m, i) => (
          <div key={i} className={`bubble bubble--${m.role}`}>
            {m.content}
            {m.engine && <span className="bubble__engine">{m.engine === 'claude' ? 'Claude' : 'rule engine'}</span>}
          </div>
        ))}
        {busy && <div className="bubble bubble--assistant typing">thinking…</div>}
      </div>
      <div className="chips">
        {suggestions.slice(0, 6).map((s) => (
          <button key={s} className="chip" onClick={() => void send(s)} disabled={busy}>{s}</button>
        ))}
      </div>
      <form className="chat__input" onSubmit={onSubmit}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder='Try "Alert me when ETH goes above 2000"' maxLength={500} />
        <button className="btn btn--primary" disabled={busy || !input.trim()}>Send</button>
      </form>
    </section>
  );
}
