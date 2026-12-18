import React from 'react';
import { TITLE_CARD_THEMES, steppedJitter } from '../composition/fx-presets.mjs';
import { interpolate, spring, useVideoConfig } from 'remotion';
import { CLAMP, safeId, VIETNAMESE_DISPLAY_FONT } from './shared';

const CINEMA_SERIF_FONT = 'Cambria, "Constantia", "Times New Roman", serif';

/** Reusable kinetic Vietnamese Title Card / Faction Banner / Chapter Flash / Cinema Poster Title for anime OPs. */
export function TitleCardOverlay({ fx, frame }: { fx: any; frame: number }) {
  const { fps } = useVideoConfig();
  const dur = Math.max(1, fx.to - fx.from);
  const local = Math.max(0, frame - fx.from);
  const style = fx.style ?? 'hero-title';
  const theme = (TITLE_CARD_THEMES as any)[fx.theme] ?? TITLE_CARD_THEMES.crimson;
  const uid = safeId(fx.id);

  if(style==='cinema-title'){
    const fadeOut=dur-local<=10?Math.max(0,(dur-local)/10):1;
    const fadeIn=interpolate(local,[0,14],[0,1],CLAMP);
    const revealPct=interpolate(local,[0,18],[0,100],CLAMP);
    const easeReveal=1-Math.pow(1-revealPct/100,3);
    const subOp=interpolate(local,[10,24],[0,1],CLAMP);
    const breathEm=(local/Math.max(1,dur))*0.025;
    const lines=String(fx.title??'').split(/\n+/).map(s=>s.trim()).filter(Boolean);
    const isLeft=fx.side!=='center'&&fx.side!=='right';
    const isRight=fx.side==='right';
    const containerPos:React.CSSProperties=isLeft
      ?{left:108,bottom:136,textAlign:'left',alignItems:'flex-start'}
      :isRight
        ?{right:108,bottom:136,textAlign:'right',alignItems:'flex-end'}
        :{left:0,right:0,bottom:124,textAlign:'center',alignItems:'center'};
    const mistBg=isLeft
      ?'radial-gradient(ellipse 56% 52% at 22% 82%, rgba(4,6,12,0.84) 0%, rgba(4,6,12,0.46) 54%, transparent 100%)'
      :isRight
        ?'radial-gradient(ellipse 56% 52% at 78% 82%, rgba(4,6,12,0.84) 0%, rgba(4,6,12,0.46) 54%, transparent 100%)'
        :'linear-gradient(to top, rgba(4,6,10,0.84) 0%, rgba(4,6,10,0.52) 32%, transparent 62%)';
    return <div style={{position:'absolute',inset:0,zIndex:fx.z??9350,pointerEvents:'none',opacity:fadeIn*fadeOut}}>
      <div style={{position:'absolute',inset:0,background:mistBg}}/>
      <div style={{
        position:'absolute',...containerPos,
        display:'flex',flexDirection:'column',
        clipPath:`inset(0 ${(100-easeReveal*100).toFixed(1)}% 0 0)`,
      }}>
        {lines.map((ln,i)=>{
          const isAccent=lines.length>1&&i===lines.length-1;
          return <div key={i} style={{
            fontFamily:CINEMA_SERIF_FONT,
            fontSize:isAccent?(isLeft||isRight?114:120):(isLeft||isRight?82:92),
            fontWeight:700,
            lineHeight:1.08,
            letterSpacing:`${(isAccent?0.075:0.105)+breathEm}em`,
            color:isAccent?'#f5b971':'#f7f2e8',
            textShadow:isAccent?'0 5px 22px rgba(2,4,8,0.88)':'0 4px 18px rgba(2,4,8,0.84)',
            userSelect:'none',
          }}>{ln}</div>;
        })}
        {fx.subtitle&&<div style={{
          marginTop:18,display:'flex',alignItems:'center',gap:18,opacity:subOp,
        }}>
          <div style={{width:54,height:1.5,background:'rgba(232,223,208,0.72)'}}/>
          <div style={{
            fontFamily:'"Segoe UI", Arial, sans-serif',
            fontSize:21,fontWeight:600,letterSpacing:'0.22em',textTransform:'uppercase',
            color:'#e8dfd0',textShadow:'0 2px 10px rgba(2,4,8,0.9)',
          }}>{fx.subtitle}</div>
          {!isLeft&&<div style={{width:54,height:1.5,background:'rgba(232,223,208,0.72)'}}/>}
        </div>}
      </div>
    </div>;
  }

  if(style==='cinema-tag'){
    const fadeOut=dur-local<=6?Math.max(0,(dur-local)/6):1;
    const slide=interpolate(local,[0,10],[1,0],CLAMP);
    const easeSlide=slide*slide*slide;
    const isRight=fx.side==='right';
    const tx=(isRight?1:-1)*easeSlide*90;
    const pos:React.CSSProperties=isRight
      ?{right:92,top:fx.y??780,textAlign:'right'}
      :{left:92,top:fx.y??780,textAlign:'left'};
    return <div style={{
      position:'absolute',...pos,zIndex:fx.z??9350,pointerEvents:'none',
      opacity:fadeOut*Math.min(1,local/5),
      transform:`translateX(${tx.toFixed(1)}px)`,
    }}>
      <div style={{
        display:'inline-block',
        padding:'12px 26px',
        background:'rgba(6,9,16,0.86)',
        borderLeft:isRight?undefined:'4px solid #e8dfd0',
        borderRight:isRight?'4px solid #e8dfd0':undefined,
        boxShadow:'0 8px 24px rgba(0,0,0,0.55)',
      }}>
        <div style={{
          fontFamily:CINEMA_SERIF_FONT,
          fontSize:44,fontWeight:700,lineHeight:1.1,letterSpacing:'0.14em',textTransform:'uppercase',
          color:'#f7f2e8',textShadow:'0 2px 10px rgba(0,0,0,0.85)',
        }}>{fx.title}</div>
      </div>
    </div>;
  }

  if (style === 'faction-banner') {
    const slide = spring({ frame: local, fps, durationInFrames: 14, config: { damping: 13, stiffness: 240, mass: 0.7 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    const isRight = fx.side === 'right';
    const tx = (isRight ? 1 : -1) * (1 - slide) * 480;
    const shineX = interpolate(local, [8, 30], [-140, 120], CLAMP);
    const posStyle: React.CSSProperties = isRight
      ? { right: 68, top: fx.y ?? 810, textAlign: 'right' }
      : { left: 68, top: fx.y ?? 810, textAlign: 'left' };
    return <div style={{
      position: 'absolute', ...posStyle, zIndex: fx.z ?? 9350, pointerEvents: 'none',
      opacity: fadeOut * Math.min(1, local / 4),
      transform: `translateX(${tx.toFixed(1)}px) skewX(-12deg)`,
      fontFamily: VIETNAMESE_DISPLAY_FONT,
    }}>
      <div style={{
        position: 'relative', overflow: 'hidden',
        padding: '14px 34px',
        background: `linear-gradient(105deg, rgba(6,8,16,0.92) 0%, ${theme.dark}ee 68%, rgba(6,8,16,0.88) 100%)`,
        borderLeft: isRight ? undefined : `7px solid ${theme.primary}`,
        borderRight: isRight ? `7px solid ${theme.primary}` : undefined,
        borderTop: `2px solid ${theme.primary}88`,
        borderBottom: `2px solid ${theme.primary}88`,
        boxShadow: `0 10px 28px rgba(0,0,0,0.65), 0 0 22px ${theme.glow}`,
      }}>
        <div style={{
          position: 'absolute', top: 0, bottom: 0, left: `${shineX}%`, width: '34%',
          background: `linear-gradient(90deg, transparent, rgba(255,255,255,0.24), transparent)`,
          pointerEvents: 'none',
        }} />
        <div style={{ transform: 'skewX(12deg)' }}>
          <div style={{
            fontSize: 40, fontWeight: 900, lineHeight: 1.12, letterSpacing: '0.04em', textTransform: 'uppercase',
            color: theme.textTop, textShadow: `0 2px 10px ${theme.glow}, 2px 3px 0 #050509`,
          }}>{fx.title}</div>
          {fx.subtitle && <div style={{
            marginTop: 4, fontSize: 19, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase',
            color: theme.secondary, textShadow: '0 2px 6px rgba(0,0,0,0.9)',
          }}>{fx.subtitle}</div>}
        </div>
      </div>
    </div>;
  }

  if (style === 'chapter-flash') {
    const pop = spring({ frame: local, fps, durationInFrames: 12, config: { damping: 11, stiffness: 280, mass: 0.65 } });
    const fadeOut = dur - local <= 6 ? Math.max(0, (dur - local) / 6) : 1;
    const sc = 0.82 + 0.18 * pop + (local < 6 ? (1 - local / 6) * 0.32 : 0);
    const rgb = local < 8 ? (1 - local / 8) * 7 : 0;
    const pos: React.CSSProperties =
      fx.side === 'left' ? { left: 84, top: fx.y ?? 220, textAlign: 'left' } :
        fx.side === 'right' ? { right: 84, top: fx.y ?? 220, textAlign: 'right' } :
          { left: 0, right: 0, top: fx.y ?? 200, textAlign: 'center' };
    const textBase: React.CSSProperties = {
      fontFamily: VIETNAMESE_DISPLAY_FONT,
      fontSize: 84, fontWeight: 900, lineHeight: 1.05, letterSpacing: '0.04em', textTransform: 'uppercase',
      userSelect: 'none',
    };
    return <div style={{
      position: 'absolute', ...pos, zIndex: fx.z ?? 9350, pointerEvents: 'none',
      opacity: fadeOut * Math.min(1, local / 3),
      transform: `rotate(-4deg) scale(${sc.toFixed(4)})`, transformOrigin: '50% 50%',
    }}>
      <div style={{ position: 'relative', display: 'inline-block', padding: '8px 24px' }}>
        <div style={{
          position: 'absolute', left: '-6%', right: '-6%', top: '46%', height: 12,
          background: `linear-gradient(90deg, transparent, ${theme.primary}, transparent)`,
          opacity: 0.75, transform: 'skewX(-18deg)', filter: 'blur(1px)',
        }} />
        {rgb > 0.5 && <>
          <div style={{ ...textBase, position: 'absolute', inset: '8px 24px', color: '#22d3ee', transform: `translate(${rgb.toFixed(1)}px, -2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{fx.title}</div>
          <div style={{ ...textBase, position: 'absolute', inset: '8px 24px', color: theme.primary, transform: `translate(${(-rgb).toFixed(1)}px, 2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{fx.title}</div>
        </>}
        <div style={{
          ...textBase, position: 'relative', color: '#ffffff',
          WebkitTextStroke: '6px #09090b', paintOrder: 'stroke fill',
          filter: `drop-shadow(0 6px 18px ${theme.glow}) drop-shadow(4px 6px 0 #09090b)`,
        }}>{fx.title}</div>
      </div>
    </div>;
  }

  // Default: hero-title (dramatic center OP title slam + geometric chakra crest + metallic shine)
  const fadeOut = dur - local <= 10 ? Math.max(0, (dur - local) / 10) : 1;
  const vignetteOp = interpolate(local, [0, 10], [0, 1], CLAMP) * fadeOut;
  const flareP = interpolate(local, [0, 14], [0, 1], CLAMP);
  const flareOp = interpolate(local, [0, 3, 14], [0.9, 1, 0], CLAMP);
  const barW = interpolate(local, [8, 26], [0, 680], CLAMP);
  const subOp = interpolate(local, [14, 26], [0, 1], CLAMP);
  const subY = interpolate(local, [14, 26], [18, 0], CLAMP);
  const shinePos = interpolate(local, [26, 62], [-30, 130], CLAMP);
  const shineOp = local >= 26 && local <= 62 ? Math.sin(((local - 26) / 36) * Math.PI) ** 3 * 0.45 : 0;
  const words = String(fx.title ?? '').trim().split(/\s+/).filter(Boolean);
  const crest = fx.crest ?? 'spiral';
  const flameTongues = Array.from({ length: 9 }, (_, i) => {
    const cx = 960 + (i - 4) * 108 + steppedJitter(3800 + i, frame, 3) * 14;
    const fh = 180 + ((i + 1) % 3) * 82 + steppedJitter(3840 + i, frame, 3) * 34;
    const tipX = cx + steppedJitter(3880 + i, frame, 3) * 22;
    const baseY = 690 + Math.abs(i - 4) * 8;
    const tipY = baseY - fh;
    return {
      outer: `M ${cx - 54} ${baseY} Q ${cx - 38} ${baseY - fh * 0.52} ${tipX} ${tipY} Q ${cx + 38} ${baseY - fh * 0.52} ${cx + 54} ${baseY} Z`,
      inner: `M ${cx - 24} ${baseY} Q ${cx - 16} ${baseY - fh * 0.44} ${tipX} ${tipY + 40} Q ${cx + 16} ${baseY - fh * 0.44} ${cx + 24} ${baseY} Z`,
    };
  });

  return <div style={{
    position: 'absolute', inset: 0, zIndex: fx.z ?? 9350, pointerEvents: 'none',
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    fontFamily: VIETNAMESE_DISPLAY_FONT,
    opacity: fadeOut,
    // y = screen height of the title's centre (540 = middle), so faces can stay clear above a low title.
    transform: Number.isFinite(fx.y) ? `translateY(${fx.y - 540}px)` : undefined,
  }}>
    <div style={{
      position: 'absolute', inset: 0, opacity: vignetteOp,
      background: 'radial-gradient(ellipse 72% 48% at 50% 50%, rgba(4,4,10,0.84) 0%, rgba(4,4,10,0.48) 58%, transparent 100%)',
    }} />
    <svg width={1920} height={1080} viewBox="0 0 1920 1080" style={{ position: 'absolute', inset: 0, opacity: vignetteOp * 0.72, mixBlendMode: 'screen', pointerEvents: 'none', maskImage: 'linear-gradient(to top, transparent 34%, black 46%, black 100%)', WebkitMaskImage: 'linear-gradient(to top, transparent 34%, black 46%, black 100%)' }}>
      {flameTongues.map((fl, i) => <g key={i}>
        <path d={fl.outer} fill={theme.primary} opacity={0.55} style={{ filter: `drop-shadow(0 0 14px ${theme.primary})` }} />
        <path d={fl.inner} fill={theme.secondary} opacity={0.62} />
      </g>)}
    </svg>
    {crest !== 'none' && <svg width={520} height={520} viewBox="0 0 520 520" style={{
      position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
      opacity: vignetteOp * 0.42, mixBlendMode: 'screen',
    }}>
      <g transform={`translate(260,260) rotate(${(local * 0.85).toFixed(1)})`}>
        <circle r={220} fill="none" stroke={theme.primary} strokeWidth={3.5} strokeDasharray="24 14 8 14" />
        <circle r={198} fill="none" stroke={theme.secondary} strokeWidth={1.8} opacity={0.7} />
      </g>
      <g transform={`translate(260,260) rotate(${(-local * 1.35).toFixed(1)})`}>
        <circle r={162} fill="none" stroke={theme.primary} strokeWidth={5} strokeDasharray="52 20" />
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2;
          return <line key={i} x1={Math.cos(a) * 148} y1={Math.sin(a) * 148} x2={Math.cos(a) * 176} y2={Math.sin(a) * 176} stroke={theme.secondary} strokeWidth={3} />;
        })}
      </g>
      {crest === 'spiral' ? (
        <path d="M 260 260 C 268 250, 282 260, 274 274 C 260 294, 232 278, 240 250 C 252 214, 304 226, 298 272 C 290 326, 212 318, 214 252 C 216 184, 316 178, 328 254" fill="none" stroke={theme.primary} strokeWidth={6} strokeLinecap="round" style={{ filter: `drop-shadow(0 0 12px ${theme.primary})` }} />
      ) : (
        <polygon points="260,180 328,298 192,298" fill="none" stroke={theme.primary} strokeWidth={5} />
      )}
    </svg>}
    {flareOp > 0.01 && <div style={{
      position: 'absolute', left: '50%', top: '50%', width: 1560, height: 10,
      transform: `translate(-50%, -50%) scaleX(${(0.2 + 1.1 * flareP).toFixed(3)})`,
      opacity: flareOp, mixBlendMode: 'screen',
      background: `linear-gradient(90deg, transparent 0%, ${theme.primary} 25%, #ffffff 50%, ${theme.primary} 75%, transparent 100%)`,
      boxShadow: `0 0 26px ${theme.primary}`,
    }} />}
    {fx.kicker && <div style={{
      position: 'relative', marginBottom: 16, padding: '6px 24px',
      borderRadius: 999, border: `2px solid ${theme.primary}`,
      background: 'rgba(8,8,16,0.82)',
      color: theme.secondary, fontSize: 22, fontWeight: 800, letterSpacing: '0.22em', textTransform: 'uppercase',
      opacity: subOp, transform: `translateY(${(-subY * 0.6).toFixed(1)}px)`,
      boxShadow: `0 0 18px ${theme.glow}`,
    }}>{fx.kicker}</div>}
    <div style={{ position: 'relative', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '0 26px', padding: '4px 48px', overflow: 'hidden' }}>
      {words.map((w, wi) => {
        const wl = Math.max(0, local - wi * 4);
        const ws = spring({ frame: wl, fps, durationInFrames: 14, config: { damping: 11, stiffness: 270, mass: 0.72 } });
        const wSc = local < wi * 4 ? 1.9 : 1 + (1 - ws) * 0.75;
        const wOp = local < wi * 4 ? 0 : Math.min(1, wl / 3);
        const rgb = wl < 9 ? (1 - wl / 9) * 8 : 0;
        const wordStyle: React.CSSProperties = {
          fontSize: 116, fontWeight: 900, lineHeight: 1.08, letterSpacing: '0.04em', textTransform: 'uppercase',
          userSelect: 'none',
        };
        const isFiery = words.length > 1 && wi > 0;
        return <span key={wi} style={{ position: 'relative', display: 'inline-block', opacity: wOp, transform: `scale(${wSc.toFixed(4)})` }}>
          {rgb > 0.5 && <>
            <span style={{ ...wordStyle, position: 'absolute', inset: 0, color: '#22d3ee', transform: `translate(${rgb.toFixed(1)}px, -2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{w}</span>
            <span style={{ ...wordStyle, position: 'absolute', inset: 0, color: theme.primary, transform: `translate(${(-rgb).toFixed(1)}px, 2px)`, mixBlendMode: 'screen', opacity: 0.85 }}>{w}</span>
          </>}
          {isFiery ? (
            <span style={{ position: 'relative', display: 'inline-block', filter: `drop-shadow(0 0 24px ${theme.glow}) drop-shadow(0 7px 0 #09090b)` }}>
              <span aria-hidden="true" style={{ ...wordStyle, color: '#09090b', WebkitTextStroke: '9px #09090b', paintOrder: 'stroke fill' }}>{w}</span>
              <span style={{
                ...wordStyle, position: 'absolute', inset: 0,
                backgroundImage: `linear-gradient(180deg, #fef08a 0%, #fb923c 48%, ${theme.primary} 100%)`,
                WebkitBackgroundClip: 'text', backgroundClip: 'text', WebkitTextFillColor: 'transparent', color: 'transparent',
              }}>{w}</span>
            </span>
          ) : (
            <span style={{
              ...wordStyle, position: 'relative', color: '#ffffff',
              WebkitTextStroke: '8px #09090b', paintOrder: 'stroke fill',
              filter: `drop-shadow(0 0 24px ${theme.glow}) drop-shadow(0 7px 0 #09090b)`,
            }}>{w}</span>
          )}
        </span>;
      })}
      {shineOp > 0.01 && <div data-shine={uid} style={{
        position: 'absolute', top: -20, bottom: -20, left: `${shinePos}%`, width: 140,
        background: 'linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.72) 50%, transparent 100%)',
        transform: 'skewX(-22deg)', mixBlendMode: 'screen', opacity: shineOp, pointerEvents: 'none', maskImage: 'linear-gradient(180deg, transparent 12%, black 40%, black 60%, transparent 88%)',
      }} />}
    </div>
    <div style={{
      position: 'relative', marginTop: 16, width: barW, height: 5, borderRadius: 3,
      background: `linear-gradient(90deg, transparent 0%, ${theme.primary} 20%, ${theme.secondary} 50%, ${theme.primary} 80%, transparent 100%)`,
      boxShadow: `0 0 18px ${theme.glow}`,
    }} />
    {fx.subtitle && <div style={{
      position: 'relative', marginTop: 16,
      color: theme.textBottom, fontSize: 30, fontWeight: 800, letterSpacing: '0.18em', textTransform: 'uppercase',
      opacity: subOp, transform: `translateY(${subY.toFixed(1)}px)`,
      textShadow: '0 3px 12px rgba(0,0,0,0.95), 0 0 16px rgba(0,0,0,0.85)',
    }}>{fx.subtitle}</div>}
  </div>;
}
