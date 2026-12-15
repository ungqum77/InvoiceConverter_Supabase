import React from 'react';

/** 아이폰식 로딩 (막대 12개가 돌아가며 흐려짐). 일하는 동안 화면을 덮어 멈춘 것이 아님을 보여 준다 */
export const BusyOverlay: React.FC<{ text: string | null }> = ({ text }) => {
  if (!text) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/20" role="status" aria-live="polite">
      <style>{'@keyframes ios-spin-fade{from{opacity:1}to{opacity:.15}}'}</style>
      <div className="flex flex-col items-center gap-3 rounded-2xl bg-white/95 px-8 py-6 shadow-xl max-w-[80vw]">
        <div className="relative h-10 w-10">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="absolute left-[46%] top-0 h-[30%] w-[8%] rounded-full bg-slate-600"
              style={{ transform: `rotate(${i * 30}deg)`, transformOrigin: '50% 166%', animation: `ios-spin-fade 1s linear ${(i - 12) / 12}s infinite` }} />
          ))}
        </div>
        <div className="text-sm font-bold text-slate-700 text-center break-keep">{text}</div>
      </div>
    </div>
  );
};
