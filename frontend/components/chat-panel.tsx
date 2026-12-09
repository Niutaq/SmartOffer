'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { useTheme } from 'next-themes';
import Image from 'next/image';
import {
  Send,
  User,
  Trash2,
  Sun,
  Moon,
  Globe,
} from 'lucide-react';
import { cn } from '@/lib/utils';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface Message {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  timestamp: string;
  kind?: 'error';
}

export interface QuoteItem {
  sku: string;
  name: string;
  qty: string;
  unit: string;
  price: string;
}

export interface QuoteData {
  id: string;
  client: string;
  project: string;
  items: QuoteItem[];
  subtotal: string;
  tax: string;
  total: string;
  validUntil: string;
  status: string;
}

interface ChatPanelProps {
  onQuoteUpdate: (updater: (prev: QuoteData) => QuoteData) => void;
  lang: 'pl' | 'en';
  setLang: (lang: 'pl' | 'en') => void;
}

export function ChatPanel({ onQuoteUpdate, lang, setLang }: ChatPanelProps) {
  const { theme, setTheme } = useTheme();
  const t = translations[lang];

  const initialMessages: Message[] = [
    {
      id: '1',
      role: 'assistant',
      content: t.welcome,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
    },
  ];

  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const pendingRequest = useRef(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const pushError = useCallback((text: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `err-${Date.now()}`,
        role: 'assistant',
        kind: 'error',
        content: text,
        timestamp: now(),
      },
    ]);
    setTimeout(scrollToBottom, 50);
  }, [scrollToBottom]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/chat', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          window.location.reload();
          return;
        }
        if (!response.ok) throw new Error(t.loadError);
        const history = await response.json();
        if (controller.signal.aborted) return;
        const savedQuote = history.quote;
        onQuoteUpdate((prev) => savedQuote
          ? { ...prev, ...savedQuote }
          : { ...prev, items: [], subtotal: '0.00', tax: '0.00', total: '0.00' });
        if (history.messages?.length) {
          setMessages(history.messages.map((message: Pick<Message, 'role' | 'content'>, index: number) => ({
            ...message,
            id: `saved-${index}`,
            timestamp: '',
          })));
          setTimeout(scrollToBottom, 50);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) pushError(t.loadError);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingHistory(false);
      });
    return () => controller.abort();
  }, [onQuoteUpdate, pushError, scrollToBottom, t.loadError]);

  const clearChat = async () => {
    if (loadingHistory || pendingRequest.current) return;
    pendingRequest.current = true;
    try {
      const response = await fetch('/api/chat', { method: 'DELETE' });
      if (!response.ok) throw new Error(t.resetError);
      setMessages(initialMessages);
      onQuoteUpdate((prev) => ({ ...prev, items: [], subtotal: '0.00', tax: '0.00', total: '0.00' }));
      setInput('');
    } catch {
      pushError(t.resetError);
    } finally {
      pendingRequest.current = false;
    }
  };

  const handleSend = async () => {
    const message = input.trim();
    if (loadingHistory || !message || pendingRequest.current) return;
    pendingRequest.current = true;
    const messageId = crypto.randomUUID();
    setMessages((prev) => [...prev, {
      id: messageId,
      role: 'user',
      content: message,
      timestamp: now(),
    }]);
    setInput('');
    setIsTyping(true);
    setTimeout(scrollToBottom, 50);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, lang }),
      });
      let data: { error?: string; output?: string; quote?: Pick<QuoteData, 'items' | 'subtotal' | 'tax' | 'total'> } = {};
      try {
        data = await response.json();
      } catch {
        data = {};
      }
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (!response.ok) throw new Error(data.error || t.sendError);
      if (typeof data.output !== 'string' || !data.output.trim()) {
        throw new Error(t.emptyError);
      }
      setMessages((prev) => [...prev, {
        id: `${Date.now()}-assistant`,
        role: 'assistant',
        content: data.output!,
        timestamp: now(),
      }]);
      if (data.quote) onQuoteUpdate((prev) => ({ ...prev, ...data.quote }));
    } catch (error) {
      const text = error instanceof Error ? error.message : t.sendError;
      pushError(text);
    } finally {
      pendingRequest.current = false;
      setIsTyping(false);
      setTimeout(scrollToBottom, 50);
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background no-print">
      <header className="relative z-50 flex h-16 shrink-0 items-center justify-between border-b border-border bg-background px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-black ring-1 ring-border">
            <Image
              src="/logo.png"
              alt="AB Bechcicki"
              width={80}
              height={80}
              sizes="40px"
              quality={100}
              unoptimized
              className="h-full w-full object-contain"
              priority
            />
            <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-background" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold leading-tight tracking-tight text-secondary">
              {t.assistantName}
            </h2>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
              SmartOffer · Demo
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setLang(lang === 'pl' ? 'en' : 'pl')}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-border bg-card px-2.5 text-secondary transition-colors hover:bg-muted"
            title={lang === 'pl' ? 'Język' : 'Language'}
          >
            <Globe className="h-4 w-4" />
            <span className="text-[10px] font-semibold uppercase">{lang}</span>
          </button>
          <button
            type="button"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-secondary transition-colors hover:bg-muted"
            title={lang === 'pl' ? 'Motyw' : 'Theme'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={clearChat}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-destructive transition-colors hover:bg-destructive/10"
            title={t.clearChat}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="relative z-0 flex-1 space-y-5 overflow-y-auto bg-slate-50/40 px-4 py-5 custom-scrollbar dark:bg-background/40 md:px-6">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              'flex max-w-[95%] gap-3 md:max-w-[85%]',
              msg.role === 'user' ? 'ml-auto flex-row-reverse' : '',
            )}
          >
            <div
              className={cn(
                'mt-0.5 h-8 w-8 shrink-0 overflow-hidden rounded-full',
                msg.role === 'assistant'
                  ? 'relative bg-black ring-1 ring-border'
                  : 'flex items-center justify-center bg-primary text-primary-foreground',
              )}
            >
              {msg.role === 'assistant' ? (
                <Image
                  src="/logo.png"
                  alt="AI"
                  width={64}
                  height={64}
                  sizes="32px"
                  quality={100}
                  unoptimized
                  className="h-full w-full object-contain"
                />
              ) : (
                <User className="h-4 w-4" strokeWidth={2} />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <div
                className={cn(
                  'rounded-2xl px-4 py-3 shadow-sm',
                  msg.kind === 'error'
                    ? 'rounded-tl-md border border-destructive/30 bg-destructive/5 text-destructive'
                    : msg.role === 'assistant'
                      ? 'rounded-tl-md border border-border bg-card text-foreground'
                      : 'rounded-tr-md bg-secondary text-secondary-foreground',
                )}
              >
                <div className="markdown-content break-words">
                  {msg.role === 'user' || msg.kind === 'error' ? (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img', 'a']} unwrapDisallowed>
                      {msg.content}
                    </ReactMarkdown>
                  )}
                </div>
              </div>
              {msg.timestamp ? (
                <p className="px-1 text-[10px] text-muted-foreground">{msg.timestamp}</p>
              ) : null}
            </div>
          </div>
        ))}
        {isTyping && (
          <div className="flex gap-3">
            <div className="relative mt-0.5 h-8 w-8 shrink-0 overflow-hidden rounded-full bg-black ring-1 ring-border">
              <Image
                src="/logo.png"
                alt="AI"
                width={64}
                height={64}
                sizes="32px"
                quality={100}
                unoptimized
                className="h-full w-full object-contain"
              />
            </div>
            <div className="flex items-center gap-1.5 rounded-2xl rounded-tl-md border border-border bg-card px-4 py-3 shadow-sm">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-secondary/40 [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-secondary/40 [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-secondary/40" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="relative z-10 shrink-0 border-t border-border bg-background px-4 pb-4 pt-3">
        <div className="flex flex-col rounded-2xl border border-border bg-card shadow-sm transition-[box-shadow,border-color] focus-within:border-secondary/40 focus-within:ring-2 focus-within:ring-secondary/15">
          <textarea
            value={input}
            maxLength={500}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={t.placeholder}
            rows={3}
            className="custom-scrollbar max-h-40 min-h-[4.5rem] w-full resize-none border-0 bg-transparent p-4 text-[13px] leading-relaxed placeholder:text-muted-foreground focus:outline-none"
          />
          <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/30 px-3 py-2.5">
            <span className="text-[11px] tabular-nums text-muted-foreground">{input.length}/500</span>
            <button
              type="button"
              onClick={handleSend}
              disabled={loadingHistory || !input.trim() || isTyping}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
            >
              <span>{t.send}</span>
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const translations = {
  pl: {
    welcome: 'Cześć! Opowiedz, co remontujesz lub naprawiasz, a pomogę dobrać materiał.',
    assistantName: 'Asystent Sprzedaży',
    clearChat: 'Wyczyść czat',
    placeholder: 'Opisz swoje potrzeby...',
    send: 'Wyślij',
    resetError: 'Nie udało się rozpocząć nowej rozmowy.',
    sendError: 'Nie udało się wysłać wiadomości.',
    loadError: 'Nie udało się wczytać rozmowy.',
    emptyError: 'Czat nie zwrócił odpowiedzi. Spróbuj ponownie za chwilę.',
  },
  en: {
    welcome: 'Hello! Tell me what you are renovating or repairing, and I will help you choose a material.',
    assistantName: 'Sales Assistant',
    clearChat: 'Clear chat',
    placeholder: 'Describe your needs...',
    send: 'Send',
    resetError: 'Could not start a new conversation.',
    sendError: 'Could not send the message.',
    loadError: 'Could not load the conversation.',
    emptyError: 'The chat returned no answer. Please try again in a moment.',
  },
};
