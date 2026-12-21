import React, { useState } from 'react';
import { ShieldAlert, Lock, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';

export default function PermissionGateModal({ approval, onApprove, onDeny, isSubmitting }) {
  const [criticalChecked, setCriticalChecked] = useState(false);
  if (!approval) return null;

  const isCritical = approval.highest_level >= 4 || approval.requires_critical_verification;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className={`max-w-lg w-full rounded-2xl border bg-[#0D1119] p-6 shadow-2xl ${isCritical ? 'border-rose-500/50' : 'border-amber-500/40'}`}>
        <div className="flex items-start gap-3 mb-4">
          <div className={`p-2.5 rounded-xl border ${isCritical ? 'bg-rose-500/15 border-rose-500/40 text-rose-400' : 'bg-amber-500/15 border-amber-500/40 text-amber-400'}`}>
            {isCritical ? <Lock size={20} /> : <ShieldAlert size={20} />}
          </div>
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded border ${isCritical ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                Level {approval.highest_level} · {isCritical ? 'Critical Approval' : 'Confirmation Required'}
              </span>
            </div>
            <h3 className="text-base font-semibold text-white mt-1.5">
              JASPER CORE Permission Gate
            </h3>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed mb-3">
          {approval.final_response}
        </p>

        {Array.isArray(approval.subtasks) && approval.subtasks.length > 0 && (
          <div className="bg-black/40 border border-white/[0.07] rounded-xl p-3 mb-4 space-y-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Planned Operations</div>
            {approval.subtasks.map((st, idx) => (
              <div key={st.id || idx} className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-200 truncate">{st.description}</span>
                <span className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/[0.08]">
                  {st.agent} · L{st.level}
                </span>
              </div>
            ))}
          </div>
        )}

        {isCritical && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 mb-4 cursor-pointer">
            <input
              type="checkbox"
              checked={criticalChecked}
              onChange={(e) => setCriticalChecked(e.target.checked)}
              className="mt-0.5 accent-rose-500"
            />
            <span className="text-[11px] text-rose-200 leading-snug">
              <AlertTriangle size={12} className="inline mr-1 text-rose-400" />
              I understand this is a <strong>Level 4 Critical</strong> request and explicitly authorize proceeding with review inside the target module.
            </span>
          </label>
        )}

        <div className="flex items-center justify-end gap-2.5">
          <button
            onClick={onDeny}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <XCircle size={14} /> Deny & Cancel
          </button>
          <button
            onClick={() => onApprove(isCritical ? criticalChecked : true)}
            disabled={isSubmitting || (isCritical && !criticalChecked)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isCritical
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-amber-500 hover:bg-amber-400 text-black'
            }`}
          >
            <CheckCircle2 size={14} /> {isSubmitting ? 'Processing...' : isCritical ? 'Verify & Authorize' : 'Confirm & Proceed'}
          </button>
        </div>
      </div>
    </div>
  );
}
