import React from 'react';
import RootLogo from './RootLogo';

/**
 * Shown while the browser is busy preparing a tree, so it must stay cheap: only
 * the ring and the logo move, and the glow is painted once. Animating a blurred
 * glow delayed the tree itself by a tenth on a computer without a graphics chip.
 */
const LoadingMark: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="relative" aria-hidden="true">
    <div className="absolute inset-[-150%] bg-[radial-gradient(closest-side,rgba(16,185,129,0.12),transparent)]"></div>
    <div className={`relative z-10 ${compact ? 'w-20 h-20' : 'w-32 h-32'} rounded-full border border-white/5 flex items-center justify-center bg-black/20 shadow-inner`}>
      <div className={`absolute inset-0 rounded-full ${compact ? 'border-4' : 'border-[6px]'} border-emerald-950/50 border-t-emerald-500 animate-spin motion-reduce:animate-none`}></div>
      <RootLogo size={compact ? 64 : 104} shape="circle" blend zoom={0.92} className="animate-pulse motion-reduce:animate-none" />
    </div>
  </div>
);

export default LoadingMark;
