import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Sparkles, X, Send, Trash2, ArrowRight, Lock, Compass, Database, Building2 } from 'lucide-react';
import { useAskAiMutation, useGetAiContextQuery, type AiActionLink, type AiChatTurn } from '../store/api/aiApi';
import { useLanguage } from '../i18n/LanguageProvider';
import { useSelectedPropertyFilter } from '../hooks/useSelectedPropertyId';
import { useAppSelector } from '../store';
import { isSuperAdminRole } from '../utils/permissions';
import './AiAssistantDrawer.css';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  usedLiveData?: boolean;
  scopeLabel?: string;
  actions?: AiActionLink[];
}

function renderInlineFormatting(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={`b-${idx++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={`c-${idx++}`} className="ai-inline-code">{token.slice(1, -1)}</code>);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="ai-msg-text">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="ai-msg-spacer" />;
        if (/^-{3,}$/.test(trimmed)) {
          return <hr key={i} className="ai-msg-hr" />;
        }
        const heading = /^#{1,4}\s+(.*)$/.exec(trimmed);
        if (heading) {
          return <div key={i} className="ai-msg-heading">{renderInlineFormatting(heading[1])}</div>;
        }
        const numbered = /^(\d+)\.\s+(.*)$/.exec(trimmed);
        if (numbered) {
          return (
            <div key={i} className="ai-msg-step">
              <span className="ai-msg-step-num">{numbered[1]}.</span>
              <span>{renderInlineFormatting(numbered[2])}</span>
            </div>
          );
        }
        const bullet = /^[-•*]\s+(.*)$/.exec(trimmed);
        if (bullet) {
          return (
            <div key={i} className="ai-msg-bullet">
              <span className="ai-msg-bullet-dot">•</span>
              <span>{renderInlineFormatting(bullet[1])}</span>
            </div>
          );
        }
        return <p key={i} className="ai-msg-p">{renderInlineFormatting(trimmed)}</p>;
      })}
    </div>
  );
}

export default function AiAssistantButton() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const location = useLocation();
  const navigate = useNavigate();
  const { lang } = useLanguage();
  const selectedProperty = useSelectedPropertyFilter();
  const userId = useAppSelector((s) => s.auth.user?.id ?? '');
  const userRoles = useAppSelector((s) => s.auth.user?.roles ?? []);
  const userPermissions = useAppSelector((s) => s.auth.user?.permissions ?? []);
  const canUseAi = isSuperAdminRole(userRoles) || userPermissions.includes('ai-assistant.use');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setMessages([]);
  }, [userId]);

  const { data: contextRes } = useGetAiContextQuery(
    {
      path: open ? location.pathname : '/dashboard',
      language: lang,
      propertyId: open ? (selectedProperty || undefined) : undefined,
    },
    { skip: !canUseAi },
  );
  const context = contextRes?.data;
  const isUsable = canUseAi && Boolean(context?.isUsable);
  const [askAi, { isLoading }] = useAskAiMutation();

  useEffect(() => {
    if (open && (!canUseAi || (context && !context.isUsable))) {
      setOpen(false);
    }
  }, [open, canUseAi, context]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    setTimeout(() => inputRef.current?.focus(), 120);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 128);
    el.style.height = `${Math.max(nextHeight, 25)}px`;
    el.style.overflowY = el.scrollHeight > 128 ? 'auto' : 'hidden';
  }, [input, open]);

  const sendQuestion = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || isLoading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const history: AiChatTurn[] = messages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');

    try {
      const res = await askAi({
        message: text,
        currentPath: location.pathname,
        propertyId: selectedProperty || undefined,
        language: lang,
        history,
      }).unwrap();

      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: res.data.reply,
        usedLiveData: res.data.usedLiveData,
        scopeLabel: res.data.scopeLabel,
        actions: res.data.actions,
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      const errMsg =
        _errObj.data?.errors?.[0]?.message ||
        (lang === 'my'
          ? 'AI နှင့် ချိတ်ဆက်မှု ခေတ္တအဆင်မပြေပါ။ ခဏနေမှ ပြန်လည်မေးမြန်းပေးပါ။'
          : 'Could not reach the AI assistant right now. Please try again in a moment.');
      setMessages((prev) => [
        ...prev,
        { id: `e-${Date.now()}`, role: 'assistant', content: errMsg },
      ]);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion(input);
    }
  };

  const handleNavigateAction = (action: AiActionLink) => {
    if (!action.allowed) return;
    setOpen(false);
    navigate(action.path);
  };

  const isMy = lang === 'my';

  if (!isUsable) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        className={`ai-topbar-btn${open ? ' active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={isMy ? 'PMS AI လမ်းညွှန် မေးမြန်းရန်' : 'Ask PMS AI Assistant'}
        aria-label="Ask PMS AI Assistant"
      >
        <Sparkles size={19} strokeWidth={1.85} />
      </button>

      {open && (
        <div className="ai-drawer-backdrop" onClick={() => setOpen(false)}>
          <aside
            className="ai-drawer"
            role="dialog"
            aria-label="PMS AI Assistant"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="ai-drawer-header">
              <div className="ai-drawer-title-group">
                <div className="ai-drawer-icon">
                  <Sparkles size={17} />
                </div>
                <div>
                  <div className="ai-drawer-title">PMS AI Assistant</div>
                  <div className="ai-drawer-subtitle">
                    <span className="ai-mode-dot" />
                    Gemini AI + Live Data
                  </div>
                </div>
              </div>
              <div className="ai-drawer-header-actions">
                {messages.length > 0 && (
                  <button
                    type="button"
                    className="ai-icon-btn"
                    onClick={() => setMessages([])}
                    title={isMy ? 'စကားပြောမှတ်တမ်း ရှင်းမည်' : 'Clear chat'}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="ai-icon-btn"
                  onClick={() => setOpen(false)}
                  title={isMy ? 'ပိတ်မည်' : 'Close'}
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {/* Current Page & Active Property Context Bar */}
            {context && (
              <div className="ai-context-bar">
                <span className="ai-context-item">
                  <Compass size={13} />
                  <strong>{context.currentPageTitle}</strong>
                </span>
                <span className="ai-context-scope" title={isMy ? 'Active Property scope' : 'Active Property scope'}>
                  <Building2 size={12} />
                  <span>{context.scopeLabel}</span>
                </span>
              </div>
            )}

            {/* Chat Body */}
            <div className="ai-drawer-body">
              {messages.length === 0 ? (
                <div className="ai-welcome">
                  <div className="ai-welcome-badge">
                    <Sparkles size={20} />
                  </div>
                  <h3>
                    {isMy ? 'ဘာကူညီပေးရမလဲ?' : 'How can I help you today?'}
                  </h3>
                  <p>
                    {isMy
                      ? 'PMS အသုံးပြုပုံများအပြင် လက်ရှိ Property ၏ အခန်းလွတ်၊ Lease၊ Pending Schedule နှင့် Overdue Invoice အခြေအနေများကို မြန်မာ/English ၂ ဘာသာဖြင့် မေးမြန်းနိုင်ပါတယ်။'
                      : 'Ask how to use any PMS feature or check live summaries (vacant units, expiring leases, pending schedules, overdue invoices) — scoped to your active property and permissions.'}
                  </p>

                  {context?.suggestedQuestions && context.suggestedQuestions.length > 0 && (
                    <div className="ai-suggestions">
                      <div className="ai-suggestions-label">
                        {isMy ? 'မေးလေ့ရှိသော မေးခွန်းများ' : 'Suggested questions'}
                      </div>
                      {context.suggestedQuestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          className="ai-suggestion-chip"
                          onClick={() => void sendQuestion(q)}
                        >
                          <span>{q}</span>
                          <ArrowRight size={13} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="ai-messages">
                  {messages.map((m) => (
                    <div key={m.id} className={`ai-msg ai-msg--${m.role}`}>
                      <div className="ai-msg-bubble">
                        {m.role === 'assistant' && m.usedLiveData && (
                          <div className="ai-live-badge">
                            <Database size={11} />
                            <span>Live Data{m.scopeLabel ? ` · ${m.scopeLabel}` : ''}</span>
                          </div>
                        )}
                        <FormattedMessage content={m.content} />
                        {m.role === 'assistant' && m.actions && m.actions.length > 0 && (
                          <div className="ai-action-links">
                            {m.actions.map((act) =>
                              act.allowed ? (
                                <button
                                  key={act.path}
                                  type="button"
                                  className="ai-action-chip"
                                  onClick={() => handleNavigateAction(act)}
                                >
                                  <span>{act.label}</span>
                                  <ArrowRight size={12} />
                                </button>
                              ) : (
                                <span
                                  key={act.path}
                                  className="ai-action-chip ai-action-chip--locked"
                                  title={
                                    act.permissionHint
                                      ? `Requires permission: ${act.permissionHint}`
                                      : 'Permission required'
                                  }
                                >
                                  <Lock size={11} />
                                  <span>{act.label}</span>
                                </span>
                              ),
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  {isLoading && (
                    <div className="ai-msg ai-msg--assistant">
                      <div className="ai-msg-bubble ai-typing-bubble">
                        <span className="ai-typing-dot" />
                        <span className="ai-typing-dot" />
                        <span className="ai-typing-dot" />
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Footer Input */}
            <div className="ai-drawer-footer">
              <div className="ai-input-wrap">
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    isMy
                      ? 'မသိတာ မေးမြန်းပါ… (ဥပမာ အခန်းလွတ် ဘယ်နှခန်းရှိလဲ?)'
                      : 'Ask how to use PMS or check live counts…'
                  }
                  disabled={isLoading}
                />
                <button
                  type="button"
                  className="ai-send-btn"
                  disabled={!input.trim() || isLoading}
                  onClick={() => void sendQuestion(input)}
                  title={isMy ? 'ပို့မည်' : 'Send'}
                >
                  <Send size={15} />
                </button>
              </div>
              <div className="ai-footer-note">
                {isMy
                  ? 'Active Property နှင့် သင့် Permission အလိုက်သာ အချက်အလက် ပြသပေးပါသည်'
                  : 'Scoped to your Active Property and assigned permissions'}
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
