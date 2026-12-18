// Extended Canvas2D drawing routines matching ComicFxOverlays.tsx & CreatedScene.tsx.
// Pure Canvas2D + helpers (zero Node/Remotion dependencies).

import { drawAura, drawLines } from './energy.mjs';
import { drawParticles, drawImpact, drawLightning, drawSfxText } from './particles.mjs';
import { drawCutTransitionOverlay, drawFilmBurn, drawHalftone, drawPortalGlow, drawSwarm, drawImpactFrame } from './transitions.mjs';
import { drawSplitPanelTint, drawSplitPanelBorder, drawForeground } from './layers.mjs';
import { drawSlashWave, drawBeatPulse, drawBackdrop } from './action.mjs';
import { drawEyeCut, drawReactionCorner, drawMangaPanel, drawActionMark, drawPopText } from './panels.mjs';
import { drawTitleCard } from './title-card.mjs';
import { drawSignatureFx } from './signature.mjs';


export function drawExtendedOverlay(ctx, kind, ov, helpers, baseScale) {
  switch (kind) {
    case 'trailGhost': helpers.drawTrailGhost?.(ctx, ov, helpers, baseScale); break;
    case 'aura': drawAura(ctx, ov, helpers, baseScale); break;
    case 'lines': drawLines(ctx, ov); break;
    case 'particles': drawParticles(ctx, ov); break;
    case 'impact': drawImpact(ctx, ov); break;
    case 'lightning': drawLightning(ctx, ov); break;
    case 'sfxText': drawSfxText(ctx, ov, baseScale); break;
    case 'cutTransition': drawCutTransitionOverlay(ctx, ov, baseScale); break;
    case 'filmBurn': drawFilmBurn(ctx, ov); break;
    case 'halftone': drawHalftone(ctx, ov, helpers); break;
    case 'portalGlow': drawPortalGlow(ctx, ov); break;
    case 'swarm': drawSwarm(ctx, ov, helpers); break;
    case 'impactFrame': drawImpactFrame(ctx, ov, helpers, baseScale); break;
    case 'splitPanelTint': drawSplitPanelTint(ctx, ov); break;
    case 'splitPanelBorder': drawSplitPanelBorder(ctx, ov); break;
    case 'foreground': drawForeground(ctx, ov, helpers); break;
    case 'slashWave': drawSlashWave(ctx, ov, helpers, baseScale); break;
    case 'beatPulse': drawBeatPulse(ctx, ov, baseScale); break;
    case 'backdrop': drawBackdrop(ctx, ov); break;
    case 'eyeCut': drawEyeCut(ctx, ov, helpers, baseScale); break;
    case 'reactionCorner': drawReactionCorner(ctx, ov, helpers, baseScale); break;
    case 'mangaPanel': drawMangaPanel(ctx, ov, helpers, baseScale); break;
    case 'actionMark': drawActionMark(ctx, ov, helpers); break;
    case 'popText': drawPopText(ctx, ov, baseScale); break;
    case 'titleCard': drawTitleCard(ctx, ov, baseScale); break;
    case 'signatureFx': drawSignatureFx(ctx, ov, helpers, baseScale); break;
  }
}
