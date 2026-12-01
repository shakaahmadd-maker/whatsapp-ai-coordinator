import React, { useState } from 'react';
import { Send, Paperclip, Smile, Phone, Video, MoreVertical, ShieldCheck, CheckCheck, Search, Filter, MessageSquare, Plus } from 'lucide-react';

interface ChatRoom {
  id: string;
  name: string;
  subject: string;
  lastMessage: string;
  time: string;
  unread: number;
  online: boolean;
  avatar: string;
}

interface ChatMessage {
  id: string;
  role: 'student' | 'tutor';
  text: string;
  timestamp: string;
}

export function TutorChatSimulator() {
  const [rooms, setRooms] = useState<ChatRoom[]>([
    {
      id: 'room-1',
      name: 'Tonetta Hawkins',
      subject: 'Math · GED',
      lastMessage: 'Could you please share the exam date and time so ...',
      time: '07:24 AM',
      unread: 2,
      online: true,
      avatar: 'TH',
    },
    {
      id: 'room-2',
      name: 'Maria Garcia',
      subject: 'Biology · Undergrad',
      lastMessage: 'If you change your mind, you can always refer frien...',
      time: '07:23 AM',
      unread: 0,
      online: true,
      avatar: 'MG',
    },
    {
      id: 'room-3',
      name: 'Angel',
      subject: 'Computer Science · Python',
      lastMessage: '¿En qué tipo de tarea académica necesitas ayuda ...',
      time: '07:22 AM',
      unread: 1,
      online: false,
      avatar: 'AN',
    },
    {
      id: 'room-4',
      name: 'Veena Shirke',
      subject: 'Chemistry · MCAT',
      lastMessage: "It's already 4 days passed, please share screensho...",
      time: '07:19 AM',
      unread: 0,
      online: true,
      avatar: 'VS',
    },
    {
      id: 'room-5',
      name: 'Christian Zhinin',
      subject: 'Business · MBA',
      lastMessage: 'already passed*',
      time: '07:17 AM',
      unread: 0,
      online: false,
      avatar: 'CZ',
    },
  ]);

  const [selectedRoomId, setSelectedRoomId] = useState<string>('room-1');
  const [searchQuery, setSearchQuery] = useState('');
  const [messagesMap, setMessagesMap] = useState<Record<string, ChatMessage[]>>({
    'room-1': [
      { id: '1', role: 'student', text: 'Hi, I need help with my GED math preparation and exam scheduling.', timestamp: '07:20 AM' },
      { id: '2', role: 'tutor', text: 'Hello Tonetta! I would be delighted to help you prepare. Which specific math topics do you find most challenging?', timestamp: '07:22 AM' },
      { id: '3', role: 'student', text: 'Mostly algebra and word problems.', timestamp: '07:23 AM' },
      {
        id: '4',
        role: 'tutor',
        text: 'Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.\n\nCreate your account on our official portal today:\n\n👉 *https://university-tutors.com/auth*\n\n┌─────────────────────────────┐\n│  *PORTAL SERVICES:*          │\n│  ✔ Create Requests Instantly │\n│  ✔ Submit Your Tasks Easily  │\n│  ✔ Track Your Task Live      │\n│  ✔ Talk With Tutor Anytime   │\n└─────────────────────────────┘\n\n🔒 *100% Secure & Confidential Platform*',
        timestamp: '07:24 AM',
      },
    ],
    'room-2': [
      { id: 'm1', role: 'student', text: 'Hello, I uploaded my biology lab report rubric.', timestamp: '07:21 AM' },
      { id: 'm2', role: 'tutor', text: 'Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.\n\nCreate your account on our official portal today:\n\n👉 *https://university-tutors.com/auth*\n\n┌─────────────────────────────┐\n│  *PORTAL SERVICES:*          │\n│  ✔ Create Requests Instantly │\n│  ✔ Submit Your Tasks Easily  │\n│  ✔ Track Your Task Live      │\n│  ✔ Talk With Tutor Anytime   │\n└─────────────────────────────┘\n\n🔒 *100% Secure & Confidential Platform*', timestamp: '07:23 AM' },
    ],
  });

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const activeRoom = rooms.find((r) => r.id === selectedRoomId) || rooms[0];
  const currentMessages = messagesMap[selectedRoomId] || [
    { id: 'def', role: 'tutor', text: `Hello! I am your academic specialist for ${activeRoom.name}. How can I assist you today?`, timestamp: '07:00 AM' }
  ];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userText = input.trim();
    setInput('');
    const newMsg: ChatMessage = {
      id: `stu-${Date.now()}`,
      role: 'student',
      text: userText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const updatedMsgs = [...currentMessages, newMsg];
    setMessagesMap({ ...messagesMap, [selectedRoomId]: updatedMsgs });
    setIsLoading(true);

    try {
      const res = await fetch('/api/webchat/test-incoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: activeRoom.name,
          email: `${activeRoom.name.toLowerCase().replace(/\s+/g, '')}@university.edu`,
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
        setMessagesMap({ ...messagesMap, [selectedRoomId]: serverMsgs });
      } else {
        throw new Error();
      }
    } catch {
      const portalReply: ChatMessage = {
        id: `tutor-${Date.now()}`,
        role: 'tutor',
        text: 'Please wait for 1 minute, I will get back shortly. If you are genuinely looking for support please let us know.\n\nCreate your account on our official portal today:\n\n👉 *https://university-tutors.com/auth*\n\n┌─────────────────────────────┐\n│  *PORTAL SERVICES:*          │\n│  ✔ Create Requests Instantly │\n│  ✔ Submit Your Tasks Easily  │\n│  ✔ Track Your Task Live      │\n│  ✔ Talk With Tutor Anytime   │\n└─────────────────────────────┘\n\n🔒 *100% Secure & Confidential Platform*',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessagesMap({ ...messagesMap, [selectedRoomId]: [...updatedMsgs, portalReply] });
    } finally {
      setIsLoading(false);
    }
  };

  const filteredRooms = rooms.filter((r) => 
    r.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
    r.subject.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="max-w-[1400px] mx-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col md:flex-row h-[780px] overflow-hidden">
        
        {/* WhatsApp Desktop Left Sidebar */}
        <div className="w-full md:w-[380px] bg-white border-r border-slate-200 flex flex-col shrink-0">
          {/* Sidebar Header */}
          <div className="bg-[#f0f2f5] px-4 py-3.5 flex items-center justify-between border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#075E54] text-white flex items-center justify-center font-bold shadow">
                CS
              </div>
              <span className="font-semibold text-slate-800 text-sm">Consultation Desk</span>
            </div>
            <div className="flex items-center gap-3 text-slate-600">
              <button type="button" aria-label="New Chat" className="p-2 hover:bg-slate-200 rounded-full transition"><Plus className="w-5 h-5" /></button>
              <button type="button" aria-label="Menu Options" className="p-2 hover:bg-slate-200 rounded-full transition"><MoreVertical className="w-5 h-5" /></button>
            </div>
          </div>

          {/* Search Bar */}
          <div className="p-3 bg-white border-b border-slate-100 flex items-center gap-2">
            <div className="flex-1 bg-[#f0f2f5] px-3 py-2 rounded-lg flex items-center gap-3 border border-transparent focus-within:border-[#075E54] transition">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search or start new chat"
                className="bg-transparent text-xs text-slate-800 focus:outline-none w-full placeholder:text-slate-400"
              />
            </div>
            <button type="button" aria-label="Filter Chats" className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg transition">
              <Filter className="w-4 h-4" />
            </button>
          </div>

          {/* Chat Rooms List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
            {filteredRooms.map((room) => {
              const isSelected = room.id === selectedRoomId;
              return (
                <div
                  key={room.id}
                  onClick={() => setSelectedRoomId(room.id)}
                  className={`flex items-center gap-3 px-4 py-3.5 cursor-pointer transition ${
                    isSelected ? 'bg-[#f0f2f5]' : 'hover:bg-[#f5f6f8]'
                  }`}
                >
                  <div className="relative shrink-0">
                    <div className="w-12 h-12 rounded-full bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-sm shadow-sm">
                      {room.avatar}
                    </div>
                    {room.online && (
                      <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-[#25D366] border-2 border-white rounded-full" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <p className="font-semibold text-sm text-slate-900 truncate">{room.name}</p>
                      <span className="text-[11px] text-slate-400 shrink-0">{room.time}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-slate-500 truncate">{room.lastMessage}</p>
                      {room.unread > 0 && (
                        <span className="bg-[#25D366] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0">
                          {room.unread}
                        </span>
                      )}
                    </div>
                    <span className="inline-block mt-1 text-[10px] bg-emerald-50 text-emerald-800 font-semibold px-2 py-0.5 rounded border border-emerald-200">
                      {room.subject}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* WhatsApp Desktop Right Chat Pane */}
        <div className="flex-1 flex flex-col bg-[#efeae2] relative">
          
          {/* Chat Header */}
          <div className="bg-[#f0f2f5] px-4 py-3 flex items-center justify-between border-b border-slate-300 z-10">
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-10 h-10 rounded-full bg-slate-300 text-slate-700 flex items-center justify-center font-bold text-sm shadow">
                  {activeRoom.avatar}
                </div>
                {activeRoom.online && (
                  <span className="absolute bottom-0 right-0 w-3 h-3 bg-[#25D366] border-2 border-white rounded-full" />
                )}
              </div>
              <div>
                <p className="font-semibold text-sm text-slate-900">{activeRoom.name}</p>
                <p className="text-[11px] text-slate-500">{activeRoom.online ? 'online' : 'last seen recently'} · {activeRoom.subject}</p>
              </div>
            </div>
            <div className="flex items-center gap-4 text-slate-600">
              <button type="button" aria-label="Video Call" className="p-2 hover:bg-slate-200 rounded-full transition"><Video className="w-5 h-5" /></button>
              <button type="button" aria-label="Voice Call" className="p-2 hover:bg-slate-200 rounded-full transition"><Phone className="w-5 h-5" /></button>
              <span className="h-5 w-[1px] bg-slate-300" />
              <button type="button" aria-label="Search Messages" className="p-2 hover:bg-slate-200 rounded-full transition"><Search className="w-5 h-5" /></button>
              <button type="button" aria-label="More Options" className="p-2 hover:bg-slate-200 rounded-full transition"><MoreVertical className="w-5 h-5" /></button>
            </div>
          </div>

          {/* Messages Scroll Area */}
          <div 
            className="flex-1 overflow-y-auto p-6 space-y-3"
            style={{
              backgroundColor: '#efeae2',
              backgroundImage: `radial-gradient(#d1ccc0 0.75px, transparent 0.75px)`,
              backgroundSize: '24px 24px',
            }}
          >
            <div className="flex justify-center my-2">
              <span className="bg-[#e1f3fb] text-[#111b21] text-[11px] font-medium px-3 py-1 rounded-lg shadow-sm border border-[#c9e8f7]">
                🔒 End-to-end encrypted tutor consultation room
              </span>
            </div>

            {currentMessages.map((m) => {
              const isStudent = m.role === 'student';
              return (
                <div key={m.id} className={`flex ${isStudent ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[72%] rounded-lg px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-sm relative ${
                      isStudent
                        ? 'bg-[#d9fdd3] text-[#111b21] rounded-tr-none'
                        : 'bg-white text-[#111b21] rounded-tl-none'
                    }`}
                  >
                    <p className="text-[11px] font-bold text-[#075E54] mb-0.5">
                      {isStudent ? activeRoom.name : 'Academic Specialist'}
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

          {/* WhatsApp Desktop Message Input Bar */}
          <form onSubmit={handleSend} className="bg-[#f0f2f5] px-4 py-3 flex items-center gap-3 border-t border-slate-300 z-10">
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
              className="flex-1 bg-white px-4 py-3 text-sm rounded-lg border border-slate-300 focus:outline-none focus:border-[#075E54] text-[#111b21] placeholder:text-slate-400 shadow-sm"
            />
            <button
              type="submit"
              disabled={!input.trim() || isLoading}
              className="w-12 h-12 rounded-full bg-[#075E54] hover:bg-[#064E46] disabled:opacity-50 text-white flex items-center justify-center shadow transition shrink-0"
              aria-label="Send message"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>

        </div>

      </div>
    </div>
  );
}
