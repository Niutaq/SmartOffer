'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { useTheme } from 'next-themes';
import Image from 'next/image';
import {
  Send,
  MoreVertical,
  User,
  Trash2,
  LogOut,
  Sun,
  Moon,
  Globe,
} from 'lucide-react';
import { cn } from '@/lib/utils';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toast } from 'sonner';

interface Message {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  timestamp: string;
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
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const pendingRequest = useRef(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/chat', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          window.location.reload();
          return;
        }
        if (!response.ok) throw new Error();
        const history = await response.json();
        if (controller.signal.aborted) return;
        const savedQuote = history.quote;
        onQuoteUpdate((prev) => savedQuote
          ? { ...prev, ...savedQuote }
          : { ...prev, items: [], subtotal: '0.00', tax: '0.00', total: '0.00' });
        if (history.messages.length) {
          setMessages(history.messages.map((message: Pick<Message, 'role' | 'content'>, index: number) => ({
            ...message,
            id: `saved-${index}`,
            timestamp: '',
          })));
          setTimeout(scrollToBottom, 50);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) toast.error('Nie udało się wczytać rozmowy.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingHistory(false);
      });
    return () => controller.abort();
  }, [onQuoteUpdate, scrollToBottom]);

  const clearChat = async () => {
    if (loadingHistory || pendingRequest.current) return;
    pendingRequest.current = true;
    try {
      const response = await fetch('/api/chat', { method: 'DELETE' });
      if (!response.ok) throw new Error(t.resetError);
      setMessages(initialMessages);
      onQuoteUpdate((prev) => ({ ...prev, items: [], subtotal: '0.00', tax: '0.00', total: '0.00' }));
      setInput('');
      setShowOptionsMenu(false);
    } catch {
      toast.error(t.resetError);
    } finally {
      pendingRequest.current = false;
    }
  };

  const handleSend = async () => {
    const message = input.trim();
    if (loadingHistory || !message || pendingRequest.current) return;
    pendingRequest.current = true;
    const messageId = crypto.randomUUID();
    const timestamp = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [...prev, {
      id: messageId,
      role: 'user',
      content: message,
      timestamp: timestamp(),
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
      const data = await response.json();
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      if (!response.ok) throw new Error(data.error || t.sendError);
      setMessages((prev) => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: data.output,
        timestamp: timestamp(),
      }]);
      const quote: Pick<QuoteData, 'items' | 'subtotal' | 'tax' | 'total'> | undefined = data.quote;
      if (quote) onQuoteUpdate((prev) => ({ ...prev, ...quote }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.sendError);
      setMessages((current) => current.filter(({ id }) => id !== messageId));
      setInput((current) => current || message);
    } finally {
      pendingRequest.current = false;
      setIsTyping(false);
      setTimeout(scrollToBottom, 50);
    }
  };

  return (
    <div className="flex flex-col h-full bg-background no-print">
      <header className="flex items-center justify-between px-6 h-16 border-b border-border bg-background shadow-sm z-10">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-white dark:bg-slate-200 flex items-center justify-center shadow-md overflow-hidden border border-border">
              <Image src="/panel_logo.png" alt="Logo" width={38} height={38} />
            </div>
            <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-background" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-secondary leading-tight">{t.assistantName}</h2>
            <p className="text-[10px] font-bold text-primary uppercase">
              SmartOffer · Demo
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLang(lang === 'pl' ? 'en' : 'pl')}
            className="w-10 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
          >
            <Globe className="w-4 h-4 mr-1" />
            <span className="text-[10px] font-bold uppercase">{lang}</span>
          </button>
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <div className="relative">
            <button
              onClick={() => setShowOptionsMenu(!showOptionsMenu)}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {showOptionsMenu && (
              <div className="absolute right-0 top-10 w-48 bg-popover border border-border rounded-xl shadow-xl z-50 p-1.5 animate-in fade-in zoom-in duration-200">
                <button
                  onClick={clearChat}
                  className="flex items-center gap-3 w-full px-3 py-2 rounded-lg text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="w-4 h-4" />
                  {t.clearChat}
                </button>
                <button
                  onClick={clearChat}
                  className="flex items-center gap-3 w-full px-3 py-2 rounded-lg text-secondary hover:bg-muted"
                >
                  <LogOut className="w-4 h-4" />
                  {t.endChat}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 bg-slate-50/30 dark:bg-background/40 custom-scrollbar">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              'flex gap-3 max-w-[95%] md:max-w-[85%]',
              msg.role === 'user' ? 'ml-auto flex-row-reverse' : '',
            )}
          >
            <div
              className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 shadow-sm overflow-hidden border border-border',
                msg.role === 'assistant' ? 'bg-white p-1' : 'bg-primary',
              )}
            >
              {msg.role === 'assistant' ? (
                <Image src="/logo.png" alt="AI" width={24} height={24} />
              ) : (
                <User className="w-4 h-4 text-white" />
              )}
            </div>
            <div className="flex flex-col gap-1">
              <div
                className={cn(
                  'rounded-2xl px-4 py-3 shadow-md',
                  msg.role === 'assistant'
                    ? 'bg-card border border-border rounded-tl-md'
                    : 'bg-secondary text-white rounded-tr-md',
                )}
              >
                <div className="text-[13px] leading-relaxed markdown-content">
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                  ) : (
                    <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img', 'a']} unwrapDisallowed>
                      {msg.content}
                    </ReactMarkdown>
                  )}
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground px-1">{msg.timestamp}</p>
            </div>
          </div>
        ))}
        {isTyping && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-white border border-border p-1 flex items-center justify-center">
              <Image src="/logo.png" alt="AI" width={24} height={24} />
            </div>
            <div className="bg-card border border-border rounded-2xl rounded-tl-md px-4 py-3 shadow-sm flex gap-1 items-center">
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce [animation-delay:-0.3s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce [animation-delay:-0.15s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
      <div className="px-4 pb-4 pt-2 shrink-0 bg-background border-t border-border">
        <div className="flex flex-col bg-background border border-border rounded-2xl shadow-lg focus-within:ring-2 focus-within:ring-primary/20 overflow-hidden">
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
            className="w-full bg-transparent border-0 resize-y text-[13px] focus:outline-none min-h-30 max-h-100 p-4 custom-scrollbar"
          />
          <div className="flex items-center justify-end px-3 py-2 bg-slate-50/50 dark:bg-slate-900/20 border-t border-border/50">
            <button
              onClick={handleSend}
              disabled={loadingHistory || !input.trim() || isTyping}
              className="px-4 py-1.5 rounded-xl flex items-center gap-2 bg-primary text-white shadow-md hover:opacity-90 transition-all disabled:opacity-50 disabled:shadow-none font-bold text-[13px]"
            >
              <span>{t.send}</span>
              <Send className="w-3.5 h-3.5" />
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
    endChat: 'Zakończ sesję',
    placeholder: 'Opisz swoje potrzeby...',
    send: 'Wyślij',
    resetError: 'Nie udało się rozpocząć nowej rozmowy.',
    sendError: 'Nie udało się wysłać wiadomości.',
  },
  en: {
    welcome: 'Hello! Tell me what you are renovating or repairing, and I will help you choose a material.',
    assistantName: 'Sales Assistant',
    clearChat: 'Clear chat',
    endChat: 'End Session',
    placeholder: 'Describe your needs...',
    send: 'Send',
    resetError: 'Could not start a new conversation.',
    sendError: 'Could not send the message.',
  },
};
