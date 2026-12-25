import React, { useMemo, useState } from 'react';
import { CheckCircle2, XCircle, RefreshCw, Search, X } from 'lucide-react';
import { DragGripIndicator, DraggableModalShell } from './FloatingWindow';
import {
  VerificationCategory,
  VerificationRow,
  runPhotoshopParityVerification,
} from '../engine/verificationMatrix';

interface VerificationMatrixModalProps {
  onClose: () => void;
}

const CATEGORIES: Array<'ALL' | VerificationCategory> = [
  'ALL',
  'Brush & Paint',
  'Brush Dynamics',
  'Eraser & Retouch',
  'Move & Selection',
  'Crop & Perspective',
  'Pen, Type & Shapes',
  'Layers, Masks & Smart Objects',
  'Preferences & Persistence',
];

export const VerificationMatrixModal: React.FC<VerificationMatrixModalProps> = ({ onClose }) => {
  const [rows, setRows] = useState<VerificationRow[]>(() => runPhotoshopParityVerification());
  const [category, setCategory] = useState<'ALL' | VerificationCategory>('ALL');
  const [query, setQuery] = useState('');

  const rerun = () => {
    setRows(runPhotoshopParityVerification());
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (category !== 'ALL' && r.category !== category) return false;
      if (!q) return true;
      return (
        r.toolName.toLowerCase().includes(q) ||
        r.referenceBehaviour.toLowerCase().includes(q) ||
        r.photoshopDBehaviour.toLowerCase().includes(q) ||
        r.actualTestResult.toLowerCase().includes(q)
      );
    });
  }, [rows, category, query]);

  const passedCount = rows.filter((r) => r.status === 'pass').length;
  const failedCount = rows.length - passedCount;

  return (
    <DraggableModalShell>
      {({ windowRef, dragging, resetPosition, headerProps }) => (
        <div
          ref={windowRef}
          className="bg-[#1b1d23] border border-[#3a3f4b] rounded-lg shadow-2xl w-[94vw] max-w-6xl max-h-[88vh] flex flex-col text-[12px] text-[#e5e7eb] overflow-hidden"
        >
          <div
            {...headerProps}
            className={`px-4 py-2.5 bg-[#22252c] border-b border-[#323640] flex items-center justify-between select-none ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <div className="flex items-center gap-3">
              <h3 className="text-[13px] font-semibold text-white">
                PHOTOSHOP D — Parity Verification Matrix
              </h3>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                  failedCount === 0
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-red-500/20 text-red-300 border border-red-500/40'
                }`}
              >
                {passedCount} / {rows.length} Passed
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={rerun}
                className="px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px] font-medium flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Re-Run All Checks
              </button>
              <DragGripIndicator onReset={resetPosition} />
              <button type="button" onClick={onClose} className="text-[#9ca3af] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-4 py-2.5 bg-[#181a1f] border-b border-[#2b2e36] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2 py-1 rounded text-[10.5px] transition-colors ${
                    category === cat
                      ? 'bg-[#2563eb] text-white'
                      : 'bg-[#242730] text-[#cbd5e1] hover:bg-[#2f3340]'
                  }`}
                >
                  {cat === 'ALL' ? 'All Sections' : cat}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#9ca3af] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter tool or assertion..."
                className="pl-7 pr-2.5 py-1 bg-[#121418] border border-[#323640] rounded text-[11px] text-white outline-none focus:border-[#3b82f6] w-56"
              />
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="sticky top-0 bg-[#20232a] border-b border-[#323640] text-[#93c5fd] z-10">
                <tr>
                  <th className="py-2 px-3 font-semibold w-44">Tool Name</th>
                  <th className="py-2 px-3 font-semibold">Reference Behaviour</th>
                  <th className="py-2 px-3 font-semibold">PHOTOSHOP D Behaviour</th>
                  <th className="py-2 px-3 font-semibold">Expected Result</th>
                  <th className="py-2 px-3 font-semibold">Actual Test Result</th>
                  <th className="py-2 px-3 font-semibold w-24 text-center">Status</th>
                  <th className="py-2 px-3 font-semibold w-40">Required Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#262932]">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-[#22252d] align-top">
                    <td className="py-2.5 px-3 font-medium text-white">
                      <div>{row.toolName}</div>
                      <div className="text-[9.5px] text-[#9ca3af] mt-0.5">{row.category}</div>
                    </td>
                    <td className="py-2.5 px-3 text-[#d1d5db]">{row.referenceBehaviour}</td>
                    <td className="py-2.5 px-3 text-[#d1d5db]">{row.photoshopDBehaviour}</td>
                    <td className="py-2.5 px-3 text-[#cbd5e1]">{row.expectedResult}</td>
                    <td className="py-2.5 px-3 font-mono text-[10.5px] text-[#93c5fd]">{row.actualTestResult}</td>
                    <td className="py-2.5 px-3 text-center">
                      {row.status === 'pass' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold text-[10px]">
                          <CheckCircle2 className="w-3 h-3" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/20 text-red-300 font-semibold text-[10px]">
                          <XCircle className="w-3 h-3" /> FAIL
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[#9ca3af]">{row.requiredFix}</td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#9ca3af]">
                      No verification checks match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-2 bg-[#181a1f] border-t border-[#2b2e36] flex items-center justify-between text-[11px] text-[#9ca3af]">
            <span>All checks execute live against PHOTOSHOP D brush, compositor, selection, crop, vector &amp; persistence engines.</span>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1 rounded bg-[#272a33] hover:bg-[#323642] text-white font-medium"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </DraggableModalShell>
  );
};
