import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, ChevronRight, Clock, Search, Maximize2, Minimize2 } from 'lucide-react';
import type { EscalationTicket } from '../types/agent';

interface EscalationsViewProps {
  tickets: EscalationTicket[];
  onToggleTicketStatus: (id: string) => void;
  onReturnToSimulator: () => void;
}

export const EscalationsView: React.FC<EscalationsViewProps> = ({
  tickets,
  onToggleTicketStatus,
  onReturnToSimulator,
}) => {
  const [filter, setFilter] = useState<'all' | 'Pending' | 'Resolved'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(tickets[0]?.id ?? null);
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const filtered = tickets.filter((t) => {
    const matchesStatus = filter === 'all' || t.status === filter;
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      t.reason.toLowerCase().includes(q) ||
      t.clientSummary.toLowerCase().includes(q) ||
      t.id.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  const activeTicket =
    filtered.find((t) => t.id === selectedId) ?? filtered[0] ?? null;

  if (tickets.length === 0) {
    return (
      <div className={isFullscreen ? "fixed inset-0 z-50 bg-[#F8FAFC] p-3 md:p-6 flex flex-col overflow-y-auto" : "max-w-3xl mx-auto"}>
        <div className="bg-white border border-slate-200 rounded-2xl lg:rounded-xl p-8 sm:p-10 text-center">
          <div className="flex justify-end mb-4">
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
              title={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
              aria-label={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#075E54]" /> : <Maximize2 className="w-4 h-4 text-[#075E54]" />}
            </button>
          </div>
          <h2 className="text-base font-display font-semibold text-slate-900">
            No Human Escalations Yet
          </h2>
          <p className="text-sm text-slate-600 mt-2 max-w-md mx-auto">
            When a client requests a live manager, reports a billing dispute, or asks something outside the Verified Knowledge Base, the escalation ticket appears here automatically.
          </p>
          <button
            type="button"
            onClick={onReturnToSimulator}
            className="mt-5 min-h-[44px] px-5 py-2.5 text-xs font-medium text-white bg-[#075E54] hover:bg-[#064E46] rounded-xl lg:rounded-lg transition-colors"
          >
            Test Escalation in Simulator
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={isFullscreen ? "fixed inset-0 z-50 bg-[#F8FAFC] p-3 md:p-6 flex flex-col overflow-y-auto" : "space-y-4"}>
      {/* Filter & Search Bar (hidden on mobile when inspecting a single ticket) */}
      <div
        className={`bg-white border border-slate-200 rounded-2xl lg:rounded-xl p-3.5 sm:p-4 flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          mobilePane === 'detail' ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg border border-slate-200 transition"
            title={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
            aria-label={isFullscreen ? "Exit Fullscreen" : "Expand to Fullscreen"}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4 text-[#075E54]" /> : <Maximize2 className="w-4 h-4 text-[#075E54]" />}
          </button>
        </div>
        <div className="grid grid-cols-3 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-xl sm:rounded-lg sm:w-fit">
          {(['all', 'Pending', 'Resolved'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`min-h-[38px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg sm:rounded-md transition-colors whitespace-nowrap ${
                filter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'all' ? 'All Tickets' : tab}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search reason or ticket ID..."
            className="w-full min-h-[42px] sm:min-h-0 pl-9 pr-3 py-2 text-[16px] sm:text-xs bg-white border border-slate-200 rounded-xl sm:rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
          />
        </div>
      </div>

      {/* Table (Desktop) + Touch List (Mobile) + Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Ticket List */}
        <div
          className={`lg:col-span-7 bg-white border border-slate-200 rounded-2xl lg:rounded-xl overflow-hidden ${
            mobilePane === 'detail' ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Mobile Interactive Tap List Rows */}
          <div className="lg:hidden divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500">
                No matching escalation tickets.
              </div>
            ) : (
              filtered.map((ticket) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(ticket.id);
                    setMobilePane('detail');
                  }}
                  className="w-full text-left px-4 py-3.5 min-h-[72px] flex items-center gap-3 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                        {ticket.id}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                        {ticket.createdAt}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 mt-1 line-clamp-1">
                      {ticket.reason}
                    </p>
                    <div className="flex items-center gap-2 mt-1 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          ticket.status === 'Pending'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {ticket.status === 'Pending' ? (
                          <Clock className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>{ticket.status}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500 truncate">{ticket.language}</span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <table className="hidden lg:table w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[12px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">Ticket</th>
                <th className="py-2.5 px-4">Trigger Reason</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((ticket) => {
                const isSelected = activeTicket?.id === ticket.id;
                return (
                  <tr
                    key={ticket.id}
                    onClick={() => setSelectedId(ticket.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-4 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {ticket.id}
                    </td>
                    <td className="py-3 px-4 text-slate-900 font-medium">
                      <p className="truncate max-w-[220px]">{ticket.reason}</p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          ticket.status === 'Pending'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {ticket.status === 'Pending' ? (
                          <Clock className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>{ticket.status}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right text-slate-500 tabular-nums whitespace-nowrap">
                      {ticket.createdAt}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-xs text-slate-500">
                    No matching escalation tickets.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Selected Ticket Transcript */}
        <div
          className={`lg:col-span-5 bg-white border border-slate-200 rounded-2xl lg:rounded-xl p-4 sm:p-5 ${
            mobilePane === 'detail' ? 'block' : 'hidden lg:block'
          }`}
        >
          {activeTicket ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setMobilePane('list')}
                className="lg:hidden min-h-[40px] -ml-1 px-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#075E54] hover:bg-emerald-50 rounded-lg"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>All Escalation Tickets</span>
              </button>

              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">
                    {activeTicket.id} · {activeTicket.language}
                  </p>
                  <h3 className="text-sm font-display font-semibold text-slate-900 mt-1">
                    {activeTicket.reason}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleTicketStatus(activeTicket.id)}
                  className="min-h-[44px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-xl sm:rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 whitespace-nowrap shrink-0"
                >
                  {activeTicket.status === 'Pending' ? 'Mark Resolved' : 'Reopen'}
                </button>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Conversation Transcript
                </p>
                <div className="space-y-2.5 max-h-[60vh] lg:max-h-80 overflow-y-auto pr-1">
                  {activeTicket.transcript.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl lg:rounded-lg bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                        <span className="font-semibold text-slate-700">
                          {item.role === 'user'
                            ? 'Client'
                            : item.role === 'human_agent'
                            ? 'Human Coordinator'
                            : 'Assistant'}
                        </span>
                        <span className="tabular-nums">{item.timestamp}</span>
                      </div>
                      <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                        {item.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Select a ticket to inspect its transcript.</p>
          )}
        </div>
      </div>
    </div>
  );
};
