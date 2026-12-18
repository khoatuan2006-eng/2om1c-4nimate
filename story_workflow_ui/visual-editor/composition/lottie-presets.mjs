// Compact, browser-safe Lottie vector animation presets rendered via @remotion/lottie.
export const LOTTIE_FX_NAMES = Object.freeze(['burst', 'sparks']);

function burstLottie() {
  // 24-frame 60fps-style radial anime burst rings + expanding star rays
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 24,
    w: 512,
    h: 512,
    nm: 'anime-burst',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'OuterRing',
        sr: 1,
        ks: {
          o: { a: 1, k: [{ t: 0, s: [0] }, { t: 3, s: [100] }, { t: 18, s: [60] }, { t: 24, s: [0] }] },
          r: { a: 1, k: [{ t: 0, s: [0] }, { t: 24, s: [90] }] },
          p: { a: 0, k: [256, 256, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 1, k: [{ t: 0, s: [20, 20, 100] }, { t: 10, s: [105, 105, 100] }, { t: 24, s: [135, 135, 100] }] },
        },
        shapes: [
          {
            ty: 'gr',
            it: [
              { ty: 'sr', sy: 1, pt: { a: 0, k: 12 }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 }, ir: { a: 0, k: 90 }, or: { a: 0, k: 220 }, is: { a: 0, k: 0 }, os: { a: 0, k: 0 } },
              { ty: 'fl', c: { a: 0, k: [0.99, 0.88, 0.28, 1] }, o: { a: 0, k: 85 } },
              { ty: 'st', c: { a: 0, k: [0.06, 0.09, 0.16, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 8 } },
              { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
            ],
          },
        ],
        ip: 0,
        op: 24,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'InnerFlash',
        sr: 1,
        ks: {
          o: { a: 1, k: [{ t: 0, s: [100] }, { t: 12, s: [0] }] },
          r: { a: 0, k: 15 },
          p: { a: 0, k: [256, 256, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 1, k: [{ t: 0, s: [30, 30, 100] }, { t: 12, s: [115, 115, 100] }] },
        },
        shapes: [
          {
            ty: 'gr',
            it: [
              { ty: 'sr', sy: 1, pt: { a: 0, k: 8 }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 }, ir: { a: 0, k: 50 }, or: { a: 0, k: 180 }, is: { a: 0, k: 0 }, os: { a: 0, k: 0 } },
              { ty: 'fl', c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 } },
              { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
            ],
          },
        ],
        ip: 0,
        op: 24,
        st: 0,
      },
    ],
  };
}

function sparksLottie() {
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 20,
    w: 512,
    h: 512,
    nm: 'anime-sparks',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'SparkStar',
        sr: 1,
        ks: {
          o: { a: 1, k: [{ t: 0, s: [0] }, { t: 2, s: [100] }, { t: 14, s: [80] }, { t: 20, s: [0] }] },
          r: { a: 1, k: [{ t: 0, s: [-20] }, { t: 20, s: [35] }] },
          p: { a: 0, k: [256, 256, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 1, k: [{ t: 0, s: [25, 25, 100] }, { t: 8, s: [115, 115, 100] }, { t: 20, s: [145, 145, 100] }] },
        },
        shapes: [
          {
            ty: 'gr',
            it: [
              { ty: 'sr', sy: 1, pt: { a: 0, k: 4 }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 }, ir: { a: 0, k: 22 }, or: { a: 0, k: 210 }, is: { a: 0, k: 0 }, os: { a: 0, k: 0 } },
              { ty: 'fl', c: { a: 0, k: [0.22, 0.74, 0.97, 1] }, o: { a: 0, k: 95 } },
              { ty: 'st', c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 6 } },
              { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
            ],
          },
        ],
        ip: 0,
        op: 20,
        st: 0,
      },
    ],
  };
}

export function getLottiePresetData(name) {
  return name === 'sparks' ? sparksLottie() : burstLottie();
}
