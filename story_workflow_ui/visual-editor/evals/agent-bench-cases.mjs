// Agent Bench cases: real scenes from preproduction/ (not in git) + what each beat must SHOW on screen.
// Only ids, beat refs and asset aliases live here; quotes and locks are read from the episode at run time.
//
// A requirement is satisfied when ANY of its matchers hits somewhere in that beat (beat level or one of its cuts):
//   {prop:[alias…], moving?:true}  locked prop on screen (moving = prop motion/path, or a slide/fly/throw enter)
//   {motion:[pattern…]}            an actor motion ("dash-*" globs), string, chain item or object type
//   {fx:[key…]}                    any of these cut fields set (slashWave, impactFrame, hitstop, impact, signatureFx…)
//   {particles:[value…]}           cut.particles is one of these
//   {emote:[value…]}               an actor emote
//   {exit:true}                    someone leaves (leave/exit, or a *-out motion)
// gold: true = the scene in preproduction was built and approved scene by scene, so replaying it must score 1.
// casting: cast + sets locked for the scene (production locks them per scene in stage2 before directing). Gold cases
// take them from the approved scene; the others name them here.

export const BENCH_SERIES = 'naruto-hac-hoa';

export const BENCH_CASES = Object.freeze([
  {
    id: 'ep07-S04', episode: 'ep07', scene: 'S04', kind: 'dialogue-prop', gold: true,
    actions: [
      { beat: 'b17', what: 'ví cóc trên tay Naruto', any: [{ prop: ['frogWallet', 'frogWalletOpen'] }] },
      { beat: 'b18', what: 'Tsunade lao tới giật ví, Naruto né', any: [{ motion: ['step-in', 'lean-in', 'recoil', 'dash-*', 'slide-*', 'dodge*', 'jump-shock'] }] },
      { beat: 'b21', what: 'hai người bước vào đại viện', any: [{ exit: true }, { motion: ['walk-*', 'run-*'] }] },
    ],
  },
  {
    id: 'ep08-S02', episode: 'ep08', scene: 'S02', kind: 'dialogue', gold: true,
    actions: [
      { beat: 'b10', what: 'Naruto giật mình che hạ bộ', any: [{ emote: ['shock', 'sweat'] }, { motion: ['jump-shock', 'recoil', 'tremble', 'shake'] }] },
      { beat: 'b12', what: 'Tsunade uống cạn chén rượu', any: [{ prop: ['sakeCup'] }] },
    ],
  },
  {
    id: 'ep08-S04', episode: 'ep08', scene: 'S04', kind: 'summon', gold: true,
    actions: [
      { beat: 'b20', what: 'sên Katsuyu xuất hiện trên bàn', any: [{ prop: ['katsuyu'] }] },
      { beat: 'b20', what: 'khói/hiệu ứng triệu hồi', any: [{ prop: ['smokePoof'] }, { fx: ['impactFrame', 'impact', 'lottieFx', 'sfxText'] }, { particles: ['smoke'] }] },
      { beat: 'b23', what: 'luồng chakra trước mặt sên', any: [{ fx: ['portalGlow', 'signatureFx', 'impact', 'glow'] }, { particles: ['sparks', 'chakra'] }] },
      { beat: 'b25', what: 'sên biến mất trong khói', any: [{ prop: ['smokePoof'] }, { fx: ['impactFrame', 'lottieFx', 'sfxText'] }] },
    ],
  },
  {
    id: 'ep09-S02', episode: 'ep09', scene: 'S02', kind: 'introspective', gold: true,
    actions: [],
  },
  {
    id: 'ep09-S03', episode: 'ep09', scene: 'S03', kind: 'combat', gold: true,
    actions: [
      { beat: 'b10', what: 'phân thân hiện ra', any: [{ prop: ['smokePoof'] }, { fx: ['lottieFx', 'impactFrame'] }] },
      { beat: 'b10', what: 'phân thân cầm kunai', any: [{ prop: ['kunai'] }] },
      { beat: 'b10', what: 'lao về phía đối thủ', any: [{ motion: ['dash-*', 'run-*', 'leap*'] }, { fx: ['lines', 'trail', 'actionMark'] }] },
      { beat: 'b11', what: 'Samehada chém, kunai đỡ', any: [{ prop: ['slashQi'] }, { fx: ['slashWave', 'impact', 'hitstop', 'impactFrame'] }] },
      { beat: 'b12', what: 'cá mập nước lao tới', any: [{ prop: ['waterShark'], moving: true }] },
      { beat: 'b13', what: 'cá mập nổ tung', any: [{ fx: ['impactFrame', 'lottieFx', 'slashWave', 'impact', 'hitstop'] }] },
    ],
  },
  {
    id: 'ep09-S04', episode: 'ep09', scene: 'S04', kind: 'combat', gold: true,
    actions: [
      { beat: 'b15', what: 'Naruto tiếp tục tấn công', any: [{ motion: ['dash-*', 'run-*', 'leap*', 'step-in'] }, { fx: ['lines', 'trail', 'actionMark'] }] },
      { beat: 'b17', what: 'Samehada va kunai, tóe lửa', any: [{ fx: ['slashWave', 'impact', 'hitstop', 'impactFrame'] }, { particles: ['sparks'] }, { prop: ['slashQi'] }] },
      { beat: 'b19', what: 'giao chiến dưới mưa, Kisame dùng nước', any: [{ motion: ['dash-*', 'recoil', 'leap*'] }, { particles: ['water', 'rain'] }, { prop: ['waterShark'] }] },
    ],
  },
  {
    id: 'ep09-S05', episode: 'ep09', scene: 'S05', kind: 'combat', gold: true,
    actions: [
      { beat: 'b20', what: 'phân thân bị chấn lùi', any: [{ motion: ['recoil', 'knock*', 'slide-*', 'tremble'] }] },
      { beat: 'b20', what: 'thủy lao khép lại', any: [{ fx: ['signatureFx', 'portalGlow'] }, { particles: ['water'] }] },
      { beat: 'b21', what: 'Phong Lai chém đứt thủy lao', any: [{ fx: ['slashWave'] }, { prop: ['windBlade', 'windBlades', 'slashQi'] }] },
      { beat: 'b22', what: 'hai phân thân lao ra sau lưng', any: [{ motion: ['dash-*', 'leap*', 'run-*'] }] },
      { beat: 'b23', what: 'tường nước chặn kunai', any: [{ particles: ['water'] }, { fx: ['signatureFx', 'impact', 'impactFrame'] }] },
    ],
  },
  {
    id: 'ep09-S06', episode: 'ep09', scene: 'S06', kind: 'combat-elemental', gold: false,
    casting: { cast: ['narutoClone1', 'narutoClone2', 'narutoClone3', 'narutoClone4', 'kisame', 'itachi'], locations: ['mountainOverlook'] },
    actions: [
      { beat: 'b24', what: 'hai phân thân phun lửa', any: [{ prop: ['fireBreath', 'fireBurst', 'fireSea'] }] },
      { beat: 'b25', what: 'cầu lửa trắng bay về phía Kisame', any: [{ prop: ['fireball', 'fireBreath'], moving: true }] },
      { beat: 'b27', what: 'nước và lửa va chạm', any: [{ fx: ['impact', 'impactFrame', 'hitstop', 'lottieFx', 'slashWave'] }] },
      { beat: 'b27', what: 'hơi nước bao phủ sườn núi', any: [{ particles: ['smoke', 'mist', 'steam', 'water'] }, { fx: ['foreground'] }] },
    ],
  },
  {
    id: 'ep09-S07', episode: 'ep09', scene: 'S07', kind: 'combat-elemental', gold: false,
    casting: { cast: ['narutoClone1', 'narutoClone2', 'narutoClone3', 'narutoClone4', 'itachi'], locations: ['mountainOverlook'] },
    actions: [
      { beat: 'b28', what: 'hai bên tung cầu lửa', any: [{ prop: ['fireball', 'fireBreath'] }] },
      { beat: 'b29', what: 'cầu lửa va chạm thành biển lửa', any: [{ prop: ['fireball', 'fireSea', 'fireBurst'], moving: true }, { fx: ['impact', 'impactFrame', 'lottieFx', 'hitstop'] }] },
      { beat: 'b30', what: 'Itachi ném phi tiêu', any: [{ motion: ['throw*'] }, { prop: ['kunai'], moving: true }, { fx: ['trail', 'slashWave'] }] },
      { beat: 'b31', what: 'mưa phi tiêu giáng xuống', any: [{ fx: ['slashWave', 'impact', 'impactFrame', 'lines', 'trail'] }] },
      { beat: 'b32', what: 'roi gió quật phi tiêu', any: [{ prop: ['windBlade', 'windBlades', 'windBreath'] }, { fx: ['slashWave'] }] },
    ],
  },
]);

// Resource expectations per case (what the story → resource resolver must find BEFORE directing), checked by
// `agent-bench --resources` with no model at all. A row matches the resolver's row for that beat and need:
//   lock:[alias…]   every alias offered as "use now"   · near:[alias…]  offered as a stand-in
//   archive:'regex' a library/archive candidate whose PSD name matches   · status:'…' exact readiness
// forbid: needs the resolver must NOT raise (figurative words: "thân hình bốc lửa", "suối nước nóng", "chớp mắt").
export const RESOURCE_CASES = Object.freeze({
  'ep07-S04': { expect: [{ beat: 'b17', need: 'named', lock: ['frogWallet'] }], forbid: [{ need: 'fire' }, { need: 'toad' }] },
  'ep08-S02': { expect: [], forbid: [{ need: 'water' }, { need: 'fire' }] },
  'ep08-S04': { expect: [{ beat: 'b20', need: 'named', lock: ['katsuyu'] }, { beat: 'b25', need: 'smoke', lock: ['smokePoof'] }], forbid: [{ need: 'toad' }] },
  'ep09-S02': { expect: [], forbid: [{ need: 'fire' }, { need: 'water' }] },
  'ep09-S03': { expect: [{ beat: 'b9', need: 'lightning' }, { beat: 'b10', need: 'kunai', lock: ['kunai'] }, { beat: 'b12', need: 'shark', lock: ['waterShark'] }, { beat: 'b13', need: 'explosion' }], forbid: [] },
  'ep09-S04': { expect: [{ beat: 'b17', need: 'sparks', status: 'builtin' }, { beat: 'b17', need: 'kunai', lock: ['kunai'] }], forbid: [{ need: 'fire' }] },
  'ep09-S05': { expect: [{ beat: 'b20', need: 'water', archive: '水之呼吸' }, { beat: 'b21', need: 'wind', lock: ['windBreath'] }, { beat: 'b23', need: 'water', archive: '水之呼吸' }], forbid: [{ beat: 'b20', need: 'lightning' }] },
  'ep09-S06': { expect: [{ beat: 'b24', need: 'fire', lock: ['fireBreath'] }, { beat: 'b25', need: 'fire', lock: ['fireball'] }, { beat: 'b26', need: 'water', archive: '水之呼吸' }, { beat: 'b27', need: 'water', archive: '水之呼吸' }], forbid: [{ beat: 'b27', need: 'lightning' }] },
  'ep09-S07': { expect: [{ beat: 'b28', need: 'fire', lock: ['fireball'] }, { beat: 'b30', need: 'shuriken', near: ['kunai'], archive: '飞镖|手里剑' }, { beat: 'b31', need: 'shuriken', archive: '飞镖|手里剑' }, { beat: 'b32', need: 'wind', lock: ['windBreath'] }, { beat: 'b32', need: 'crow' }], forbid: [{ need: 'lightning' }] },
});
