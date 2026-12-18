import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { AiError, ask, useGemini, type Turn } from './gemini';
import { KeySetup } from './KeySetup';

export interface AskContext {
  /** The selected passage */
  passage: string;
  /** Text around it, so the answer understands where it sits */
  surrounding: string;
  title: string;
  author: string;
  chapter: string;
}

const PRESETS: { label: string; question: string }[] = [
  { label: 'Explain', question: 'Explain this passage in plain language: what is happening, and what does it mean?' },
  {
    label: 'Analyze',
    question: 'Give a short literary analysis of this passage: its themes, imagery, tone and style, and why it matters in the book.',
  },
  { label: 'Define words', question: 'Define the difficult, unusual or old-fashioned words, names and references in this passage.' },
  {
    label: 'Background',
    question: 'What is the context of this passage? Who or what is mentioned, and what has led up to it? Don’t spoil anything later in the book.',
  },
];

const system = (c: AskContext) =>
  [
    'You are a reading companion inside an e-reader app.',
    `The reader is reading “${c.title}”${c.author ? ` by ${c.author}` : ''}${c.chapter ? `, in “${c.chapter}”` : ''}.`,
    'They highlighted a passage and have a question about it.',
    'Answer helpfully and concisely, in about 120–250 words unless they ask for more, using short paragraphs or bullet points.',
    'Don’t reveal what happens later in the book unless they ask.',
    'Don’t quote long stretches of the book back.',
    'Reply in the language of their question.',
  ].join(' ');

const firstMessage = (c: AskContext, question: string) =>
  `Highlighted passage:\n"""\n${c.passage}\n"""\n\nThe text around it, for context:\n"""\n${c.surrounding}\n"""\n\n${question}`;

/** Bottom sheet: ask Gemini about a passage, with follow-up questions. */
export function AskSheet({
  context,
  onSaveNote,
  onCopy,
  onClose,
}: {
  context: AskContext;
  /** Saves an answer to the passage's highlight note (absent where notes aren't possible) */
  onSaveNote?: (text: string) => void;
  onCopy: (text: string) => void;
  onClose: () => void;
}) {
  const { key } = useGemini();
  /** Questions as shown to the reader, with the answers */
  const [qa, setQa] = useState<{ q: string; label?: string; a: string; error?: string; done: boolean }[]>([]);
  const [draft, setDraft] = useState('');
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const busy = qa.length > 0 && !qa[qa.length - 1].done;
  const last = qa[qa.length - 1];

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [qa.length, last?.done]);

  const send = async (question: string, label?: string) => {
    if (busy || !question.trim()) return;
    // The whole conversation so far: the first question carries the passage.
    const turns: Turn[] = [];
    qa.forEach((x, i) => {
      if (x.error) return;
      turns.push({ role: 'user', text: i === 0 ? firstMessage(context, x.q) : x.q });
      turns.push({ role: 'model', text: x.a });
    });
    turns.push({ role: 'user', text: turns.length ? question : firstMessage(context, question) });
    const i = qa.length;
    setQa((cur) => [...cur, { q: question, label, a: '', done: false }]);
    setDraft('');
    const ctl = new AbortController();
    abort.current = ctl;
    const update = (patch: Partial<(typeof qa)[number]>) =>
      setQa((cur) => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    try {
      const answer = await ask(system(context), turns, (soFar) => update({ a: soFar }), ctl.signal);
      update({ a: answer, done: true });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      update({ done: true, error: e instanceof AiError ? e.message : `Something went wrong: ${(e as Error).message}` });
    }
  };

  const lastAnswer = last?.done && !last.error ? last : undefined;

  return (
    <div className="note-scrim" onClick={onClose}>
      <div className="note-sheet ai-sheet" role="dialog" aria-label="Context" onClick={(e) => e.stopPropagation()}>
        <div className="ai-head">
          <SparkIcon />
          <h3>Context</h3>
          <span className="ai-by">Gemini</span>
        </div>
        <blockquote>{context.passage.length > 300 ? `${context.passage.slice(0, 300)}…` : context.passage}</blockquote>

        {!key ? (
          <>
            <p className="ai-intro">Connect a free Gemini API key to ask about passages. You only need to do this once.</p>
            <KeySetup compact />
          </>
        ) : (
          <>
            <div className="ai-thread">
              {qa.map((x, i) => (
                <div key={i} className="ai-turn">
                  <div className="ai-q">{x.label ?? x.q}</div>
                  {x.error ? (
                    <p className="ai-error">{x.error}</p>
                  ) : x.a ? (
                    <div className="ai-a">{renderMarkdown(x.a)}</div>
                  ) : (
                    <p className="tr-wait">
                      <span className="spinner" /> Thinking…
                    </p>
                  )}
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {!qa.length && (
              <div className="ai-presets">
                {PRESETS.map((p) => (
                  <button key={p.label} onClick={() => send(p.question, p.label)}>
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            <form
              className="ai-ask"
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={qa.length ? 'Ask a follow-up…' : 'Or ask your own question…'}
                aria-label="Your question"
                enterKeyHint="send"
              />
              <button type="submit" className="ai-send" disabled={busy || !draft.trim()} aria-label="Ask">
                ↑
              </button>
            </form>
          </>
        )}

        <div className="note-actions">
          <button onClick={onClose}>Close</button>
          {lastAnswer && <button onClick={() => onCopy(lastAnswer.a)}>Copy</button>}
          {lastAnswer && onSaveNote && (
            <button
              className="primary"
              onClick={() => onSaveNote(`Context: ${lastAnswer.label ?? lastAnswer.q}\n\n${lastAnswer.a.trim()}`)}
            >
              Save to Note
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function SparkIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5z" />
      <path d="M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3z" />
    </svg>
  );
}

// ---- A little Markdown: paragraphs, lists, headings, bold, italics and code (as text, never HTML) ----
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const t = m[0];
    if (t.startsWith('**') || t.startsWith('__')) out.push(<strong key={m.index}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={m.index}>{t.slice(1, -1)}</code>);
    else out.push(<em key={m.index}>{t.slice(1, -1)}</em>);
    at = m.index + t.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export function renderMarkdown(md: string): ReactNode {
  const blocks: ReactNode[] = [];
  const lines = md.replace(/\r/g, '').split('\n');
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(' '))}</p>);
    para = [];
    if (list) {
      const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>);
      blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    }
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const num = line.match(/^\d+[.)]\s+(.*)$/);
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (!line) flush();
    else if (head) {
      flush();
      blocks.push(<h4 key={blocks.length}>{inline(head[1])}</h4>);
    } else if (bullet || num) {
      const ordered = !!num;
      if (para.length || (list && list.ordered !== ordered)) flush();
      if (!list) list = { ordered, items: [] };
      list.items.push((bullet ?? num)![1]);
    } else if (list && /^\s{2,}/.test(raw)) list.items[list.items.length - 1] += ` ${line}`;
    else {
      if (list) flush();
      para.push(line);
    }
  }
  flush();
  return <Fragment>{blocks}</Fragment>;
}
