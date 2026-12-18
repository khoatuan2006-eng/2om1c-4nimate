import React from 'react';
import { useVideoConfig, spring } from 'remotion';
import { valueAt } from '../model.mjs';
import { hash01 } from './math';
import { getTypographyPreset, panelTypographyRole, measureTextBox } from '../typography/index.mjs';
import { sketchyRectPaths, activeCaptionWordIndex } from '../composition/fx-presets.mjs';


/** Hand-drawn anime reaction emote (`shock` | `question` | `anger` | `sweat` | `spark` | `silence`) beside speaker head. */
export function EmoteOverlay({ fx, frame, doc }: { fx: any; frame: number; doc: any }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - fx.from);
  const dur = Math.max(1, fx.to - fx.from);
  const pop = spring({ frame: local, fps, durationInFrames: 12, config: { damping: 9, stiffness: 260, mass: 0.55 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  let dx = 0, dy = 0;
  const layer = fx.layerId ? doc?.layers?.[fx.layerId] : null;
  if (layer) {
    const v = valueAt(layer, frame);
    dx = (v.x ?? 0) - (layer.base?.x ?? 0);
    dy = (v.y ?? 0) - (layer.base?.y ?? 0);
  }
  const hRef = fx.height ?? 750;
  const sideDist = Math.max(115, Math.round(hRef * 0.18));
  const baseX = (fx.x ?? 960) + dx;
  const headY = Math.max(76, Math.round((fx.y ?? 960) + dy - hRef * 0.90));
  const autoRight = fx.side === 'right' ? true : fx.side === 'left' ? false : baseX < 1500;
  const ex = Math.round(Math.max(68, Math.min(1852, baseX + (autoRight ? sideDist : -sideDist))));
  const preset = fx.preset ?? 'shock';
  const tilt = autoRight ? 8 : -8;
  const pulse = 1 + Math.sin(local * 0.35) * 0.06;

  return <div style={{
    position: 'absolute', left: ex - 38, top: headY - 38, width: 76, height: 76, zIndex: fx.z ?? 9100,
    pointerEvents: 'none', opacity: fadeOut,
    transform: `scale(${pop * pulse}) rotate(${preset === 'anger' || preset === 'sweat' ? 0 : tilt}deg)`,
    transformOrigin: '50% 80%',
    filter: 'drop-shadow(2px 3px 0 rgba(15,23,42,0.85))',
  }}>
    <svg width={76} height={76} viewBox="0 0 76 76" style={{ overflow: 'visible' }}>
      {preset === 'shock' && (
        <g>
          <path d="M 32 10 L 44 10 L 41 44 L 35 44 Z" fill="#facc15" stroke="#18181b" strokeWidth={4} strokeLinejoin="round" />
          <circle cx="38" cy="57" r="6" fill="#ef4444" stroke="#18181b" strokeWidth={4} />
          <line x1="16" y1="18" x2="23" y2="23" stroke="#ef4444" strokeWidth={4} strokeLinecap="round" />
          <line x1="60" y1="18" x2="53" y2="23" stroke="#ef4444" strokeWidth={4} strokeLinecap="round" />
        </g>
      )}
      {preset === 'question' && (
        <g>
          <path d="M 25 24 C 25 11, 51 11, 51 24 C 51 33, 38 34, 38 44" fill="none" stroke="#18181b" strokeWidth={11} strokeLinecap="round" />
          <path d="M 25 24 C 25 11, 51 11, 51 24 C 51 33, 38 34, 38 44" fill="none" stroke="#38bdf8" strokeWidth={5.5} strokeLinecap="round" />
          <circle cx="38" cy="58" r="5.5" fill="#38bdf8" stroke="#18181b" strokeWidth={3.8} />
        </g>
      )}
      {preset === 'anger' && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 20 30 Q 32 30 32 18 M 56 30 Q 44 30 44 18 M 20 46 Q 32 46 32 58 M 56 46 Q 44 46 44 58" stroke="#18181b" strokeWidth={9.5} />
          <path d="M 20 30 Q 32 30 32 18 M 56 30 Q 44 30 44 18 M 20 46 Q 32 46 32 58 M 56 46 Q 44 46 44 58" stroke="#ef4444" strokeWidth={4.8} />
        </g>
      )}
      {preset === 'sweat' && (
        <g style={{ transform: `translateY(${Math.min(12, local * 0.35)}px)` }}>
          <path d="M 38 10 C 38 10, 56 34, 56 47 C 56 58, 48 65, 38 65 C 28 65, 20 58, 20 47 C 20 34, 38 10, 38 10 Z" fill="#7dd3fc" stroke="#18181b" strokeWidth={4.2} strokeLinejoin="round" />
          <ellipse cx="32" cy="46" rx="3.5" ry="7" fill="#ffffff" opacity={0.88} transform="rotate(-14 32 46)" />
        </g>
      )}
      {preset === 'spark' && (
        <g>
          <path d="M 38 8 L 44 30 L 66 36 L 44 42 L 38 64 L 32 42 L 10 36 L 32 30 Z" fill="#fde047" stroke="#18181b" strokeWidth={4} strokeLinejoin="round" />
          <path d="M 59 10 L 61 17 L 68 19 L 61 21 L 59 28 L 57 21 L 50 19 L 57 17 Z" fill="#ffffff" stroke="#18181b" strokeWidth={2.5} strokeLinejoin="round" />
        </g>
      )}
      {preset === 'silence' && (
        <g>
          <rect x="8" y="20" width="60" height="34" rx="16" fill="#fffdf5" stroke="#18181b" strokeWidth={4} />
          {[0, 1, 2].map(di => <circle key={di} cx={24 + di * 14} cy={37} r={3.8} fill="#18181b" opacity={(Math.floor(local / 6) % 3) >= di ? 1 : 0.25} />)}
        </g>
      )}
    </svg>
  </div>;
}

/** Deterministic jagged starburst polygon points for manga SHOUT bubble borders. */
function shoutBubblePoints(w: number, h: number, seed = 7) {
  const pts: string[] = [];
  const xStep = 72, yStep = 44;
  const push = (x: number, y: number) => pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  const amp = (i: number) => 10 + Math.round(hash01(seed * 31 + i) * 9);
  let idx = 0;
  for (let x = 14; x < w - 14; x += xStep) {
    push(x, -4);
    push(Math.min(w - 10, x + xStep * 0.5), -amp(idx++));
  }
  push(w + 4, 10);
  for (let y = 22; y < h - 16; y += yStep) {
    push(w + amp(idx++), y);
    push(w + 2, Math.min(h - 8, y + yStep * 0.5));
  }
  push(w - 8, h + 4);
  for (let x = w - 24; x > 16; x -= xStep) {
    push(x, h + amp(idx++));
    push(Math.max(10, x - xStep * 0.5), h + 2);
  }
  push(-4, h - 10);
  for (let y = h - 24; y > 16; y -= yStep) {
    push(-amp(idx++), y);
    push(-2, Math.max(10, y - yStep * 0.5));
  }
  return pts.join(' ');
}

/** Smooth scalloped anime thought-cloud SVG path around `(0..w, 0..h)`. */
function thoughtCloudPath(w: number, h: number) {
  const rx = Math.round(w), ry = Math.round(h);
  const topSteps = Math.max(4, Math.round(rx / 78)), sideSteps = Math.max(2, Math.round(ry / 56));
  let d = `M 18 ${Math.round(ry * 0.35)}`;
  const dx = rx / topSteps;
  for (let i = 0; i < topSteps; i++) {
    const x1 = i * dx + dx * 0.5, x2 = Math.min(rx - 12, (i + 1) * dx);
    d += ` Q ${x1.toFixed(1)} -16, ${x2.toFixed(1)} 8`;
  }
  const dy = ry / sideSteps;
  for (let i = 0; i < sideSteps; i++) {
    const y1 = i * dy + dy * 0.5, y2 = Math.min(ry - 8, (i + 1) * dy);
    d += ` Q ${(rx + 18).toFixed(1)} ${y1.toFixed(1)}, ${(rx - 6).toFixed(1)} ${y2.toFixed(1)}`;
  }
  for (let i = topSteps - 1; i >= 0; i--) {
    const x1 = i * dx + dx * 0.5, x2 = Math.max(12, i * dx);
    d += ` Q ${x1.toFixed(1)} ${(ry + 16).toFixed(1)}, ${x2.toFixed(1)} ${(ry - 8).toFixed(1)}`;
  }
  for (let i = sideSteps - 1; i >= 0; i--) {
    const y1 = i * dy + dy * 0.5, y2 = Math.max(12, i * dy);
    d += ` Q -18 ${y1.toFixed(1)}, 10 ${y2.toFixed(1)}`;
  }
  return d + ' Z';
}

/** Hand-drawn / HUD panel body rendered inside CreatedScene's EditDiv('story-panel'). */
export function ComicPanelBox({ panel, frame }: { panel: any; frame: number }) {
  const { fps } = useVideoConfig();
  const local = Math.max(0, frame - panel.from);
  const dur = Math.max(1, panel.to - panel.from);
  const pop = spring({ frame: local, fps, durationInFrames: panel.style === 'speech' ? 5 : 10, config: { damping: 12, stiffness: 320, mass: 0.68 } });
  const fadeOut = dur - local <= 4 ? Math.max(0, (dur - local) / 4) : 1;
  const style = panel.style ?? 'system';

  if (style === 'comic' || style === 'speech') {
    const boxW = panel.width ?? 880;
    const variant = panel.variant ?? 'normal';
    const isShout = style === 'speech' && variant === 'shout';
    const isThought = style === 'speech' && variant === 'thought';
    const isWhisper = style === 'speech' && variant === 'whisper';
    const isV2 = panel.typography === 'v2';
    const v2Preset = isV2 ? getTypographyPreset(panelTypographyRole(style, variant)) : null;
    const hPad = isV2 && v2Preset ? v2Preset.padX * 2 : (isThought ? 72 : isShout ? 64 : 52);
    const titleH = panel.title && style !== 'speech' ? 52 : 0;
    const v2Box = isV2 ? measureTextBox(panel.text ?? '', { role: panelTypographyRole(style, variant), maxWidth: Math.max(80, boxW - hPad) }) : null;
    const estH = v2Box
      ? Math.max(96, v2Box.height + (panel.title && style !== 'speech' ? 66 : 0))
      : Math.max(96, titleH + (isThought ? 48 : 44) + Math.max(1, Math.ceil((panel.text?.length ?? 12) / Math.max(16, (boxW - hPad) / 18.5))) * 48);
    const [p1, p2] = sketchyRectPaths(boxW, estH, 5, panel.seed ?? 11);

    // Compute speaker-anchored tail geometry relative to the bubble box (kept compact outside faces)
    let edge: 'bottom' | 'left' | 'right' = 'bottom';
    let tailAnchor = panel.side === 'left' ? boxW - 56 : 56;
    let dx = panel.side === 'left' ? 28 : -28;
    let dy = 32;
    if (typeof panel.left === 'number' && typeof panel.top === 'number' && typeof panel.tailTipX === 'number' && typeof panel.tailTipY === 'number') {
      if (panel.tailTipX > panel.left + boxW + 18) {
        edge = 'right';
        dx = Math.min(46, Math.max(22, panel.tailTipX - (panel.left + boxW)));
        dy = Math.min(30, Math.max(-18, (panel.tailTipY - (panel.top + estH * 0.66)) * 0.45));
      } else if (panel.tailTipX < panel.left - 18) {
        edge = 'left';
        dx = -Math.min(46, Math.max(22, panel.left - panel.tailTipX));
        dy = Math.min(30, Math.max(-18, (panel.tailTipY - (panel.top + estH * 0.66)) * 0.45));
      } else {
        edge = 'bottom';
        tailAnchor = Math.max(46, Math.min(boxW - 46, panel.tailTipX - panel.left));
        dx = Math.max(-40, Math.min(40, (panel.tailTipX - (panel.left + tailAnchor)) * 0.6));
        dy = Math.min(38, Math.max(20, panel.tailTipY - (panel.top + estH)));
      }
    }

    const bubbleFill = variant === 'shout' ? '#fffbeb' : isWhisper ? '#f1f5f9' : '#fffdf7';
    const renderTail = () => {
      if (style !== 'speech' || panel.noTail === true) return null;
      if (variant === 'thought' || isWhisper) {
        const sx = edge === 'right' ? boxW + 6 : edge === 'left' ? -6 : tailAnchor;
        const sy = edge === 'bottom' ? estH + 4 : estH * 0.68;
        return <svg width={1} height={1} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          {[0.25, 0.58, 0.88].map((t, i) => {
            const r = i === 0 ? 10 : i === 1 ? 7 : 4.5;
            return <circle key={i} cx={sx + dx * t} cy={sy + dy * t} r={r} fill={bubbleFill} stroke="#475569" strokeWidth={isWhisper ? 2.5 : 3.5} strokeDasharray={isWhisper ? '4 3' : undefined} />;
          })}
        </svg>;
      }
      if (edge === 'right') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        return <svg width={1} height={1} style={{ position: 'absolute', left: boxW - 4, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <path d={`M 0 ${y0} L ${dx} ${(y0 + y1) / 2 + dy} L 0 ${y1} Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
          <line x1={0} y1={y0 + 2} x2={0} y2={y1 - 2} stroke={bubbleFill} strokeWidth={6} />
        </svg>;
      }
      if (edge === 'left') {
        const y0 = Math.round(estH * 0.54), y1 = Math.min(estH - 14, y0 + 24);
        return <svg width={1} height={1} style={{ position: 'absolute', left: 4, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <path d={`M 0 ${y0} L ${dx} ${(y0 + y1) / 2 + dy} L 0 ${y1} Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
          <line x1={0} y1={y0 + 2} x2={0} y2={y1 - 2} stroke={bubbleFill} strokeWidth={6} />
        </svg>;
      }
      return <svg width={1} height={1} style={{ position: 'absolute', left: tailAnchor, top: '100%', overflow: 'visible', pointerEvents: 'none' }}>
        <path d={`M -12 -3 L ${dx} ${dy} L 14 -3 Z`} fill={bubbleFill} stroke="#17242b" strokeWidth={4.5} strokeLinejoin="round" />
        <line x1={-10} y1={-3} x2={12} y2={-3} stroke={bubbleFill} strokeWidth={7} />
      </svg>;
    };

    const bg = isThought || isShout ? 'transparent' : isWhisper ? 'rgba(241,245,249,0.95)' : 'rgba(255,253,245,0.97)';
    const boxShadow = isThought || isShout ? 'none' : isWhisper ? '4px 5px 0 rgba(71,85,105,0.45)' : style === 'speech' ? `7px 8px 0 ${panel.speakerColor ?? 'rgba(23,36,43,0.88)'}` : '10px 12px 0 rgba(23,36,43,0.90)';
    const filterCss = isShout ? `drop-shadow(7px 8px 0 ${panel.speakerColor ?? 'rgba(220,38,38,0.82)'})` : isThought ? 'drop-shadow(5px 6px 0 rgba(23,36,43,0.72))' : undefined;
    const progress = Math.max(0, Math.min(0.999999, local / dur));
    const speechText = String(panel.text ?? '');
    const activeIdx = style === 'speech' && panel.highlightWords === true ? activeCaptionWordIndex(speechText, progress) : -1;
    const speechWords = activeIdx >= 0 ? speechText.split(' ') : null;

    return <div style={{
      position: 'relative',
      padding: isV2 && v2Preset ? `${v2Preset.padY}px ${v2Preset.padX}px` : (isThought ? '24px 36px' : isShout ? '22px 32px' : style === 'speech' ? '20px 28px' : '28px 36px'),
      background: bg,
      color: isWhisper ? '#334155' : '#17242b',
      ...(isV2 && v2Preset ? { fontFamily: v2Preset.fontFamily } : {}),
      fontSize: isV2 && v2Preset ? v2Preset.fontSize : (style === 'speech' ? (isShout ? 38 : 36) : 38),
      fontWeight: isV2 && v2Preset ? v2Preset.fontWeight : (isShout ? 800 : isWhisper ? 600 : style === 'speech' ? 700 : 500),
      fontStyle: (isV2 && v2Preset ? v2Preset.italic : isWhisper) ? 'italic' : 'normal',
      lineHeight: isV2 && v2Preset ? v2Preset.lineHeight : 1.34,
      whiteSpace: 'pre-wrap',
      textAlign: 'left',
      opacity: fadeOut,
      transform: `scale(${0.92 + 0.08 * pop})`,
      transformOrigin: '50% 60%',
      boxShadow,
      filter: filterCss,
      borderRadius: isThought ? 34 : isWhisper ? 18 : style === 'speech' ? 14 : 6,
    }}>
      {isShout ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <polygon points={shoutBubblePoints(boxW, estH, panel.seed ?? 11)} fill="#fffbeb" stroke="#18181b" strokeWidth={5.5} strokeLinejoin="round" />
        </svg>
      ) : isThought ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <path d={thoughtCloudPath(boxW, estH)} fill="#f8fafc" stroke="#17242b" strokeWidth={4.8} strokeLinejoin="round" />
        </svg>
      ) : isWhisper ? (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <rect x={2} y={2} width={Math.max(10, boxW - 4)} height={Math.max(10, estH - 4)} rx={16} fill="none" stroke="#475569" strokeWidth={3.5} strokeDasharray="10 7" />
        </svg>
      ) : (
        <svg width={boxW} height={estH} viewBox={`0 0 ${boxW} ${estH}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' }}>
          <path d={p1} fill="none" stroke="#17242b" strokeWidth={5.5} strokeLinejoin="round" />
          <path d={p2} fill="none" stroke="#17242b" strokeWidth={2.5} strokeLinejoin="round" opacity={0.78} />
        </svg>
      )}
      {renderTail()}
      {style === 'speech' && panel.title && (
        <div style={{
          position: 'absolute', top: -18, left: 20, zIndex: 2,
          padding: '2px 12px', borderRadius: 8,
          background: panel.speakerColor ?? '#0f172a', color: '#ffffff',
          border: '2.5px solid #0f172a', fontSize: 20, fontWeight: 800,
          letterSpacing: '0.02em', boxShadow: '2px 3px 0 rgba(15,23,42,0.55)',
        }}>{panel.title}</div>
      )}
      {panel.title && style !== 'speech' && (
        <div style={{ position: 'relative', zIndex: 1, fontSize: 40, fontWeight: 900, color: '#0f172a', marginBottom: 12, borderBottom: '2.5px solid #17242b', paddingBottom: 8 }}>{panel.title}</div>
      )}
      <div style={{ position: 'relative', zIndex: 1 }}>
        {speechWords
          ? speechWords.map((w, wi) => <React.Fragment key={wi}>{wi > 0 ? ' ' : null}<span style={wi <= activeIdx ? { color: isWhisper ? '#1e293b' : '#0f172a' } : { color: isWhisper ? '#64748b' : '#475569' }}>{w}</span></React.Fragment>)
          : panel.text}
      </div>
    </div>;
  }

  // Holographic HUD 'system' panel with minimalist cyan brackets + subtle scanlines + spring
  const sysPreset = panel.typography === 'v2' ? getTypographyPreset('system') : null;
  const corner = (pos: React.CSSProperties, bw: string) => <span style={{ position: 'absolute', width: 20, height: 20, borderColor: '#67e8f9', borderStyle: 'solid', borderWidth: bw, pointerEvents: 'none', ...pos }} />;
  return <div style={{
    position: 'relative', padding: sysPreset ? `${sysPreset.padY}px ${sysPreset.padX}px` : '28px 34px', border: '2px solid rgba(103,232,249,0.58)', borderRadius: 14,
    backgroundColor: 'rgba(4,20,36,0.93)',
    backgroundImage: 'repeating-linear-gradient(0deg, rgba(103,232,249,0.04) 0px, rgba(103,232,249,0.04) 2px, transparent 2px, transparent 6px), linear-gradient(180deg, rgba(6,34,58,0.65), rgba(2,12,24,0.85))',
    color: '#e5fbff', ...(sysPreset ? { fontFamily: sysPreset.fontFamily, fontWeight: sysPreset.fontWeight } : {}), fontSize: sysPreset ? sysPreset.fontSize : 38, lineHeight: sysPreset ? sysPreset.lineHeight : 1.45, whiteSpace: 'pre-wrap', textAlign: 'left',
    opacity: fadeOut, transform: `scale(${0.92 + 0.08 * pop})`, transformOrigin: '50% 50%',
    boxShadow: '0 0 28px rgba(34,211,238,0.22), 0 14px 34px rgba(0,0,0,0.52)',
  }}>
    {corner({ top: -2, left: -2 }, '4px 0 0 4px')}
    {corner({ top: -2, right: -2 }, '4px 4px 0 0')}
    {corner({ bottom: -2, left: -2 }, '0 0 4px 4px')}
    {corner({ bottom: -2, right: -2 }, '0 4px 4px 0')}
    {panel.title && <div style={{ fontSize: 40, fontWeight: 800, color: '#8ff5ff', marginBottom: 14, borderBottom: '1px solid rgba(134,222,236,.38)', paddingBottom: 10, letterSpacing: '0.02em' }}>{panel.title}</div>}
    <div style={{ position: 'relative', zIndex: 1 }}>{panel.text}</div>
  </div>;
}
