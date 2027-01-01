import React, { useState } from 'react';
import { ShieldAlert, Lock, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';

export default function PermissionGateModal({ approval, onApprove, onDeny, onCancel, isSubmitting }) {
  const [criticalChecked, setCriticalChecked] = useState(false);
  if (!approval) return null;

  const isCritical = approval.risk_level === 'CRITICAL' || approval.highest_level >= 4 || approval.requires_critical_verification;
  const riskLabel = approval.risk_level || (isCritical ? 'CRITICAL' : 'MEDIUM');

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className={`max-w-lg w-full rounded-2xl border bg-[#0D1119] p-6 shadow-2xl ${isCritical ? 'border-rose-500/50' : 'border-amber-500/40'}`}>
        <div className="flex items-start gap-3 mb-4">
          <div className={`p-2.5 rounded-xl border ${isCritical ? 'bg-rose-500/15 border-rose-500/40 text-rose-400' : 'bg-amber-500/15 border-amber-500/40 text-amber-400'}`}>
            {isCritical ? <Lock size={20} /> : <ShieldAlert size={20} />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded border ${isCritical ? 'bg-rose-500/15 text-rose-300 border-rose-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                {riskLabel} RISK · {approval.execution_environment || 'CLOUD'}
              </span>
              {approval.primary_agent && (
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  {String(approval.primary_agent).toUpperCase()}
                </span>
              )}
            </div>
            <h3 className="text-base font-semibold text-white mt-1.5">
              JASPER CORE Permission Gate
            </h3>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed mb-3 whitespace-pre-wrap">
          {approval.final_response}
        </p>

        {(approval.target_resource || (Array.isArray(approval.required_permissions) && approval.required_permissions.length > 0)) && (
          <div className="bg-black/35 border border-white/[0.07] rounded-xl p-3 mb-3 space-y-1 text-[11px] font-mono text-slate-300">
            {approval.action && <div>Action: <span className="text-white">{approval.action}</span></div>}
            {approval.target_resource && <div>Target: <span className="text-cyan-200">{approval.target_resource}</span></div>}
            {Array.isArray(approval.required_permissions) && approval.required_permissions.length > 0 && (
              <div>Permissions: <span className="text-amber-200">{approval.required_permissions.join(', ')}</span></div>
            )}
          </div>
        )}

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
              I understand this is a <strong>{riskLabel} Risk</strong> operation and explicitly authorize proceeding with this single-use approval token.
            </span>
          </label>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {onCancel && (
            <button
              onClick={onCancel}
              disabled={isSubmitting}
              className="px-3.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-white/[0.08] text-slate-300 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
          )}
          <button
            onClick={onDeny}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.1] text-slate-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <XCircle size={14} /> Reject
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
            <CheckCircle2 size={14} /> {isSubmitting ? 'Processing...' : isCritical ? 'Approve & Authorize' : 'Approve'}
          </button>
        </div>
      </div>
    </div>
  );
}
