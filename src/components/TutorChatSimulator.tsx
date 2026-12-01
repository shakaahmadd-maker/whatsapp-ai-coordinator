import React, { useState } from 'react';
import { Send, Paperclip, Smile, Phone, Video, MoreVertical, ShieldCheck, CheckCheck } from 'lucide-react';

interface ChatMessage {
  id: string;
  role: 'student' | 'tutor';
  text: string;
  timestamp: string;
}

export function TutorChatSimulator() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: '1',
      role: 'tutor',
      text: 'Hello! I am your academic specialist for today. Which subject or assignment topic are we working on?',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userText = input.trim();
    setInput('');
    const newMessages: ChatMessage[] = [
      ...messages,
      {
        id: `stu-${Date.now()}`,
        role: 'student',
        text: userText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ];
    setMessages(newMessages);
    setIsLoading(true);

    try {
      const res = await fetch('/api/webchat/test-incoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Consultation Student',
          email: 'student@university.edu',
          text: userText,
        }),
      });
      const data = await res.json();
      if (res.ok && data.conversation && Array.isArray(data.conversation.messages)) {
        const serverMsgs = data.conversation.messages.map((m: any) => ({
          id: m.id,
          role: m.role === 'user' ? 'student' : 'tutor',
          text: m.text,
          timestamp: m.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }));
        setMessages(serverMsgs);
      } else {
        throw new Error(data.error || 'Failed to get tutor reply');
      }
    } catch (err: any) {
      setMessages([
        ...newMessages,
        {
          id: `err-${Date.now()}`,
          role: 'tutor',
          text: 'Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.\n\nCreate your account on our official portal today:\n\n👉 *https://university-tutors.com/auth*\n\n┌─────────────────────────────┐\n│  *PORTAL SERVICES:*          │\n│  ✔ Create Requests Instantly │\n│  ✔ Submit Your Tasks Easily  │\n│  ✔ Track Your Task Live      │\n│  ✔ Talk With Tutor Anytime   │\n└─────────────────────────────┘\n\n🔒 *100% Secure & Confidential Platform*',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" />
            WhatsApp-Style Tutor Consultation Chat Room
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Test real-time student-tutor conversations styled exactly like WhatsApp with secure portal routing and anti-repetition guards.
          </p>
        </div>
        <div className="flex items-center gap-2 bg-emerald-50 text-emerald-800 text-xs font-semibold px-3 py-1.5 rounded-full border border-emerald-200">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          100% Secure & Confidential
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl flex flex-col h-[600px] overflow-hidden">
        {/* WhatsApp Header */}
        <div className="bg-[#075E54] text-white px-4 py-3 flex items-center justify-between shadow-md">
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-10 h-10 rounded-full bg-emerald-700 flex items-center justify-center font-bold text-white text-base shadow">
                DR
              </div>
              <span className="absolute bottom-0 right-0 w-3 h-3 bg-[#25D366] border-2 border-[#075E54] rounded-full" />
            </div>
            <div>
              <p className="font-semibold text-sm leading-tight">Dr. Clara Stirling</p>
              <p className="text-[11px] text-emerald-100 opacity-90">online · Academic Specialist</p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-emerald-100">
            <button type="button" aria-label="Video Call" className="hover:text-white transition"><Video className="w-5 h-5" /></button>
            <button type="button" aria-label="Voice Call" className="hover:text-white transition"><Phone className="w-5 h-5" /></button>
            <button type="button" aria-label="More Options" className="hover:text-white transition"><MoreVertical className="w-5 h-5" /></button>
          </div>
        </div>

        {/* WhatsApp Chat Background */}
        <div 
          className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3"
          style={{
            backgroundColor: '#efeae2',
            backgroundImage: `radial-gradient(#d1ccc0 0.75px, transparent 0.75px)`,
            backgroundSize: '24px 24px',
          }}
        >
          <div className="flex justify-center mb-4">
            <span className="bg-[#e1f3fb] text-[#111b21] text-[11px] font-medium px-3 py-1 rounded-lg shadow-sm border border-[#c9e8f7]">
              🔒 Messages are end-to-end encrypted within University-Tutors secure platform.
            </span>
          </div>

          {messages.map((m) => {
            const isStudent = m.role === 'student';
            return (
              <div key={m.id} className={`flex ${isStudent ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[82%] sm:max-w-[70%] rounded-lg px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap shadow-sm relative ${
                    isStudent
                      ? 'bg-[#d9fdd3] text-[#111b21] rounded-tr-none'
                      : 'bg-white text-[#111b21] rounded-tl-none'
                  }`}
                >
                  <p className="text-[11px] font-bold text-[#075E54] mb-0.5">
                    {isStudent ? 'Student' : 'Dr. Clara Stirling'}
                  </p>
                  <span className="break-words">{m.text}</span>
                  <div className="flex items-center justify-end gap-1 mt-1 select-none">
                    <span className="text-[10px] text-slate-500">{m.timestamp}</span>
                    {isStudent && <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />}
                  </div>
                </div>
              </div>
            );
          })}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-white text-[#111b21] rounded-lg rounded-tl-none px-4 py-3 text-xs shadow-sm flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#075E54] animate-bounce" />
                <span className="w-2 h-2 rounded-full bg-[#075E54] animate-bounce [animation-delay:0.2s]" />
                <span className="w-2 h-2 rounded-full bg-[#075E54] animate-bounce [animation-delay:0.4s]" />
                <span className="text-slate-500 font-medium">Specialist is typing...</span>
              </div>
            </div>
          )}
        </div>

        {/* WhatsApp Footer / Input Bar */}
        <form onSubmit={handleSend} className="bg-[#f0f2f5] px-4 py-3 flex items-center gap-3 border-t border-slate-300">
          <button type="button" aria-label="Insert Emoji" className="text-slate-500 hover:text-slate-700 transition">
            <Smile className="w-6 h-6" />
          </button>
          <button type="button" aria-label="Attach File" className="text-slate-500 hover:text-slate-700 transition">
            <Paperclip className="w-5 h-5" />
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a message..."
            className="flex-1 bg-white px-4 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:border-[#075E54] text-[#111b21] placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={!input.trim() || isLoading}
            className="w-11 h-11 rounded-full bg-[#075E54] hover:bg-[#064E46] disabled:opacity-50 text-white flex items-center justify-center shadow transition shrink-0"
            aria-label="Send message"
          >
            <Send className="w-5 h-5" />
          </button>
        </form>
      </div>
    </div>
  );
}
