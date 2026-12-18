// Modular Motion-Comic Overlays & Panel Renderer for CreatedScene.tsx.
// Integrates patterns adapted from open-source Remotion toolkits:
//   - Ashad001/remotion-transitions (MIT): glitch-slam, diagonal-wipe, energy-burst, shutter
//   - reactvideoeditor/remotion-templates: film-burn, glitch-text, letterbox-reveal, decaying shake
//   - ye1683/last-row-monsters-motion-comic-kit (MIT): halftone, portal-glow, debris PaperParticles, spring SoundWords, DoF layer focus
//   - rough-stuff/rough (inspiration): deterministic hand-drawn SVG double-ink panel strokes (sketchyRectPaths)
// IMPORTANT: Keep 100% browser-safe & free of staticFile/<Img>/<Audio> so composition-media scoping remains exact.
import React from 'react';
import { TitleCardOverlay } from './overlays/TitleCardOverlay';
import { ActorGradeStyleOverlay, FocusRackStyleOverlay, ContactShadowOverlay, ForegroundOverlay } from './overlays/Depth';
import { ActorClipStyleOverlay, SlashWaveOverlay, BeatPulseOverlay, ActionMarkOverlay, BackdropOverlay, PopTextOverlay, LottieFxOverlay } from './overlays/Action';
import { DofStyleOverlay, SilhouetteStyleOverlay, LightingOverlay, LetterboxOverlay, SplitPanelOverlay, ImpactFrameOverlay } from './overlays/Lighting';
import { SignatureFxOverlay } from './overlays/Signature';
import { AuraOverlay, LinesOverlay } from './overlays/Energy';
import { PortalGlowOverlay, SwarmOverlay, HalftoneOverlay, FilmBurnOverlay, CutTransitionOverlay, SfxTextOverlay, FlashOverlay } from './overlays/Transitions';
import { MoodOverlay, ParticlesOverlay, LightningOverlay, ImpactOverlay } from './overlays/Particles';
import { SoftTitle } from './ui/SoftTitle';
import { EmoteOverlay } from './overlays/Panels';
export { TitleCardOverlay };
export { AuraOverlay, LinesOverlay } from './overlays/Energy';
export { MoodOverlay, ParticlesOverlay, ImpactOverlay, LightningOverlay } from './overlays/Particles';
export { SfxTextOverlay, FlashOverlay, CutTransitionOverlay, FilmBurnOverlay, HalftoneOverlay, PortalGlowOverlay, SwarmOverlay } from './overlays/Transitions';
export { LetterboxOverlay, DofStyleOverlay, SilhouetteStyleOverlay, ImpactFrameOverlay, LightingOverlay, SplitPanelOverlay } from './overlays/Lighting';
export { EmoteOverlay, ComicPanelBox } from './overlays/Panels';
export { gradeFilterId, ActorGradeStyleOverlay, ContactShadowOverlay, FocusRackStyleOverlay, ForegroundOverlay, EYE_CUT_HEIGHT, EYE_CUT_WIDTH, REACTION_CORNER_WIDTH, REACTION_CORNER_HEIGHT } from './overlays/Depth';
export { SlashWaveOverlay, BeatPulseOverlay, EyeCutFrame, ReactionCornerFrame, BackdropOverlay, ActionMarkOverlay, PopTextOverlay, LottieFxOverlay, ActorClipStyleOverlay } from './overlays/Action';
export { SIGNATURE_FX_RENDERERS, SignatureFxOverlay } from './overlays/Signature';


export function ComicFxOverlays({ effects, frame, doc }: { effects: any[]; frame: number; doc: any }) {
  // Ambient grade shares each layer's single CSS filter with DoF / focus rack: collect grades first so those overlays can append them.
  const grades = effects.filter((fx: any) => fx.kind === 'actorGrade');
  const clips = effects.filter((fx: any) => fx.kind === 'actorClip');
  const gradeMap = new Map<string, any>(grades.map((g: any) => [g.layerId, g]));
  const claimed = new Set<string>();
  for (const fx of effects) {
    if (fx.kind === 'dof') {
      for (const id of fx.dimLayerIds ?? []) claimed.add(id);
      if (fx.shadow !== false) for (const id of fx.actorLayerIds ?? []) claimed.add(id);
    } else if (fx.kind === 'focusRack') {
      for (const id of [...(fx.fromLayerIds ?? []), ...(fx.toLayerIds ?? [])]) claimed.add(id);
    } else if (fx.kind === 'silhouette' && fx.layerId) claimed.add(fx.layerId);
  }
  return <>
    <ActorGradeStyleOverlay grades={grades} claimed={claimed} />
    <ActorClipStyleOverlay clips={clips} />
    {effects.map((fx: any) =>
      fx.kind === 'dof' ? <DofStyleOverlay key={fx.id} fx={fx} grades={gradeMap} /> :
        fx.kind === 'focusRack' ? <FocusRackStyleOverlay key={fx.id} fx={fx} frame={frame} grades={gradeMap} /> :
          fx.kind === 'contactShadow' ? <ContactShadowOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
            fx.kind === 'foreground' ? <ForegroundOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
              fx.kind === 'silhouette' ? <SilhouetteStyleOverlay key={fx.id} fx={fx} /> :
                fx.kind === 'signatureFx' ? <SignatureFxOverlay key={fx.id} fx={fx} frame={frame} /> :
                fx.kind === 'aura' ? <AuraOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                  fx.kind === 'portalGlow' ? <PortalGlowOverlay key={fx.id} fx={fx} frame={frame} /> :
                    fx.kind === 'swarm' ? <SwarmOverlay key={fx.id} fx={fx} frame={frame} /> :
                      fx.kind === 'halftone' ? <HalftoneOverlay key={fx.id} fx={fx} frame={frame} /> :
                        fx.kind === 'mood' ? <MoodOverlay key={fx.id} fx={fx} frame={frame} /> :
                          fx.kind === 'lighting' ? <LightingOverlay key={fx.id} fx={fx} frame={frame} /> :
                            fx.kind === 'particles' ? <ParticlesOverlay key={fx.id} fx={fx} frame={frame} /> :
                              fx.kind === 'filmBurn' ? <FilmBurnOverlay key={fx.id} fx={fx} frame={frame} /> :
                                fx.kind === 'lines' ? <LinesOverlay key={fx.id} fx={fx} frame={frame} /> :
                                  fx.kind === 'lightning' ? <LightningOverlay key={fx.id} fx={fx} frame={frame} /> :
                                    fx.kind === 'impact' ? <ImpactOverlay key={fx.id} fx={fx} frame={frame} /> :
                                      fx.kind === 'letterbox' ? <LetterboxOverlay key={fx.id} fx={fx} frame={frame} /> :
                                        fx.kind === 'splitPanel' ? <SplitPanelOverlay key={fx.id} fx={fx} frame={frame} /> :
                                          fx.kind === 'cutTransition' ? <CutTransitionOverlay key={fx.id} fx={fx} frame={frame} /> :
                                            fx.kind === 'impactFrame' ? <ImpactFrameOverlay key={fx.id} fx={fx} frame={frame} /> :
                                              fx.kind === 'slashWave' ? <SlashWaveOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                fx.kind === 'beatPulse' ? <BeatPulseOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                  fx.kind === 'titleCard' ? (fx.style === 'soft-title' || fx.style === 'soft-tag') ? <SoftTitle key={fx.id} fx={fx} frame={frame} /> : <TitleCardOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                    fx.kind === 'emote' ? <EmoteOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                                                      fx.kind === 'actionMark' ? <ActionMarkOverlay key={fx.id} fx={fx} frame={frame} doc={doc} /> :
                                                        fx.kind === 'backdrop' ? <BackdropOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                          fx.kind === 'popText' ? <PopTextOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                            fx.kind === 'lottieFx' ? <LottieFxOverlay key={fx.id} fx={fx} /> :
                                                              fx.kind === 'sfxText' ? <SfxTextOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                        fx.kind === 'flash' ? <FlashOverlay key={fx.id} fx={fx} frame={frame} /> :
                                                          null
    )}
  </>;
}
