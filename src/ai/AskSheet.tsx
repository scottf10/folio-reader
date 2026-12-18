import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { AiError, ask, translateWithLite, useGemini, type Turn } from './gemini';
import { KeySetup } from './KeySetup';

export interface AskContext {
  /** The selected passage */
  passage: string;
  /** Text around it, so the answer understands where it sits */
  surrounding: string;
  title: string;
  author: string;
  chapter: string;
  /** The book's language code, if known (its own language isn't offered as a translation) */
  language?: string;
}

const CONTEXT = {
  label: 'Context',
  question:
    'Add context to this passage: what is happening here, who or what is mentioned, and any historical, cultural or literary references a reader might not know. Don’t spoil anything later in the book.',
};
/** Quick looks: a definition (short, so the faster Flash-Lite answers it) and a plain explanation */
const QUICK: { label: string; question: string; lite: boolean }[] = [
  {
    label: 'Define',
    lite: true,
    question:
      'Define the highlighted word or phrase as it is used in this passage: a short dictionary-style entry with its part of speech, the meaning here, and (briefly) any other common meaning. If several words are highlighted, define the ones a reader is least likely to know. Keep it short.',
  },
  {
    label: 'Explain',
    lite: false,
    question:
      'Explain this passage in plain, simple language: what it is saying and what it means, as you would to a friend. Don’t spoil anything later in the book.',
  },
];
/** Translation by Gemini, into the same varieties as the on-device translator */
const TRANSLATIONS: { code: string; label: string; into: string }[] = [
  { code: 'es', label: 'Spanish', into: 'Latin American Spanish' },
  { code: 'pt', label: 'Portuguese', into: 'Brazilian Portuguese' },
  { code: 'en', label: 'English', into: 'English' },
];
const translateQuestion = (into: string) =>
  `Translate the highlighted passage into ${into}. Give the translation first, on its own. Then, only if something was hard to translate (an idiom, a pun, an old-fashioned word), add one or two short notes about it.`;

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

  const send = async (question: string, label?: string, lite = false) => {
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
      const answer = await ask(system(context), turns, (soFar) => update({ a: soFar }), ctl.signal, { lite });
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
            <div className="ai-presets">
              <button className="ai-context" disabled={busy} onClick={() => send(CONTEXT.question, CONTEXT.label)}>
                {CONTEXT.label}
              </button>
              {QUICK.map((q) => (
                <button key={q.label} disabled={busy} onClick={() => send(q.question, q.label, q.lite)}>
                  {q.label}
                </button>
              ))}
              <span className="ai-tr-group">
                <span className="ai-group">Translate</span>
                {TRANSLATIONS.filter((t) => !context.language?.toLowerCase().startsWith(t.code)).map((t) => (
                  <button key={t.code} disabled={busy} onClick={() => send(translateQuestion(t.into), `Translate into ${t.label}`, translateWithLite())}>
                    {t.label}
                  </button>
                ))}
              </span>
            </div>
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
                placeholder={qa.length ? 'Ask a follow-up, or your own question…' : 'Ask your own question…'}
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
              onClick={() => onSaveNote(`${lastAnswer.label ?? lastAnswer.q}\n\n${lastAnswer.a.trim()}`)}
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
