import { useCallback, useEffect, useRef, useState } from 'react';
import { supportAPI, errorMessage, isEndpointMissing } from '../../api.js';
import { brand, salesHref } from '../../config/brand.js';
import { SUPPORT_OPEN_EVENT } from '../../lib/accountStatus.js';
import { getUser } from '../../lib/auth.js';
import {
  Button, Spinner, Field, Input, Textarea, Select, Badge,
  XIcon, ArrowRightIcon, CheckIcon, MailIcon, SparkIcon, AlertIcon,
} from '../ui/index.jsx';

/**
 * The help widget.
 *
 * It sits on the public site, in front of the sign-in screen, and inside the
 * product, so someone with a question - before they have an account, or after
 * forgetting a password - can always reach us.
 *
 * Two modes in one panel:
 *
 *   · Chat - answers about licences, renewals, the trial and the rest. The licence answers are scripted on the server, so they are
 *     identical every time and do not depend on an AI provider being reachable.
 *   · Query - a form that reaches a human. Always one tap away, and offered
 *     automatically whenever the assistant says it cannot help.
 *
 * Rendered as a fixed overlay rather than in the page flow, so it can be
 * dropped onto any screen without disturbing its layout.
 */

const STORAGE_KEY = `${brand.storagePrefix}_support_thread`;

/**
 * Categories to offer when /support/topics could not be reached to supply the
 * real list. Kept in step with SUPPORT_CATEGORIES in backend/routes/support.js;
 * the server validates whatever is sent and falls back to 'other', so a drift
 * here degrades a label rather than losing a message.
 */
const SUPPORT_CATEGORY_FALLBACK = [
  'licence', 'assessment', 'interview', 'technical', 'other',
];

/** The message a failed call should show, chosen by what actually went wrong. */
function describeFailure(err) {
  if (isEndpointMissing(err)) {
    return 'The assistant is not available on this server yet. You can still leave a message below '
      + 'and a person will reply.';
  }
  if (err?.response?.status === 503) {
    return 'The assistant is switched off on this server. Leave a message below instead.';
  }
  if (err?.response?.status === 429) {
    return errorMessage(err, 'Too many messages just now. Wait a moment, or leave a message below.');
  }
  return errorMessage(err, 'The assistant could not be reached. Leave a message below and we will reply.');
}

/* ── Persistence ──────────────────────────────────────────────────────── */
// A thread survives a reload, because someone mid-question will refresh,
// navigate to the login and come back.

function loadThread() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed.slice(-20) : [];
  } catch {
    return [];
  }
}

function saveThread(messages) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-20)));
  } catch { /* private mode - the thread is just not restored */ }
}

/* ── Bubbles ──────────────────────────────────────────────────────────── */

function Bubble({ role, content }) {
  const mine = role === 'user';
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${mine
            ? 'rounded-br-md bg-cobalt-600 text-white'
            : 'rounded-bl-md border border-ink-100 bg-white text-ink-800'
          }`}
      >
        {content}
      </div>
    </div>
  );
}

function Typing() {
  return (
    <div className="flex justify-start">
      <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md border border-ink-100 bg-white px-3.5 py-3">
        {[0, 150, 300].map(delay => (
          <span
            key={delay}
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-300"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

/* ── Query form ───────────────────────────────────────────────────────── */

function QueryForm({ categories, transcript, supportEmail, notice, onDone, onCancel }) {
  const user = getUser();
  const [form, setForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
    category: categories.includes('licence') ? 'licence' : categories[0],
    subject: '',
    message: '',
  });
  const [error, setError] = useState('');
  // Set when the API has no queries endpoint. The form then stops pretending it
  // can deliver the message and hands over a prefilled mailto instead, so the
  // visitor is never left holding a message with nowhere to send it.
  const [undeliverable, setUndeliverable] = useState(false);
  const [sending, setSending] = useState(false);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  /** Everything typed so far, carried into the user's own mail client. */
  const mailtoHref = () => {
    const subject = form.subject || 'Support request';
    const body = [
      form.message,
      '',
      `- ${form.name || ''} (${form.email || ''})`,
      `Category: ${form.category}`,
    ].join('\n');
    return `mailto:${supportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  async function submit(e) {
    e.preventDefault();
    setError('');
    setSending(true);
    try {
      // The chat so far goes with the message, so an operator picking it up can
      // see what was already answered instead of starting from nothing.
      const result = await supportAPI.submitQuery({ ...form, transcript });
      onDone(result);
    } catch (err) {
      if (isEndpointMissing(err)) {
        setUndeliverable(!!supportEmail);
        setError(supportEmail
          ? `This server cannot accept messages yet. Send it to ${supportEmail} instead - `
            + 'the button below opens your mail app with everything you have typed already filled in.'
          : 'Messages cannot be sent here at the moment. Please try again later.');
      } else {
        setError(errorMessage(err, 'Could not send that. Try again in a moment.'));
      }
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3.5" noValidate>
      {notice && !error && (
        <div className="alert-warn text-sm">
          <div className="min-w-0 flex-1">{notice}</div>
        </div>
      )}

      {error && (
        <div className="alert-error text-sm">
          <div className="min-w-0 flex-1">{error}</div>
        </div>
      )}

      {undeliverable && (
        <a href={mailtoHref()} className="btn-primary w-full">
          <MailIcon /> Open mail app
        </a>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Your name" required>
          {(props) => (
            <Input {...props} required value={form.name} onChange={set('name')} placeholder="Your name" />
          )}
        </Field>
        <Field label="Email" required>
          {(props) => (
            <Input
              {...props} type="email" required autoComplete="email"
              value={form.email} onChange={set('email')} placeholder="you@company.com"
            />
          )}
        </Field>
      </div>

      <Field label="What is this about?" required>
        {(props) => (
          <Select {...props} value={form.category} onChange={set('category')}>
            {categories.map(id => (
              <option key={id} value={id}>
                {id.replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase())}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label="Subject">
        {(props) => (
          <Input {...props} value={form.subject} onChange={set('subject')} placeholder={categories.includes('licence') ? 'Licence renewal for our company' : 'In a few words'} />
        )}
      </Field>

      <Field label="Message" required hint={categories.includes('licence') ? 'Include your account email so we can find your account.' : 'Say which assessment or interview it is about.'}>
        {(props) => (
          <Textarea
            {...props} required rows={4} value={form.message} onChange={set('message')}
            placeholder="Tell us what happened…"
          />
        )}
      </Field>

      <div className="flex gap-2 pt-1">
        <Button type="submit" loading={sending} disabled={undeliverable} className="flex-1">
          {sending ? 'Sending' : 'Send to support'}
        </Button>
        {/* No Back button when there is no chat to go back to - the panel
            would only bounce straight here again. */}
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Back</Button>}
      </div>
    </form>
  );
}

/* ── The widget ───────────────────────────────────────────────────────── */

export default function SupportWidget() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('chat');        // chat | query | sent
  const [meta, setMeta] = useState(null);
  // null while unknown, then: ready | disabled | missing | unreachable.
  // "missing" specifically means this API build has no support routes.
  const [assistant, setAssistant] = useState(null);
  const [messages, setMessages] = useState(loadThread);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [escalate, setEscalate] = useState(false);
  const [reference, setReference] = useState(null);
  const [error, setError] = useState('');

  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  // The catalogue is loaded once, the first time the panel is opened, rather
  // than on every page load - this widget must not cost a request to a visitor
  // who never clicks it.
  //
  // The outcome is recorded, not just the payload. Whether the assistant can
  // answer at all changes what the panel should offer first: with no assistant,
  // opening on a chat box that cannot reply wastes the visitor's time, so it
  // opens on the message form instead.
  useEffect(() => {
    if (!open || meta) return;

    supportAPI.topics()
      .then((data) => {
        setMeta(data);
        setAssistant(data?.enabled === false ? 'disabled' : 'ready');
      })
      .catch((err) => {
        setMeta({
          enabled: false,
          topics: [],
          categories: SUPPORT_CATEGORY_FALLBACK,
          supportEmail: brand.whiteLabel ? '' : brand.supportEmail,
        });
        setAssistant(isEndpointMissing(err) ? 'missing' : 'unreachable');
      });
  }, [open, meta]);

  // Nothing to chat with - start where the visitor can actually be helped.
  useEffect(() => {
    if (assistant && assistant !== 'ready' && view === 'chat' && messages.length === 0) {
      setView('query');
    }
  }, [assistant, view, messages.length]);

  useEffect(() => { saveThread(messages); }, [messages]);

  useEffect(() => {
    if (!open) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, thinking, open, view]);

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus();
  }, [open, view]);

  // Escape closes the panel, matching every other overlay in the product.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Lets anything on the page open this panel without the widget having to
  // take props or its state having to be lifted into every page that mounts
  // it. The read-only banner's "get help" should land here, not in a mail
  // client.
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(SUPPORT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(SUPPORT_OPEN_EVENT, onOpen);
  }, []);

  const send = useCallback(async (text) => {
    const question = String(text || '').trim();
    if (!question || thinking) return;

    setError('');
    setSuggestions([]);
    setInput('');

    const next = [...messages, { role: 'user', content: question }];
    setMessages(next);
    setThinking(true);

    try {
      const data = await supportAPI.chat(next);
      setMessages(m => [...m, { role: 'assistant', content: data.reply }]);
      setSuggestions(data.suggestions || []);
      setEscalate(!!data.escalate);
    } catch (err) {
      // A failed request must still leave a route to a human, which is the one
      // thing this widget cannot fail to provide.
      //
      // A 404 is called out separately because it means something different
      // from every other failure: the API this page is talking to does not have
      // the support endpoints at all - an older deployment, or a dev server
      // pointed at the wrong origin. "Try again" is useless advice for that, so
      // it is not offered.
      setError(describeFailure(err));
      setEscalate(true);
    } finally {
      setThinking(false);
    }
  }, [messages, thinking]);

  function reset() {
    setMessages([]);
    setSuggestions([]);
    setEscalate(false);
    setError('');
    setView('chat');
    saveThread([]);
  }

  const greeting = meta?.greeting
    || 'Hi! Ask me anything about this site.';

  return (
    <>
      {/* ── Launcher ── */}
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-label={open ? 'Close support' : 'Open support and help'}
        className={`fixed bottom-5 right-5 z-40 flex h-14 items-center gap-2 rounded-full px-5 shadow-lg transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-cobalt-500 focus:ring-offset-2 ${open ? 'bg-ink-900 text-white' : 'bg-cobalt-600 text-white'
          }`}
      >
        {open ? <XIcon /> : <SparkIcon />}
        <span className="text-sm font-semibold">{open ? 'Close' : 'Help'}</span>
      </button>

      {/* ── Panel ── */}
      {open && (
        <div
          role="dialog"
          aria-label="Support"
          className="fixed inset-x-3 bottom-24 z-40 flex max-h-[min(34rem,calc(100vh-8rem))] flex-col overflow-hidden rounded-card border border-ink-100 bg-paper shadow-xl animate-fade-up sm:inset-x-auto sm:right-5 sm:w-[24rem]"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-ink-100 bg-white px-4 py-3.5">
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold text-ink-900">{brand.name} support</p>
              <p className="mt-0.5 truncate text-xs text-ink-400">
                {view === 'query'
                  ? 'Send a message to a human'
                  : assistant === null ? 'Connecting'
                    : assistant === 'ready' ? 'Answers in a few seconds'
                      : 'Assistant unavailable - messages still reach us'}
              </p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-1">
              {messages.length > 0 && view === 'chat' && (
                <button onClick={reset} className="rounded px-2 py-1 text-xs text-ink-400 hover:bg-ink-50 hover:text-ink-700">
                  Clear
                </button>
              )}
              <button
                onClick={() => setOpen(false)}
                aria-label="Close support"
                className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-50 hover:text-ink-700"
              >
                <XIcon />
              </button>
            </div>
          </div>

          {/* Body */}
          {view === 'sent' ? (
            <div className="flex-1 overflow-y-auto px-4 py-6 text-center">
              <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-pass-50 text-pass-600">
                <CheckIcon />
              </span>
              <h3 className="mt-4 font-display text-base font-semibold text-ink-900">Message sent</h3>
              <p className="mt-2 text-sm text-ink-600 text-pretty">
                Your reference is <strong className="font-mono text-ink-900">{reference}</strong>. We have
                emailed you a copy and will reply to that address.
              </p>
              <Button variant="secondary" className="mt-5" onClick={reset}>Back to chat</Button>
            </div>
          ) : view === 'query' ? (
            <div className="flex-1 overflow-y-auto px-4 py-4">
              <QueryForm
                categories={meta?.categories || SUPPORT_CATEGORY_FALLBACK}
                transcript={messages}
                supportEmail={meta?.supportEmail}
                notice={assistant && assistant !== 'ready'
                  ? 'The instant assistant is not available here, so this goes straight to a person. '
                  + 'We reply by email.'
                  : null}
                onDone={(result) => { setReference(result.id); setView('sent'); }}
                onCancel={assistant === 'ready' ? () => setView('chat') : undefined}
              />
            </div>
          ) : (
            <>
              <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
                <Bubble role="assistant" content={greeting} />

                {/* Quick topics, only while the thread is empty. */}
                {messages.length === 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(meta?.topics || []).map(topic => (
                      <button
                        key={topic.id}
                        onClick={() => send(topic.label)}
                        className="rounded-full border border-ink-200 bg-white px-3 py-1.5 text-xs text-ink-700 transition-colors hover:border-cobalt-300 hover:bg-cobalt-50 hover:text-cobalt-700"
                      >
                        {topic.label}
                      </button>
                    ))}
                  </div>
                )}

                {messages.map((message, i) => (
                  <Bubble key={i} role={message.role} content={message.content} />
                ))}

                {thinking && <Typing />}

                {error && (
                  <div className="flex items-start gap-2 rounded-lg border border-warn-100 bg-warn-50 px-3 py-2 text-xs text-warn-700">
                    <AlertIcon className="mt-0.5 flex-shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {suggestions.map(suggestion => {
                  const isPricing = /pricing|buy or renew|buy a licence|renew my licence/i.test(suggestion);

                  return (
                    <button
                      key={suggestion}
                      onClick={() => {
                        if (isPricing) {
                          window.location.assign(salesHref);
                          return;
                        }

                        if (/leave a (query|message)/i.test(suggestion)) {
                          setView('query');
                          return;
                        }

                        send(suggestion);
                      }}
                      className={
                        isPricing
                          ? "w-full rounded-lg bg-cobalt-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cobalt-700"
                          : "mr-2 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-xs text-ink-700 transition-colors hover:border-cobalt-300 hover:bg-cobalt-50 hover:text-cobalt-700"
                      }
                    >
                      {isPricing ? 'Talk to sales' : suggestion}
                    </button>
                  );
                })}
                {escalate && !thinking && (
                  <button
                    onClick={() => setView('query')}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-cobalt-200 bg-cobalt-50 px-3.5 py-2.5 text-left text-sm text-cobalt-800 transition-colors hover:bg-cobalt-100"
                  >
                    <span className="flex items-center gap-2"><MailIcon /> Send this to a human</span>
                    <ArrowRightIcon />
                  </button>
                )}
              </div>

              {/* Composer */}
              <form
                onSubmit={(e) => { e.preventDefault(); send(input); }}
                className="flex items-end gap-2 border-t border-ink-100 bg-white px-3 py-3"
              >
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter sends, Shift+Enter breaks the line - the convention
                    // every messaging surface uses.
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); }
                  }}
                  placeholder={meta?.placeholder || (brand.whiteLabel ? 'Ask a question…' : 'Ask about your licence, the trial, assessments…')}
                  aria-label="Your question"
                  className="max-h-24 min-h-[2.5rem] flex-1 resize-none rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 placeholder:text-ink-300 focus:border-cobalt-400 focus:outline-none focus:ring-2 focus:ring-cobalt-100"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || thinking}
                  aria-label="Send"
                  className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-lg bg-cobalt-600 text-white transition-colors hover:bg-cobalt-700 disabled:cursor-not-allowed disabled:bg-ink-200"
                >
                  {thinking ? <Spinner size="xs" tone="white" /> : <ArrowRightIcon />}
                </button>
              </form>

              <div className="flex items-center justify-between gap-2 border-t border-ink-100 bg-ink-50/60 px-4 py-2">
                <button onClick={() => setView('query')} className="text-xs font-medium text-cobalt-700 hover:underline">
                  Talk to a human
                </button>
                {meta?.supportEmail && <Badge tone="neutral" className="text-2xs">{meta.supportEmail}</Badge>}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
